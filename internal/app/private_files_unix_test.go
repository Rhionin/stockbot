//go:build unix

package app

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestSnapshotInAReadOnlyDirectoryFailsWithoutLeavingAFile(t *testing.T) {
	dir := t.TempDir()
	conn := openFileDB(t, filepath.Join(dir, "pantry.db"))
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })
	probe := filepath.Join(dir, "probe")
	if f, err := os.Create(probe); err == nil {
		f.Close()
		t.Skip("directory permissions do not stop this user from writing")
	}

	err := writePreGroupsBackup(conn)
	if err == nil {
		t.Fatal("expected the backup to fail in a read-only directory")
	}
	if !strings.Contains(err.Error(), "could not back up the pantry before updating shopping") {
		t.Fatalf("error %q does not tell the user the backup failed", err)
	}
	entries, readErr := os.ReadDir(dir)
	if readErr != nil {
		t.Fatal(readErr)
	}
	for _, entry := range entries {
		if strings.Contains(entry.Name(), "pantry-pre-") {
			t.Fatalf("partial backup left behind: %s", entry.Name())
		}
	}
}

func TestSnapshotTempIsPrivateUnderAWorldUmask(t *testing.T) {
	old := syscall.Umask(0)
	t.Cleanup(func() { syscall.Umask(old) })

	dir := t.TempDir()
	conn := openFileDB(t, filepath.Join(dir, "pantry.db"))
	if err := RunMigrations(conn); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	matches, err := filepath.Glob(filepath.Join(dir, "pantry-pre-*-*.db"))
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 3 {
		t.Fatalf("backups: %v", matches)
	}
	for _, path := range matches {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("%s mode %o, want 0600", path, info.Mode().Perm())
		}
	}
}
