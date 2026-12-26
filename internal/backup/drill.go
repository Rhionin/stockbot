package backup

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"
	"time"
)

// drillMinRowShare is the smallest share of the nightly manifest's row total
// that a restored copy may hold. The live replica is newer than the nightly
// copy, so a much smaller restore means rows were lost, not deleted by people.
const drillMinRowShare = 0.5

// DrillReport is what a restore drill found. It holds counts and names only.
type DrillReport struct {
	Tables        int
	Rows          int64
	LastMigration string
	NightlyKey    string
	NightlyAge    time.Duration
}

// Drill checks a database restored from the live Litestream replica against
// the newest nightly backup in store. The restored copy must pass
// integrity_check, hold every table the nightly manifest lists, be on the same
// or a later migration, and keep at least half the manifest's rows. The
// newest nightly object must be under 26 hours old by the store's clock, and
// its size and sha256 must match its manifest. The ciphertext is hashed, never
// decrypted, so the drill needs no private key.
func Drill(ctx context.Context, store ObjectStore, restoredPath string) (DrillReport, error) {
	if store == nil {
		return DrillReport{}, errClass(ExitPreflight, "preflight", "the backup destination is not configured")
	}
	info, err := Inspect(restoredPath)
	if err != nil {
		return DrillReport{}, err
	}
	key, m, err := newestNightly(ctx, store)
	if err != nil {
		return DrillReport{}, err
	}
	age, err := nightlyAge(ctx, store, m)
	if err != nil {
		return DrillReport{}, err
	}
	if err := checkNightlyObject(ctx, store, key, m); err != nil {
		return DrillReport{}, err
	}
	if err := compareRestore(info, m); err != nil {
		return DrillReport{}, err
	}
	return DrillReport{
		Tables:        len(info.Tables),
		Rows:          info.RowTotal,
		LastMigration: info.LastMigration,
		NightlyKey:    key,
		NightlyAge:    age,
	}, nil
}

func newestNightly(ctx context.Context, store ObjectStore) (string, Manifest, error) {
	objs, err := store.List(ctx, "nightly/")
	if err != nil {
		return "", Manifest{}, err
	}
	var keys []string
	for _, o := range objs {
		if strings.HasSuffix(o.Key, ".pantry.db.gz.age") {
			keys = append(keys, o.Key)
		}
	}
	if len(keys) == 0 {
		return "", Manifest{}, errClass(ExitSweep, "stale", "there is no nightly backup")
	}
	// Names carry a UTC timestamp, so the last name is the newest backup.
	sort.Strings(keys)
	key := keys[len(keys)-1]
	mkey, err := manifestKeyFor(key)
	if err != nil {
		return "", Manifest{}, err
	}
	raw, err := store.Get(ctx, mkey)
	if err != nil {
		return "", Manifest{}, errClass(ExitIntegrity, "integrity", "the newest nightly backup has no manifest")
	}
	m, err := parseManifest(raw)
	if err != nil {
		return "", Manifest{}, err
	}
	return key, m, nil
}

func nightlyAge(ctx context.Context, store ObjectStore, m Manifest) (time.Duration, error) {
	created, err := time.Parse(time.RFC3339, m.CreatedAt)
	if err != nil {
		return 0, errClass(ExitIntegrity, "integrity", "the nightly manifest has no valid creation time")
	}
	now := time.Now()
	if src, ok := store.(interface {
		ServerNow(context.Context) (time.Time, error)
	}); ok {
		if server, err := src.ServerNow(ctx); err == nil && !server.IsZero() {
			now = server
		}
	}
	age := now.Sub(created)
	if age > staleAfter {
		return age, errClass(ExitSweep, "stale", "the newest nightly backup is older than 26 hours")
	}
	return age, nil
}

func checkNightlyObject(ctx context.Context, store ObjectStore, key string, m Manifest) error {
	body, err := store.Get(ctx, key)
	if err != nil {
		return err
	}
	if int64(len(body)) != m.CiphertextSize {
		return errClass(ExitIntegrity, "integrity", "the nightly backup size does not match its manifest")
	}
	sum := sha256.Sum256(body)
	if hex.EncodeToString(sum[:]) != m.CiphertextSHA256 {
		return errClass(ExitIntegrity, "integrity", "the nightly backup sha256 does not match its manifest")
	}
	return nil
}

func compareRestore(info SnapshotInfo, m Manifest) error {
	for name := range m.Tables {
		if _, ok := info.Tables[name]; !ok {
			return errClass(ExitIntegrity, "integrity", "the restored database is missing a table the nightly backup has")
		}
	}
	// Migration file names start with a zero-padded number, so name order is
	// apply order.
	if info.LastMigration < m.LastMigration {
		return errClass(ExitIntegrity, "integrity", "the restored database is on an older migration than the nightly backup")
	}
	if float64(info.RowTotal) < float64(m.RowTotal)*drillMinRowShare {
		return errClass(ExitIntegrity, "integrity", "the restored database has under half the rows of the nightly backup")
	}
	return nil
}

func (r DrillReport) String() string {
	return fmt.Sprintf("drill ok integrity=ok tables=%d rows=%d migration=%s nightly=%s nightly_age=%s",
		r.Tables, r.Rows, r.LastMigration, r.NightlyKey, r.NightlyAge.Round(time.Minute))
}
