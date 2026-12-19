package app

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"strings"
	"sync"

	"github.com/getsentry/sentry-go"
	"modernc.org/sqlite"
)

// Pool names tag each database span so a trace shows which connection pool
// ran a statement.
const (
	PoolWriter = "writer"
	PoolReader = "reader"
)

// openTracedSQLite opens dsn like OpenSQLite, but every statement run with a
// request context that carries a Sentry span becomes a db.sql.query child
// span. Only the parameterised SQL text is recorded, never bound values.
func openTracedSQLite(dsn, pool string) (*sql.DB, error) {
	return openSQLiteWith(dsn, func(dsn string) (*sql.DB, error) {
		return sql.OpenDB(&tracedConnector{dsn: dsn, pool: pool, base: &sqlite.Driver{}}), nil
	})
}

type tracedConnector struct {
	dsn  string
	pool string
	base driver.Driver
}

func (c *tracedConnector) Connect(context.Context) (driver.Conn, error) {
	conn, err := c.base.Open(c.dsn)
	if err != nil {
		return nil, err
	}
	return &tracedConn{Conn: conn, pool: c.pool}, nil
}

func (c *tracedConnector) Driver() driver.Driver { return c.base }

type tracedConn struct {
	driver.Conn
	pool string
}

// startQuery opens the span for one statement. It returns nil when the
// context has no span, so untraced work costs one context lookup.
func (c *tracedConn) startQuery(ctx context.Context, query string) *sentry.Span {
	if u, ok := ctx.Value(poolUsageKey{}).(*PoolUsage); ok {
		u.mark(c.pool, query)
	}
	if sentry.SpanFromContext(ctx) == nil {
		return nil
	}
	statement := strings.Join(strings.Fields(query), " ")
	span := sentry.StartSpan(ctx, "db.sql.query", sentry.WithDescription(statement))
	span.SetData("db.system", "sqlite")
	span.SetData("db.operation", sqlOperation(statement))
	span.SetData("db.statement", statement)
	span.SetData("db.pool", c.pool)
	return span
}

func sqlOperation(query string) string {
	fields := strings.Fields(query)
	if len(fields) == 0 {
		return ""
	}
	return strings.ToUpper(fields[0])
}

func (c *tracedConn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	span := c.startQuery(ctx, query)
	if span != nil {
		defer span.Finish()
	}
	return c.Conn.(driver.QueryerContext).QueryContext(ctx, query, args)
}

func (c *tracedConn) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	span := c.startQuery(ctx, query)
	if span != nil {
		defer span.Finish()
	}
	return c.Conn.(driver.ExecerContext).ExecContext(ctx, query, args)
}

func (c *tracedConn) PrepareContext(ctx context.Context, query string) (driver.Stmt, error) {
	stmt, err := c.Conn.(driver.ConnPrepareContext).PrepareContext(ctx, query)
	if err != nil {
		return nil, err
	}
	return &tracedStmt{Stmt: stmt, conn: c, query: query}, nil
}

func (c *tracedConn) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	return c.Conn.(driver.ConnBeginTx).BeginTx(ctx, opts)
}

func (c *tracedConn) ResetSession(ctx context.Context) error {
	return c.Conn.(driver.SessionResetter).ResetSession(ctx)
}

func (c *tracedConn) IsValid() bool {
	return c.Conn.(driver.Validator).IsValid()
}

// NewBackup keeps the online-backup hook of the SQLite connection reachable
// through sql.Conn.Raw.
func (c *tracedConn) NewBackup(dest string) (*sqlite.Backup, error) {
	return c.Conn.(interface {
		NewBackup(string) (*sqlite.Backup, error)
	}).NewBackup(dest)
}

type tracedStmt struct {
	driver.Stmt
	conn  *tracedConn
	query string
}

func (s *tracedStmt) QueryContext(ctx context.Context, args []driver.NamedValue) (driver.Rows, error) {
	span := s.conn.startQuery(ctx, s.query)
	if span != nil {
		defer span.Finish()
	}
	return s.Stmt.(driver.StmtQueryContext).QueryContext(ctx, args)
}

func (s *tracedStmt) ExecContext(ctx context.Context, args []driver.NamedValue) (driver.Result, error) {
	span := s.conn.startQuery(ctx, s.query)
	if span != nil {
		defer span.Finish()
	}
	return s.Stmt.(driver.StmtExecContext).ExecContext(ctx, args)
}

type poolUsageKey struct{}

// PoolUsage records which connection pools a request ran statements on.
type PoolUsage struct {
	mu         sync.Mutex
	used       map[string]bool
	statements []PoolStatement
	record     bool
}

// PoolStatement is one statement and the pool that ran it.
type PoolStatement struct {
	Pool string
	SQL  string
}

// WithPoolUsage returns a context whose traced statements are recorded on the
// returned PoolUsage. A context that already has one keeps it.
func WithPoolUsage(ctx context.Context) (context.Context, *PoolUsage) {
	if u, ok := ctx.Value(poolUsageKey{}).(*PoolUsage); ok {
		return ctx, u
	}
	u := &PoolUsage{used: map[string]bool{}}
	return context.WithValue(ctx, poolUsageKey{}, u), u
}

// RecordStatements makes the usage keep each statement's full SQL text, for
// tests that check what a request ran.
func (u *PoolUsage) RecordStatements() {
	u.mu.Lock()
	u.record = true
	u.mu.Unlock()
}

// Statements returns the statements recorded since RecordStatements.
func (u *PoolUsage) Statements() []PoolStatement {
	u.mu.Lock()
	defer u.mu.Unlock()
	return append([]PoolStatement(nil), u.statements...)
}

func (u *PoolUsage) mark(pool, query string) {
	u.mu.Lock()
	u.used[pool] = true
	if u.record {
		u.statements = append(u.statements, PoolStatement{Pool: pool, SQL: query})
	}
	u.mu.Unlock()
}

// Used reports whether a statement ran on the named pool.
func (u *PoolUsage) Used(pool string) bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.used[pool]
}
