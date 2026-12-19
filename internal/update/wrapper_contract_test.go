package update

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
)

// The shell functions that call stockbot-pantry-update. The test fails if any
// is renamed or removed.
var wrapperFuncs = []string{
	"deploy_status_path",
	"pantry_update_bin",
	"write_deploy_status",
	"write_deploy_status_shell",
}

var statusTimestamp = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$`)

func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("caller")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}

func extractBashFunction(source, name string) (string, error) {
	idx := strings.Index(source, "\n"+name+"() {")
	if idx < 0 {
		return "", fmt.Errorf("missing function %q", name)
	}
	idx++
	depth := 0
	for i := idx + strings.Index(source[idx:], "{"); i < len(source); i++ {
		switch source[i] {
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return source[idx : i+1], nil
			}
		}
	}
	return "", fmt.Errorf("unclosed function %q", name)
}

func extractWrapper(t *testing.T) string {
	t.Helper()
	return extractFuncs(t, wrapperFuncs...)
}

// extractFuncs returns the named functions from the real updater script,
// read-only. It fails the test when one is missing or renamed.
func extractFuncs(t *testing.T, names ...string) string {
	t.Helper()
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash not on PATH")
	}
	raw, err := os.ReadFile(filepath.Join(repoRoot(t), "deploy", "systemd", "pantry-update.sh"))
	if err != nil {
		t.Fatalf("read updater script: %v", err)
	}
	var parts []string
	for _, name := range names {
		fn, err := extractBashFunction(string(raw), name)
		if err != nil {
			t.Fatal(err)
		}
		parts = append(parts, fn)
	}
	return strings.Join(parts, "\n\n")
}

// pantryDirWithBinary builds cmd/pantry-update into PANTRY_DIR/bin, where the
// host bundle refresh installs it.
func pantryDirWithBinary(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	out := filepath.Join(dir, "bin", "stockbot-pantry-update")
	cmd := exec.Command("go", "build", "-o", out, "./cmd/pantry-update")
	cmd.Dir = repoRoot(t)
	if combined, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("go build pantry-update: %v\n%s", err, combined)
	}
	return dir
}

// runWrapper calls write_deploy_status from the real script and returns the
// parsed status file and stderr.
func runWrapper(t *testing.T, wrapper, pantryDir string, args ...string) (map[string]string, []string, string) {
	t.Helper()
	script := "set -euo pipefail\n" + wrapper + "\nwrite_deploy_status \"$@\"\n"
	cmd := exec.Command("bash", append([]string{"-c", script, "_"}, args...)...)
	cmd.Env = append(os.Environ(), "PANTRY_DIR="+pantryDir)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	if out, err := cmd.Output(); err != nil {
		t.Fatalf("write_deploy_status: %v\nstdout=%s\nstderr=%s", err, out, stderr.String())
	}
	raw, err := os.ReadFile(filepath.Join(pantryDir, DeployStatusFile))
	if err != nil {
		t.Fatal(err)
	}
	fields := map[string]string{}
	var keys []string
	for _, line := range strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n") {
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			t.Fatalf("status line without '=': %q", line)
		}
		fields[k] = v
		keys = append(keys, k)
	}
	return fields, keys, stderr.String()
}

func TestWrapperUsesRealGoBinary(t *testing.T) {
	wrapper := extractWrapper(t)
	dir := pantryDirWithBinary(t)
	fields, keys, stderr := runWrapper(t, wrapper, dir, "success", "deploy_ok", "0123abc")
	if fields["writer"] != "go" {
		t.Fatalf("writer = %q, want go; stderr=%s", fields["writer"], stderr)
	}
	if stderr != "" {
		t.Fatalf("unexpected stderr: %s", stderr)
	}
	if fields["result"] != "success" || fields["reason"] != "deploy_ok" || fields["image_revision"] != "0123abc" {
		t.Fatalf("fields = %v", fields)
	}
	if !statusTimestamp.MatchString(fields["timestamp"]) {
		t.Fatalf("timestamp = %q", fields["timestamp"])
	}

	// The bash copy must write the same keys in the same order, so operators
	// and the bash tests read either file the same way.
	shellDir := t.TempDir()
	shellFields, shellKeys, _ := runWrapper(t, wrapper, shellDir, "success", "deploy_ok", "0123abc")
	if shellFields["writer"] != "bash" {
		t.Fatalf("missing binary: writer = %q, want bash", shellFields["writer"])
	}
	if strings.Join(keys, ",") != strings.Join(shellKeys, ",") {
		t.Fatalf("key order go=%v bash=%v", keys, shellKeys)
	}
}

func TestWrapperFallsBackWhenGoBinaryFails(t *testing.T) {
	wrapper := extractWrapper(t)
	dir := pantryDirWithBinary(t)
	// The real binary refuses an empty reason; the bash copy records it, as
	// it always has.
	fields, _, stderr := runWrapper(t, wrapper, dir, "blocked", "", "0123abc")
	if fields["writer"] != "bash" {
		t.Fatalf("writer = %q, want bash", fields["writer"])
	}
	if fields["result"] != "blocked" || fields["image_revision"] != "0123abc" {
		t.Fatalf("fields = %v", fields)
	}
	if !strings.Contains(stderr, "needs -dir, -result and -reason") || !strings.Contains(stderr, "using the shell copy") {
		t.Fatalf("stderr = %q", stderr)
	}
}
