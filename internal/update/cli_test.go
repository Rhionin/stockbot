package update

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var fixedNow = func() time.Time { return time.Date(2026, 12, 12, 8, 30, 5, 0, time.FixedZone("MST", -7*3600)) }

func runCLI(t *testing.T, args ...string) (code int, stdout, stderr string) {
	return runCLIWithInput(t, "", args...)
}

func runCLIWithInput(t *testing.T, stdin string, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut strings.Builder
	code = CLI(args, strings.NewReader(stdin), &out, &errOut, fixedNow)
	return code, out.String(), errOut.String()
}

func TestDeployStatusWritesRecord(t *testing.T) {
	dir := t.TempDir()
	code, _, stderr := runCLI(t, "deploy-status", "-dir", dir, "-result", "blocked", "-reason", "pre_deploy_backup_failed", "-revision", "abc123")
	if code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	got, err := os.ReadFile(filepath.Join(dir, DeployStatusFile))
	if err != nil {
		t.Fatal(err)
	}
	want := "result=blocked\nreason=pre_deploy_backup_failed\ntimestamp=2026-12-12T15:30:05Z\nimage_revision=abc123\nwriter=go\n"
	if string(got) != want {
		t.Fatalf("status file:\n%s\nwant:\n%s", got, want)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("temp file left behind: %v", entries)
	}
}

func TestDeployStatusReplacesPreviousRecord(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, DeployStatusFile)
	if err := os.WriteFile(dest, []byte("result=success\nreason=deploy_ok\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if code, _, stderr := runCLI(t, "deploy-status", "-dir="+dir, "-result=success", "-reason=host_refresh_failed"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	got, _ := os.ReadFile(dest)
	if !strings.Contains(string(got), "reason=host_refresh_failed\n") || !strings.Contains(string(got), "image_revision=\n") {
		t.Fatalf("status file not replaced:\n%s", got)
	}
}

func TestDeployStatusRejectsBadArguments(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want string
	}{
		{"missing reason", []string{"-result", "success"}, "needs -dir, -result and -reason"},
		{"missing result", []string{"-reason", "deploy_ok"}, "needs -dir, -result and -reason"},
		{"unknown flag", []string{"-result", "success", "-reason", "deploy_ok", "-color", "blue"}, "flag provided but not defined"},
		{"extra argument", []string{"-result", "success", "-reason", "deploy_ok", "extra"}, `unexpected argument "extra"`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			args := append([]string{"deploy-status", "-dir", dir}, tc.args...)
			code, _, stderr := runCLI(t, args...)
			if code != ExitUsage {
				t.Fatalf("exit %d, want %d", code, ExitUsage)
			}
			if !strings.Contains(stderr, tc.want) {
				t.Fatalf("stderr %q, want %q", stderr, tc.want)
			}
			if _, err := os.Stat(filepath.Join(dir, DeployStatusFile)); !os.IsNotExist(err) {
				t.Fatalf("status file written on bad arguments: %v", err)
			}
		})
	}
}

func TestDeployStatusMissingDirFails(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "absent")
	code, _, stderr := runCLI(t, "deploy-status", "-dir", dir, "-result", "success", "-reason", "deploy_ok")
	if code != ExitError {
		t.Fatalf("exit %d, want %d", code, ExitError)
	}
	if !strings.Contains(stderr, "could not write") {
		t.Fatalf("stderr %q", stderr)
	}
}

func TestCLICommands(t *testing.T) {
	if code, _, stderr := runCLI(t); code != ExitUsage || !strings.Contains(stderr, "usage:") {
		t.Fatalf("no args: exit %d stderr %q", code, stderr)
	}
	if code, _, stderr := runCLI(t, "launch"); code != ExitUsage || !strings.Contains(stderr, `unknown command "launch"`) {
		t.Fatalf("unknown: exit %d stderr %q", code, stderr)
	}
	if code, stdout, _ := runCLI(t, "version"); code != ExitOK || !strings.HasPrefix(stdout, "stockbot-pantry-update ") {
		t.Fatalf("version: exit %d stdout %q", code, stdout)
	}
	if code, stdout, _ := runCLI(t, "help"); code != ExitOK || !strings.Contains(stdout, "deploy-status") {
		t.Fatalf("help: exit %d stdout %q", code, stdout)
	}
}
