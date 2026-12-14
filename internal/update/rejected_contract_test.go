package update

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Wrappers that call stockbot-pantry-update for the rejected-digest
// bookkeeping and compose image list, and their bash copies.
var (
	goWrapperFuncs = []string{
		"pantry_update_bin",
		"digest_was_rejected",
		"remember_rejected_digest",
		"prune_skip_warnings",
		"note_skipped_digest",
		"compose_service_images",
	}
	shellCopyFuncs = []string{
		"digest_was_rejected_shell",
		"remember_rejected_digest_shell",
		"prune_skip_warnings_shell",
		"note_skipped_digest_shell",
		"compose_service_images_shell",
	}
)

// bookkeepingScript drives the real functions the way a rollback and the
// next run do: record a digest, check it, skip it twice, retry it after an
// operator deletes the line, and list compose images.
const bookkeepingScript = `
check() { if digest_was_rejected "$1" "$2"; then echo "rejected $1 $2"; else echo "allowed $1 $2"; fi; }
remember_rejected_digest pantry repo@sha256:new
remember_rejected_digest pantry repo@sha256:new
check pantry repo@sha256:new
check caddy repo@sha256:new
note_skipped_digest pantry repo@sha256:new
note_skipped_digest pantry repo@sha256:new
prune_skip_warnings
cp "$PANTRY_DIR/.update-skip-warned" "$PANTRY_DIR/marks-before-retry"
cp "$PANTRY_DIR/.update-rejected-digest" "$PANTRY_DIR/rejected-before-retry"
printf '# operator retry\n' > "$PANTRY_DIR/.update-rejected-digest"
prune_skip_warnings
check pantry repo@sha256:new
fake_compose() { cat "$COMPOSE_FIXTURE"; }
compose=(fake_compose)
compose_service_images
`

type bashRun struct {
	stdout, stderr string
	err            error
}

func runBash(t *testing.T, funcs, body, pantryDir string) bashRun {
	t.Helper()
	fixture := filepath.Join(t.TempDir(), "compose-config.yml")
	writeFile(t, fixture, composeConfigFixture)
	cmd := exec.Command("bash", "-c", "set -euo pipefail\n"+funcs+"\n"+body)
	cmd.Env = append(os.Environ(), "PANTRY_DIR="+pantryDir, "COMPOSE_FIXTURE="+fixture)
	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return bashRun{stdout.String(), stderr.String(), err}
}

// The Go path runs with the bash copies left out of the script, so any call
// that did not reach the real binary fails with "command not found". The
// same script with only the bash copies (no binary) must print the same lines
// and leave the same files, since operators and the bash tests read both.
func TestBookkeepingWrappersUseRealGoBinary(t *testing.T) {
	goDir := pantryDirWithBinary(t)
	goRun := runBash(t, extractFuncs(t, goWrapperFuncs...), bookkeepingScript, goDir)
	if goRun.err != nil {
		t.Fatalf("go path: %v\nstdout=%s\nstderr=%s", goRun.err, goRun.stdout, goRun.stderr)
	}

	shellDir := t.TempDir()
	shellRun := runBash(t, extractFuncs(t, append(goWrapperFuncs, shellCopyFuncs...)...), bookkeepingScript, shellDir)
	if shellRun.err != nil {
		t.Fatalf("shell path: %v\nstdout=%s\nstderr=%s", shellRun.err, shellRun.stdout, shellRun.stderr)
	}

	wantStdout := "rejected pantry repo@sha256:new\n" +
		"allowed caddy repo@sha256:new\n" +
		"allowed pantry repo@sha256:new\n" +
		composeImagesWant
	wantStderr := "pantry update: recorded rejected pantry digest repo@sha256:new\n" +
		"<4>pantry update: warning: skipping rejected repo@sha256:new; delete that line in .update-rejected-digest to retry it\n" +
		"pantry update: skipping rejected repo@sha256:new\n"
	for name, run := range map[string]bashRun{"go": goRun, "shell": shellRun} {
		if run.stdout != wantStdout {
			t.Errorf("%s stdout = %q, want %q", name, run.stdout, wantStdout)
		}
		if run.stderr != wantStderr {
			t.Errorf("%s stderr = %q, want %q", name, run.stderr, wantStderr)
		}
	}
	for _, file := range []string{SkipWarnedFile, "marks-before-retry", "rejected-before-retry"} {
		if g, s := readFile(t, filepath.Join(goDir, file)), readFile(t, filepath.Join(shellDir, file)); g != s {
			t.Errorf("%s go=%q shell=%q", file, g, s)
		}
	}
	if got := readFile(t, filepath.Join(goDir, "marks-before-retry")); got != "pantry\trepo@sha256:new\n" {
		t.Errorf("marks before retry = %q", got)
	}
	if got := readFile(t, filepath.Join(goDir, SkipWarnedFile)); got != "" {
		t.Errorf("marks after retry = %q, want empty", got)
	}
}

func TestRejectedWrappersFallBackWhenGoBinaryFails(t *testing.T) {
	dir := pantryDirWithBinary(t)
	// The real binary cannot read a directory; the bash copy treats it as no
	// rejected digests, and cannot record one either.
	if err := os.Mkdir(filepath.Join(dir, RejectedDigestFile), 0o755); err != nil {
		t.Fatal(err)
	}
	funcs := extractFuncs(t, append(goWrapperFuncs, shellCopyFuncs...)...)

	run := runBash(t, funcs, `if digest_was_rejected pantry d; then echo rejected; else echo allowed; fi`, dir)
	if run.err != nil || run.stdout != "allowed\n" {
		t.Fatalf("check: err=%v stdout=%q stderr=%s", run.err, run.stdout, run.stderr)
	}
	if !strings.Contains(run.stderr, "could not read") || !strings.Contains(run.stderr, "could not read the rejected digests; using the shell copy") {
		t.Fatalf("check stderr = %q", run.stderr)
	}

	run = runBash(t, funcs, `remember_rejected_digest pantry d`, dir)
	if run.err == nil {
		t.Fatalf("recording into a directory succeeded: stderr=%s", run.stderr)
	}
	if !strings.Contains(run.stderr, "using the shell copy") || !strings.Contains(run.stderr, "PANTRY UPDATE FAILED") {
		t.Fatalf("record stderr = %q", run.stderr)
	}
}

func TestComposeImagesWrapperFallsBackWithoutPartialOutput(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin", "stockbot-pantry-update")
	if err := os.MkdirAll(filepath.Dir(bin), 0o755); err != nil {
		t.Fatal(err)
	}
	// A broken binary that prints one row before failing.
	if err := os.WriteFile(bin, []byte("#!/bin/sh\ncat >/dev/null\nprintf 'caddy\\tcaddy:2.8\\n'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	funcs := extractFuncs(t, append(goWrapperFuncs, shellCopyFuncs...)...)
	run := runBash(t, funcs, "fake_compose() { cat \"$COMPOSE_FIXTURE\"; }\ncompose=(fake_compose)\ncompose_service_images", dir)
	if run.err != nil {
		t.Fatalf("err=%v stderr=%s", run.err, run.stderr)
	}
	if run.stdout != composeImagesWant {
		t.Fatalf("stdout = %q, want %q", run.stdout, composeImagesWant)
	}
	if !strings.Contains(run.stderr, "could not list compose images; using the shell copy") {
		t.Fatalf("stderr = %q", run.stderr)
	}
}
