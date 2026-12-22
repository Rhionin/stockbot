package config

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// envReaders are the functions whose first argument is an environment
// variable name: the os functions and the local helpers that wrap them.
var envReaders = map[string]bool{
	"Getenv": true, "LookupEnv": true, "getenv": true,
	"envOr": true, "trim": true, "orDefault": true, "on": true, "duration": true,
}

// envExempt lists names the scan cannot see as literals.
var envExempt = map[string]string{
	"HEADLESS_USER_ID": "retired variable built by concatenation so the program no longer carries it as one literal",
}

var envName = regexp.MustCompile(`^[A-Z][A-Z0-9_]+$`)

func envNamesRead(t *testing.T, root string) map[string]string {
	t.Helper()
	found := map[string]string{}
	fset := token.NewFileSet()
	for _, top := range []string{"cmd", "internal"} {
		err := filepath.WalkDir(filepath.Join(root, top), func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return err
			}
			file, err := parser.ParseFile(fset, path, nil, 0)
			if err != nil {
				return err
			}
			consts := map[string]string{}
			ast.Inspect(file, func(n ast.Node) bool {
				vs, ok := n.(*ast.ValueSpec)
				if !ok || len(vs.Names) != len(vs.Values) {
					return true
				}
				for i, v := range vs.Values {
					if lit, ok := v.(*ast.BasicLit); ok && lit.Kind == token.STRING {
						if s, err := strconv.Unquote(lit.Value); err == nil {
							consts[vs.Names[i].Name] = s
						}
					}
				}
				return true
			})
			rel, _ := filepath.Rel(root, path)
			ast.Inspect(file, func(n ast.Node) bool {
				call, ok := n.(*ast.CallExpr)
				if !ok || len(call.Args) == 0 {
					return true
				}
				var name string
				switch fn := call.Fun.(type) {
				case *ast.Ident:
					name = fn.Name
				case *ast.SelectorExpr:
					name = fn.Sel.Name
				}
				if !envReaders[name] {
					return true
				}
				var key string
				switch arg := call.Args[0].(type) {
				case *ast.BasicLit:
					if arg.Kind == token.STRING {
						key, _ = strconv.Unquote(arg.Value)
					}
				case *ast.Ident:
					key = consts[arg.Name]
				}
				if envName.MatchString(key) {
					found[key] = rel
				}
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	return found
}

func TestEveryEnvVarIsInReference(t *testing.T) {
	root := repoRoot(t)
	doc, err := os.ReadFile(filepath.Join(root, "docs", "environment.md"))
	if err != nil {
		t.Fatal(err)
	}
	found := envNamesRead(t, root)
	if len(found) < 40 {
		t.Fatalf("found only %d environment variables; the source scan is broken", len(found))
	}
	names := make([]string, 0, len(found))
	for name := range found {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if !strings.Contains(string(doc), "`"+name+"`") {
			t.Errorf("%s is read in %s but has no row in docs/environment.md", name, found[name])
		}
	}
	for name, reason := range envExempt {
		if reason == "" {
			t.Errorf("exemption for %s needs a reason", name)
		}
		if !strings.Contains(string(doc), "`"+name+"`") {
			t.Errorf("%s is exempt from the scan but has no row in docs/environment.md", name)
		}
	}
}
