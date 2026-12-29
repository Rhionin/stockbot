package main

import (
	"context"
	"database/sql"
	"fmt"
	"log"

	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"github.com/getsentry/sentry-go"
)

// countDuplicateItems returns how many (household, product) pairs have more
// than one items row. It only reads.
func countDuplicateItems(ctx context.Context, db *sql.DB) (int, error) {
	var n int
	err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM (
		SELECT 1 FROM items GROUP BY household_id, product_id HAVING COUNT(*) > 1
	)`).Scan(&n)
	return n, err
}

// reportDuplicateItems logs the duplicate count and, when it is above zero,
// sends one message that carries only the number. A failed count is logged and
// otherwise ignored.
func reportDuplicateItems(ctx context.Context, db *sql.DB, send func(string)) {
	n, err := countDuplicateItems(ctx, db)
	if err != nil {
		log.Printf("duplicate items check failed: %s", err.Error())
		return
	}
	log.Printf("duplicate items: %d products have more than one row in a household", n)
	if n > 0 && send != nil {
		send(fmt.Sprintf("duplicate items rows: %d products", n))
	}
}

func sendSentryMessage(msg string) {
	if sentryproxy.Enabled() {
		sentry.CaptureMessage(msg)
	}
}
