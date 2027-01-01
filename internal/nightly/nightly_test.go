package nightly_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"filippo.io/age"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/backup"
	"github.com/Rhionin/stockbot/internal/nightly"
)

type fakeStore struct {
	mu      sync.Mutex
	objs    map[string][]byte
	failPut bool
}

func newStore() *fakeStore { return &fakeStore{objs: map[string][]byte{}} }

func (s *fakeStore) Put(_ context.Context, up backup.Upload) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.failPut {
		return errors.New("upload refused")
	}
	var buf bytes.Buffer
	_, _ = buf.ReadFrom(up.Body)
	s.objs[up.Key] = buf.Bytes()
	return nil
}
func (s *fakeStore) Head(context.Context, string) (backup.ObjectInfo, error) {
	return backup.ObjectInfo{}, nil
}
func (s *fakeStore) Get(_ context.Context, key string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.objs[key], nil
}
func (s *fakeStore) List(_ context.Context, prefix string) ([]backup.ObjectInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []backup.ObjectInfo
	for k, v := range s.objs {
		if strings.HasPrefix(k, prefix) {
			out = append(out, backup.ObjectInfo{Key: k, Size: int64(len(v))})
		}
	}
	return out, nil
}
func (s *fakeStore) Delete(_ context.Context, key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.objs, key)
	return nil
}
func (s *fakeStore) keys() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []string
	for k := range s.objs {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

type fakeMonitor struct {
	results []bool
	started int
}

func (m *fakeMonitor) Start() func(bool) {
	m.started++
	return func(ok bool) { m.results = append(m.results, ok) }
}

type fakeStatus struct {
	at time.Time
	ok bool
	n  int
}

func (s *fakeStatus) Record(at time.Time, ok bool) { s.at, s.ok, s.n = at, ok, s.n+1 }

func newJob(t *testing.T, store backup.ObjectStore) (*nightly.Job, *age.X25519Identity, *fakeMonitor, *fakeStatus, string) {
	t.Helper()
	id, err := age.GenerateX25519Identity()
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "pantry.db")
	db, _, err := app.OpenPantryN(path, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := app.RunMigrations(db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO products (id, name) VALUES ('nightly-p', 'Nightly oats')`); err != nil {
		t.Fatalf("seed product: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	mon, st := &fakeMonitor{}, &fakeStatus{}
	now := time.Date(2026, 12, 27, 10, 30, 0, 0, time.UTC)
	return &nightly.Job{
		DBPath: path, Recipient: id.Recipient().String(), Store: store,
		Hour: 10, Minute: 30, Monitor: mon, Status: st,
		Now: func() time.Time { return now },
	}, id, mon, st, path
}

func TestRunOnceUploadsEncryptedSnapshotThatDecrypts(t *testing.T) {
	store := newStore()
	job, id, mon, st, _ := newJob(t, store)
	if err := job.RunOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	data, manifest := backup.NightlyKeys(job.Now())
	raw := store.objs[data]
	if len(raw) == 0 || len(store.objs[manifest]) == 0 {
		t.Fatalf("expected snapshot and manifest, got %v", store.keys())
	}
	var plain bytes.Buffer
	if err := backup.DecryptGunzip(bytes.NewReader(raw), id.String(), &plain); err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(plain.Bytes(), []byte("SQLite format 3")) || !bytes.Contains(plain.Bytes(), []byte("Nightly oats")) {
		t.Fatal("decrypted snapshot is not the pantry database")
	}
	if len(mon.results) != 1 || !mon.results[0] || !st.ok || st.n != 1 {
		t.Fatalf("monitor=%v status=%+v", mon.results, st)
	}
}

func TestFailedUploadReportsErrorCheckIn(t *testing.T) {
	store := newStore()
	store.failPut = true
	job, _, mon, st, _ := newJob(t, store)
	if err := job.RunOnce(context.Background()); err == nil {
		t.Fatal("expected an error")
	}
	if len(mon.results) != 1 || mon.results[0] || st.ok || st.n != 1 {
		t.Fatalf("monitor=%v status=%+v", mon.results, st)
	}
	if len(store.keys()) != 0 {
		t.Fatalf("objects stored despite failure: %v", store.keys())
	}
}

func TestFailedBackupKeepsOlderSnapshots(t *testing.T) {
	store := newStore()
	var seeded []string
	for _, day := range []int{24, 25, 26} {
		base := fmt.Sprintf("nightly/2026-12-%02dT103000Z", day)
		store.objs[base+".pantry.db.gz.age"] = []byte("x")
		store.objs[base+".manifest.json"] = []byte("{}")
		seeded = append(seeded, base+".pantry.db.gz.age", base+".manifest.json")
	}
	store.failPut = true
	job, _, mon, st, _ := newJob(t, store)
	job.Keep = 2
	if err := job.RunOnce(context.Background()); err == nil {
		t.Fatal("expected an error")
	}
	if len(mon.results) != 1 || mon.results[0] || st.ok || st.n != 1 {
		t.Fatalf("monitor=%v status=%+v", mon.results, st)
	}
	sort.Strings(seeded)
	if got := store.keys(); strings.Join(got, ",") != strings.Join(seeded, ",") {
		t.Fatalf("a failed backup changed the bucket: %v", got)
	}

	store.failPut = false
	if err := job.RunOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"nightly/2026-12-24T103000Z.pantry.db.gz.age", "nightly/2026-12-25T103000Z.pantry.db.gz.age"} {
		if _, ok := store.objs[k]; ok {
			t.Fatalf("a successful backup kept %s beyond Keep", k)
		}
	}
}

func TestTrimKeepsNewest30NightlyOnly(t *testing.T) {
	store := newStore()
	for i := 1; i <= 35; i++ {
		base := fmt.Sprintf("nightly/2026-11-%02dT103000Z", i)
		if i > 30 {
			base = fmt.Sprintf("nightly/2026-12-%02dT103000Z", i-30)
		}
		store.objs[base+".pantry.db.gz.age"] = []byte("x")
		store.objs[base+".manifest.json"] = []byte("{}")
	}
	store.objs["manual/2026-01-01T000000Z.manual.pantry.db.gz.age"] = []byte("x")
	store.objs["litestream/pantry/generations/old"] = []byte("x")
	job, _, _, _, _ := newJob(t, store)
	if err := job.RunOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	var dbs int
	for _, k := range store.keys() {
		if strings.HasPrefix(k, "nightly/") && strings.HasSuffix(k, ".pantry.db.gz.age") {
			dbs++
		}
	}
	if dbs != nightly.DefaultKeep {
		t.Fatalf("kept %d nightly snapshots, want %d", dbs, nightly.DefaultKeep)
	}
	if _, ok := store.objs["nightly/2026-11-01T103000Z.pantry.db.gz.age"]; ok {
		t.Fatal("oldest snapshot survived")
	}
	if _, ok := store.objs["nightly/2026-11-01T103000Z.manifest.json"]; ok {
		t.Fatal("oldest manifest survived")
	}
	for _, k := range []string{"manual/2026-01-01T000000Z.manual.pantry.db.gz.age", "litestream/pantry/generations/old", "nightly/2026-12-05T103000Z.pantry.db.gz.age"} {
		if _, ok := store.objs[k]; !ok {
			t.Fatalf("%s was deleted", k)
		}
	}
}

func TestNextRunTime(t *testing.T) {
	job := &nightly.Job{Hour: 10, Minute: 30}
	before := time.Date(2026, 12, 26, 9, 0, 0, 0, time.UTC)
	if got := job.Next(before); !got.Equal(time.Date(2026, 12, 26, 10, 30, 0, 0, time.UTC)) {
		t.Fatalf("got %v", got)
	}
	at := time.Date(2026, 12, 26, 10, 30, 0, 0, time.UTC)
	if got := job.Next(at); !got.Equal(time.Date(2026, 12, 27, 10, 30, 0, 0, time.UTC)) {
		t.Fatalf("got %v", got)
	}
}

func TestRunWaitsForScheduleThenBacksUp(t *testing.T) {
	store := newStore()
	job, _, _, st, _ := newJob(t, store)
	fire := make(chan time.Time)
	waits := make(chan time.Duration, 4)
	job.Now = func() time.Time { return time.Date(2026, 12, 26, 9, 30, 0, 0, time.UTC) }
	job.After = func(d time.Duration) <-chan time.Time { waits <- d; return fire }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { job.Run(ctx); close(done) }()
	if d := <-waits; d != time.Hour {
		t.Fatalf("waited %v, want 1h", d)
	}
	fire <- time.Time{}
	<-waits // the next wait starts after the run finished
	cancel()
	<-done
	if st.n != 1 || len(store.keys()) != 2 {
		t.Fatalf("runs=%d keys=%v", st.n, store.keys())
	}
}
