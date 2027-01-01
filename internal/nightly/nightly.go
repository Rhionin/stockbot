// Package nightly takes the in-process nightly encrypted snapshot that runs
// on the hosted machine, where the Pi's backup timer no longer applies.
package nightly

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/backup"
)

// DefaultKeep is how many nightly objects stay in the bucket.
const DefaultKeep = 30

const dataSuffix = ".pantry.db.gz.age"

// Monitor is told when a run starts and how it ended, so a missed or failed
// run raises an alert from outside the machine.
type Monitor interface {
	Start() (finish func(ok bool))
}

// Status receives the outcome of each run for /api/telemetry.
type Status interface {
	Record(at time.Time, ok bool)
}

// Job is one nightly backup schedule.
type Job struct {
	DBPath    string
	Recipient string
	Store     backup.ObjectStore
	Hour      int
	Minute    int
	Keep      int
	Monitor   Monitor
	Status    Status

	Now func() time.Time
	// After returns a channel that fires after d. Tests replace it.
	After func(d time.Duration) <-chan time.Time
}

// Next is the first run time after now at the job's UTC hour and minute.
func (j *Job) Next(now time.Time) time.Time {
	now = now.UTC()
	next := time.Date(now.Year(), now.Month(), now.Day(), j.Hour, j.Minute, 0, 0, time.UTC)
	if !next.After(now) {
		next = next.AddDate(0, 0, 1)
	}
	return next
}

// Run backs up once a day until ctx ends.
func (j *Job) Run(ctx context.Context) {
	for {
		wait := j.Next(j.now()).Sub(j.now())
		select {
		case <-ctx.Done():
			return
		case <-j.after(wait):
		}
		j.RunOnce(ctx)
	}
}

// RunOnce takes one backup, trims old ones and reports the outcome.
func (j *Job) RunOnce(ctx context.Context) error {
	started := j.now()
	var finish func(bool)
	if j.Monitor != nil {
		finish = j.Monitor.Start()
	}
	err := j.backup(ctx, started)
	if err == nil {
		err = j.trim(ctx)
	}
	if err != nil {
		log.Printf("nightly backup failed: %s", err.Error())
	}
	if j.Status != nil {
		j.Status.Record(started, err == nil)
	}
	if finish != nil {
		finish(err == nil)
	}
	return err
}

func (j *Job) backup(ctx context.Context, started time.Time) error {
	dir, err := os.MkdirTemp(filepath.Dir(j.DBPath), ".nightly-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	snap := filepath.Join(dir, "snap.db")
	if err := backup.Snapshot(j.DBPath, snap, backup.SnapshotOptions{}); err != nil {
		return err
	}
	info, err := backup.Inspect(snap)
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	if err := backup.EncryptFile(snap, j.Recipient, &buf); err != nil {
		return err
	}
	sum := sha256.Sum256(buf.Bytes())
	dataKey, manifestKey := backup.NightlyKeys(started)
	body := buf.Bytes()
	if err := j.Store.Put(ctx, backup.Upload{Key: dataKey, Body: bytes.NewReader(body), Size: int64(len(body)), SHA256: sum[:]}); err != nil {
		return err
	}
	manifest := backup.Manifest{
		ObjectKey:        dataKey,
		CiphertextSHA256: hex.EncodeToString(sum[:]),
		CiphertextSize:   int64(len(body)),
		PlaintextSHA256:  info.PlaintextSHA256,
		PlaintextSize:    info.PlaintextSize,
		Integrity:        info.Integrity,
		ForeignKeyCheck:  info.ForeignKeyCheck,
		Tables:           info.Tables,
		LastMigration:    info.LastMigration,
		RowTotal:         info.RowTotal,
		PageCount:        info.PageCount,
		PageSize:         info.PageSize,
		Reason:           "nightly",
		CreatedAt:        started.UTC().Format(time.RFC3339),
		DurationMS:       j.now().Sub(started).Milliseconds(),
		Staging:          "data-volume",
	}
	raw, err := manifest.JSON()
	if err != nil {
		return err
	}
	return j.Store.Put(ctx, backup.Upload{Key: manifestKey, Body: bytes.NewReader(raw), Size: int64(len(raw))})
}

// trim deletes nightly objects beyond the newest Keep. Names carry their
// UTC timestamp, so name order is age order. Nothing outside nightly/ is
// touched.
func (j *Job) trim(ctx context.Context) error {
	keep := j.Keep
	if keep <= 0 {
		keep = DefaultKeep
	}
	objs, err := j.Store.List(ctx, "nightly/")
	if err != nil {
		return err
	}
	var keys []string
	for _, o := range objs {
		if strings.HasPrefix(o.Key, "nightly/") && strings.HasSuffix(o.Key, dataSuffix) {
			keys = append(keys, o.Key)
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(keys)))
	if len(keys) <= keep {
		return nil
	}
	var firstErr error
	for _, key := range keys[keep:] {
		manifest := strings.TrimSuffix(key, dataSuffix) + ".manifest.json"
		for _, k := range []string{key, manifest} {
			if err := j.Store.Delete(ctx, k); err != nil && firstErr == nil {
				firstErr = err
			}
		}
	}
	return firstErr
}

func (j *Job) now() time.Time {
	if j.Now != nil {
		return j.Now()
	}
	return time.Now()
}

func (j *Job) after(d time.Duration) <-chan time.Time {
	if j.After != nil {
		return j.After(d)
	}
	return time.After(d)
}
