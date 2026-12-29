package telemetry

import (
	"sync"
	"time"
)

// BackupStatus holds the outcome of the latest nightly backup.
type BackupStatus struct {
	mu   sync.Mutex
	at   time.Time
	ok   bool
	seen bool
}

// Record stores the latest run.
func (b *BackupStatus) Record(at time.Time, ok bool) {
	b.mu.Lock()
	b.at, b.ok, b.seen = at, ok, true
	b.mu.Unlock()
}

func (b *BackupStatus) read() (string, *bool) {
	if b == nil {
		return "", nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if !b.seen {
		return "", nil
	}
	ok := b.ok
	return b.at.UTC().Format(time.RFC3339), &ok
}

// SetBackupStatus attaches the nightly backup status to snapshots.
func (r *Registry) SetBackupStatus(b *BackupStatus) {
	r.mu.Lock()
	r.backup = b
	r.mu.Unlock()
}
