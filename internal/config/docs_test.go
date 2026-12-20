package config

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("go.mod not found")
		}
		dir = parent
	}
}

func TestEveryKeyIsDocumented(t *testing.T) {
	root := repoRoot(t)
	var docs strings.Builder
	for _, name := range []string{"deploy/.env.example", "deploy/README.md", "cmd/server/README.md"} {
		b, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			t.Fatal(err)
		}
		docs.Write(b)
	}
	for _, key := range Keys() {
		if !regexp.MustCompile(`\b` + regexp.QuoteMeta(key) + `\b`).MatchString(docs.String()) {
			t.Errorf("%s is read by the server but is not in deploy/.env.example, deploy/README.md or cmd/server/README.md", key)
		}
	}
}

// getenvAllowed lists the non-test files that may call os.Getenv or
// os.LookupEnv, each with the reason it stays out of the server config.
var getenvAllowed = map[string]string{
	"internal/config/config.go": "the one place the process environment is read",
	"cmd/grocy-sync/main.go":    "separate binary; its keys are listed in Keys",
	"internal/backup/cli.go":    "stockbot-backup is a separate binary; BACKUP_AGE_RECIPIENT is listed in Keys",
	"internal/hub/cli.go":       "the hub is a separate binary with its own keys (HUB_*, AWS_*, R2_*)",
}

func TestNoStrayEnvReads(t *testing.T) {
	root := repoRoot(t)
	call := regexp.MustCompile(`\bos\.(Getenv|LookupEnv|Environ)\b`)
	literal := regexp.MustCompile(`(?:getenv|Getenv|LookupEnv)\("([A-Z][A-Z0-9_]+)"\)`)
	known := map[string]bool{}
	for _, k := range Keys() {
		known[k] = true
	}
	for _, dir := range []string{"cmd", "internal"} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return err
			}
			rel, _ := filepath.Rel(root, path)
			rel = filepath.ToSlash(rel)
			src, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if _, ok := getenvAllowed[rel]; !ok && call.Match(src) {
				t.Errorf("%s reads the environment directly; add the setting to internal/config", rel)
			}
			if strings.HasPrefix(rel, "internal/hub/") || strings.HasPrefix(rel, "internal/config/") {
				return nil
			}
			for _, m := range literal.FindAllSubmatch(src, -1) {
				if !known[string(m[1])] {
					t.Errorf("%s reads %s, which internal/config does not list", rel, m[1])
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}
