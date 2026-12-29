package archcheck

import (
	_ "embed"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

//go:embed baseline.json
var baselineJSON []byte

type baselines struct {
	FuncLines map[string]int `json:"funcLines"`
	Layering  map[string]int `json:"layering"`
	TestHooks map[string]int `json:"testHooks"`
}

const module = "github.com/Rhionin/stockbot"

var layers = LayerRules{
	Module:           module,
	HTTPLayer:        module + "/internal/server",
	AllowedImporters: []string{"internal/server", "cmd"},
	NoNetHTTP: []string{
		"internal/shopping", "internal/inventory", "internal/scan",
		"internal/auth", "internal/group", "internal/supply",
	},
}

type goFile struct {
	rel string
	src []byte
}

func repoGoFiles(t *testing.T) []goFile {
	t.Helper()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	var files []goFile
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			n := d.Name()
			if path != root && (strings.HasPrefix(n, ".") || n == "node_modules" || n == "target" || n == "vendor") {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if IsGenerated(src) {
			return nil
		}
		rel, _ := filepath.Rel(root, path)
		files = append(files, goFile{rel: filepath.ToSlash(rel), src: src})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func loadBaselines(t *testing.T) baselines {
	t.Helper()
	var b baselines
	if err := json.Unmarshal(baselineJSON, &b); err != nil {
		t.Fatal(err)
	}
	return b
}

func report(t *testing.T, problems []string) {
	t.Helper()
	sort.Strings(problems)
	for _, p := range problems {
		t.Error(p)
	}
}

func TestGofmt(t *testing.T) {
	for _, f := range repoGoFiles(t) {
		ok, err := CheckFormat(f.src)
		if err != nil {
			t.Errorf("%s does not parse: %v", f.rel, err)
		} else if !ok {
			t.Errorf("%s is not gofmt-formatted; run gofmt -w %s", f.rel, f.rel)
		}
	}
}

func TestFunctionLength(t *testing.T) {
	current := map[string]int{}
	for _, f := range repoGoFiles(t) {
		if strings.HasSuffix(f.rel, "_test.go") {
			continue
		}
		fns, err := FunctionLengths(f.src, MaxFuncLines)
		if err != nil {
			t.Fatalf("%s: %v", f.rel, err)
		}
		for _, fn := range fns {
			current[f.rel+" "+fn.Name] = fn.Lines
		}
	}
	report(t, Diff("function length", loadBaselines(t).FuncLines, current,
		"Split the function into named steps so its body is at most 100 lines; do not add it to the baseline."))
}

func TestLayering(t *testing.T) {
	current := map[string]int{}
	for _, f := range repoGoFiles(t) {
		if strings.HasSuffix(f.rel, "_test.go") {
			continue
		}
		imps, err := Imports(f.src)
		if err != nil {
			t.Fatalf("%s: %v", f.rel, err)
		}
		for _, v := range layers.LayerViolations(filepath.ToSlash(filepath.Dir(f.rel)), imps) {
			current[f.rel+" imports "+v]++
		}
	}
	report(t, Diff("layering", loadBaselines(t).Layering, current,
		"Move the HTTP-specific code into internal/server (or take plain values instead of net/http types); do not add it to the baseline."))
}

func TestTestHooksLiveInTestFiles(t *testing.T) {
	current := map[string]int{}
	for _, f := range repoGoFiles(t) {
		if strings.HasSuffix(f.rel, "_test.go") {
			continue
		}
		hooks, err := TestHooks(f.src)
		if err != nil {
			t.Fatalf("%s: %v", f.rel, err)
		}
		for _, h := range hooks {
			current[f.rel+" "+h]++
		}
	}
	report(t, Diff("test hook", loadBaselines(t).TestHooks, current,
		"Move the ForTest hook into an export_test.go file in the same package; do not add it to the baseline."))
}
