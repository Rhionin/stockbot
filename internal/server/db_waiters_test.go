package server

import (
	"database/sql"
	"testing"
	"time"
)

// waitForDBWaiters returns once n more callers than at baseline have queued
// for a connection of db, which has a single connection while a held write
// owns it. A test takes baseline from db.Stats().WaitCount before it starts
// the readers.
func waitForDBWaiters(t *testing.T, db *sql.DB, baseline int64, n int64) {
	t.Helper()
	poll := time.NewTicker(time.Millisecond)
	defer poll.Stop()
	deadline := time.After(5 * time.Second)
	for db.Stats().WaitCount < baseline+n {
		select {
		case <-poll.C:
		case <-deadline:
			t.Errorf("only %d readers queued behind the held write, want %d", db.Stats().WaitCount-baseline, n)
			return
		}
	}
}
