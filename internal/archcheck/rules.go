// Package archcheck holds source-level guardrails that run under go test:
// gofmt, function length, package layering and test-only hooks. Rules that
// have existing offenders compare against a shrink-only baseline.
package archcheck

import (
	"bytes"
	"fmt"
	"go/ast"
	"go/format"
	"go/parser"
	"go/token"
	"strconv"
	"strings"
)

// MaxFuncLines is the longest function body (braces included) allowed
// without a baseline entry.
const MaxFuncLines = 100

// CheckFormat reports whether src is already gofmt-formatted.
func CheckFormat(src []byte) (bool, error) {
	out, err := format.Source(src)
	if err != nil {
		return false, err
	}
	return bytes.Equal(out, src), nil
}

// IsGenerated reports whether src carries the standard generated-code header.
func IsGenerated(src []byte) bool {
	for _, line := range strings.Split(string(src), "\n") {
		if strings.HasPrefix(line, "package ") {
			return false
		}
		if strings.HasPrefix(line, "// Code generated") && strings.HasSuffix(strings.TrimSpace(line), "DO NOT EDIT.") {
			return true
		}
	}
	return false
}

// FuncLength is one function's body length in lines.
type FuncLength struct {
	Name  string
	Lines int
}

func parse(src []byte, mode parser.Mode) (*token.FileSet, *ast.File, error) {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "src.go", src, mode)
	return fset, f, err
}

// FunctionLengths returns every function and method in src whose body spans
// more than limit lines. Methods are named Recv.Name.
func FunctionLengths(src []byte, limit int) ([]FuncLength, error) {
	fset, f, err := parse(src, 0)
	if err != nil {
		return nil, err
	}
	var out []FuncLength
	for _, d := range f.Decls {
		fd, ok := d.(*ast.FuncDecl)
		if !ok || fd.Body == nil {
			continue
		}
		n := fset.Position(fd.Body.Rbrace).Line - fset.Position(fd.Body.Lbrace).Line + 1
		if n > limit {
			out = append(out, FuncLength{Name: funcName(fd), Lines: n})
		}
	}
	return out, nil
}

func funcName(fd *ast.FuncDecl) string {
	if fd.Recv == nil || len(fd.Recv.List) == 0 {
		return fd.Name.Name
	}
	t := fd.Recv.List[0].Type
	if s, ok := t.(*ast.StarExpr); ok {
		t = s.X
	}
	if ix, ok := t.(*ast.IndexExpr); ok {
		t = ix.X
	}
	if ix, ok := t.(*ast.IndexListExpr); ok {
		t = ix.X
	}
	if id, ok := t.(*ast.Ident); ok {
		return id.Name + "." + fd.Name.Name
	}
	return fd.Name.Name
}

// Imports returns the import paths declared in src.
func Imports(src []byte) ([]string, error) {
	_, f, err := parse(src, parser.ImportsOnly)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, im := range f.Imports {
		p, err := strconv.Unquote(im.Path.Value)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, nil
}

// TestHookSuffix marks exported identifiers that exist only for tests.
const TestHookSuffix = "ForTest"

// TestHooks returns the exported top-level functions, methods, types, vars
// and consts in src whose names end in ForTest.
func TestHooks(src []byte) ([]string, error) {
	_, f, err := parse(src, 0)
	if err != nil {
		return nil, err
	}
	var out []string
	add := func(id *ast.Ident) {
		if id.IsExported() && strings.HasSuffix(id.Name, TestHookSuffix) {
			out = append(out, id.Name)
		}
	}
	for _, d := range f.Decls {
		switch d := d.(type) {
		case *ast.FuncDecl:
			if d.Recv == nil {
				add(d.Name)
			} else if strings.HasSuffix(d.Name.Name, TestHookSuffix) && d.Name.IsExported() {
				out = append(out, funcName(d))
			}
		case *ast.GenDecl:
			for _, s := range d.Specs {
				switch s := s.(type) {
				case *ast.TypeSpec:
					add(s.Name)
				case *ast.ValueSpec:
					for _, n := range s.Names {
						add(n)
					}
				}
			}
		}
	}
	return out, nil
}

// LayerRules describes which imports a package directory may not make.
type LayerRules struct {
	Module string
	// HTTPLayer is the import path nothing outside AllowedImporters may import.
	HTTPLayer string
	// AllowedImporters are directory prefixes (slash-separated, repo-relative)
	// that may import the HTTP layer.
	AllowedImporters []string
	// NoNetHTTP lists directory prefixes whose packages must not import net/http.
	NoNetHTTP []string
}

// LayerViolations returns the forbidden imports a file in dir makes, each as
// the import path.
func (r LayerRules) LayerViolations(dir string, imports []string) []string {
	var out []string
	for _, imp := range imports {
		if imp == r.HTTPLayer || strings.HasPrefix(imp, r.HTTPLayer+"/") {
			if !hasDirPrefix(dir, r.AllowedImporters) {
				out = append(out, imp)
			}
		}
		if imp == "net/http" && hasDirPrefix(dir, r.NoNetHTTP) {
			out = append(out, imp)
		}
	}
	return out
}

func hasDirPrefix(dir string, prefixes []string) bool {
	for _, p := range prefixes {
		if dir == p || strings.HasPrefix(dir, p+"/") {
			return true
		}
	}
	return false
}

// Diff compares current offenders against a shrink-only baseline. A key
// missing from the baseline is new, a baseline key missing from current is
// stale, and a value above the baseline has grown.
func Diff(rule string, baseline, current map[string]int, fix string) []string {
	var out []string
	for k, v := range current {
		b, ok := baseline[k]
		switch {
		case !ok:
			out = append(out, fmt.Sprintf("%s: new offender %s (%d). %s", rule, k, v, fix))
		case v > b:
			out = append(out, fmt.Sprintf("%s: %s grew from %d to %d. %s", rule, k, b, v, fix))
		}
	}
	for k := range baseline {
		if _, ok := current[k]; !ok {
			out = append(out, fmt.Sprintf("%s: %s is fixed; remove it from the baseline in internal/archcheck/baseline.json", rule, k))
		}
	}
	return out
}
