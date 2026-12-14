package update

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestRejectedCheck(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, RejectedDigestFile), rejectedDigestHeader+
		"pantry\tghcr.io/r/pantry@sha256:aaa\n"+
		"ghcr.io/r/legacy@sha256:old\n"+
		"# pantry\tghcr.io/r/pantry@sha256:commented\n")
	tests := []struct {
		name, service, digest string
		want                  int
	}{
		{"recorded pair", "pantry", "ghcr.io/r/pantry@sha256:aaa", ExitOK},
		{"same digest other service", "caddy", "ghcr.io/r/pantry@sha256:aaa", ExitNo},
		{"legacy digest-only line matches any service", "caddy", "ghcr.io/r/legacy@sha256:old", ExitOK},
		{"commented line is ignored", "pantry", "ghcr.io/r/pantry@sha256:commented", ExitNo},
		{"unknown digest", "pantry", "ghcr.io/r/pantry@sha256:bbb", ExitNo},
		{"empty digest", "pantry", "", ExitNo},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			code, _, stderr := runCLI(t, "rejected-check", "-dir", dir, "-service", tt.service, "-digest", tt.digest)
			if code != tt.want {
				t.Fatalf("exit %d, want %d: %s", code, tt.want, stderr)
			}
		})
	}
}

func TestRejectedCheckWithoutFileIsNo(t *testing.T) {
	if code, _, stderr := runCLI(t, "rejected-check", "-dir", t.TempDir(), "-service", "pantry", "-digest", "d"); code != ExitNo {
		t.Fatalf("exit %d: %s", code, stderr)
	}
}

func TestRejectedCheckUnreadableFileIsAnError(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, RejectedDigestFile), 0o755); err != nil {
		t.Fatal(err)
	}
	code, _, stderr := runCLI(t, "rejected-check", "-dir", dir, "-service", "pantry", "-digest", "d")
	if code != ExitError || !strings.Contains(stderr, "could not read") {
		t.Fatalf("exit %d: %s", code, stderr)
	}
}

func TestRejectedAddStartsFileWithHeader(t *testing.T) {
	dir := t.TempDir()
	code, _, stderr := runCLI(t, "rejected-add", "-dir", dir, "-service", "pantry", "-digest", "repo@sha256:aaa")
	if code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if want := "pantry update: recorded rejected pantry digest repo@sha256:aaa\n"; stderr != want {
		t.Fatalf("stderr = %q, want %q", stderr, want)
	}
	if got, want := readFile(t, filepath.Join(dir, RejectedDigestFile)), rejectedDigestHeader+"pantry\trepo@sha256:aaa\n"; got != want {
		t.Fatalf("file = %q, want %q", got, want)
	}
}

func TestRejectedAddSkipsRecordedDigest(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, RejectedDigestFile)
	before := rejectedDigestHeader + "pantry\trepo@sha256:aaa\n"
	writeFile(t, path, before)
	code, _, stderr := runCLI(t, "rejected-add", "-dir", dir, "-service", "pantry", "-digest", "repo@sha256:aaa")
	if code != ExitOK || stderr != "" {
		t.Fatalf("exit %d: %q", code, stderr)
	}
	if got := readFile(t, path); got != before {
		t.Fatalf("file changed: %q", got)
	}
}

func TestRejectedAddKeepsHandEditedLastLineSeparate(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, RejectedDigestFile)
	writeFile(t, path, "caddy\trepo@sha256:ccc")
	if code, _, stderr := runCLI(t, "rejected-add", "-dir", dir, "-service", "pantry", "-digest", "repo@sha256:aaa"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if got, want := readFile(t, path), "caddy\trepo@sha256:ccc\npantry\trepo@sha256:aaa\n"; got != want {
		t.Fatalf("file = %q, want %q", got, want)
	}
}

func TestRejectedAddRefusesMissingArguments(t *testing.T) {
	dir := t.TempDir()
	code, _, stderr := runCLI(t, "rejected-add", "-dir", dir, "-service", "pantry")
	if code != ExitUsage || !strings.Contains(stderr, "rejected-add needs -dir, -service, -digest") {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if _, err := os.Stat(filepath.Join(dir, RejectedDigestFile)); !os.IsNotExist(err) {
		t.Fatalf("file written without a digest: %v", err)
	}
}

func TestSkipPruneDropsMarksNoLongerRejected(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, RejectedDigestFile), rejectedDigestHeader+"pantry\tkeep\n")
	mark := filepath.Join(dir, SkipWarnedFile)
	writeFile(t, mark, "pantry\tkeep\npantry\tretried\n\nbroken-line\n")
	if code, _, stderr := runCLI(t, "skip-prune", "-dir", dir); code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if got := readFile(t, mark); got != "pantry\tkeep\n" {
		t.Fatalf("marks = %q", got)
	}
}

func TestSkipPruneWithoutMarksWritesNothing(t *testing.T) {
	dir := t.TempDir()
	if code, _, stderr := runCLI(t, "skip-prune", "-dir", dir); code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if _, err := os.Stat(filepath.Join(dir, SkipWarnedFile)); !os.IsNotExist(err) {
		t.Fatalf("marks file created: %v", err)
	}
}

func TestSkipNoteWarnsOnceThenStaysQuiet(t *testing.T) {
	dir := t.TempDir()
	code, _, first := runCLI(t, "skip-note", "-dir", dir, "-service", "pantry", "-digest", "repo@sha256:aaa")
	if code != ExitOK {
		t.Fatalf("exit %d: %s", code, first)
	}
	if want := "<4>pantry update: warning: skipping rejected repo@sha256:aaa; delete that line in .update-rejected-digest to retry it\n"; first != want {
		t.Fatalf("first skip = %q, want %q", first, want)
	}
	code, _, second := runCLI(t, "skip-note", "-dir", dir, "-service", "pantry", "-digest", "repo@sha256:aaa")
	if code != ExitOK || second != "pantry update: skipping rejected repo@sha256:aaa\n" {
		t.Fatalf("second skip exit %d: %q", code, second)
	}
	if got := readFile(t, filepath.Join(dir, SkipWarnedFile)); got != "pantry\trepo@sha256:aaa\n" {
		t.Fatalf("marks = %q", got)
	}
}
