// Package tsgen writes TypeScript declarations for Go API types, so the web
// client and the Android shell read the shapes the server really sends.
//
// Field rules follow github.com/go-json-experiment/json, which the server
// writes with: `omitempty` drops a value that encodes as null, "", [] or {}
// (never a number or a bool), `omitzero` drops a Go zero value, a nil slice
// encodes as [] and a nil map as {}, and only fields tagged `inline` flatten.
//
// A `tstype:"T"` tag replaces a field's TypeScript type with T, for a closed
// set the Go field holds as a plain string. Append ",optional" or ",required"
// to override whether the field may be absent.
package tsgen

import (
	"encoding"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Enum is a Go string type emitted as a union of its constants.
type Enum struct {
	Name   string
	Type   reflect.Type
	Values []string
}

// EnumOf builds an Enum from a named string type's constants.
func EnumOf[T ~string](name string, values ...T) Enum {
	e := Enum{Name: name, Type: reflect.TypeFor[T]()}
	for _, v := range values {
		e.Values = append(e.Values, string(v))
	}
	return e
}

// Decl is a Go struct emitted as a TypeScript interface.
type Decl struct {
	Name string
	Type reflect.Type
	Doc  string
}

// DeclOf names a Go struct for the output.
func DeclOf[T any](name, doc string) Decl {
	return Decl{Name: name, Type: reflect.TypeFor[T](), Doc: doc}
}

// External is a Go type that stays hand-written in TypeScript for now. The
// generated file imports Name from From instead of declaring it.
type External struct {
	Name string
	Type reflect.Type
	From string
}

// ExternalOf maps a Go type to a hand-written TypeScript type.
func ExternalOf[T any](name, from string) External {
	return External{Name: name, Type: reflect.TypeFor[T](), From: from}
}

// Config is everything one generated file declares.
type Config struct {
	Header    string
	Externals []External
	// TypeImports are names a tstype tag uses, keyed by the module they come from.
	TypeImports map[string][]string
	Enums       []Enum
	Decls       []Decl
}

var (
	timeType      = reflect.TypeFor[time.Time]()
	jsonMarshaler = reflect.TypeFor[json.Marshaler]()
	textMarshaler = reflect.TypeFor[encoding.TextMarshaler]()
)

type generator struct {
	names map[reflect.Type]string
	enums map[reflect.Type]bool
}

// Generate renders cfg as TypeScript source.
func Generate(cfg Config) (string, error) {
	g := generator{names: map[reflect.Type]string{}, enums: map[reflect.Type]bool{}}
	seen := map[string]bool{}
	claim := func(name string, t reflect.Type) error {
		if seen[name] {
			return fmt.Errorf("%s is declared twice", name)
		}
		if _, dup := g.names[t]; dup {
			return fmt.Errorf("%v is registered twice", t)
		}
		seen[name] = true
		g.names[t] = name
		return nil
	}
	for _, e := range cfg.Externals {
		if err := claim(e.Name, e.Type); err != nil {
			return "", err
		}
	}
	for _, e := range cfg.Enums {
		if e.Type.Kind() != reflect.String {
			return "", fmt.Errorf("enum %s is not a string type", e.Name)
		}
		if len(e.Values) == 0 {
			return "", fmt.Errorf("enum %s has no values", e.Name)
		}
		if err := claim(e.Name, e.Type); err != nil {
			return "", err
		}
		g.enums[e.Type] = true
	}
	for _, d := range cfg.Decls {
		if d.Type.Kind() != reflect.Struct {
			return "", fmt.Errorf("%s is not a struct", d.Name)
		}
		if err := claim(d.Name, d.Type); err != nil {
			return "", err
		}
	}

	var b strings.Builder
	b.WriteString(cfg.Header)
	imports := map[string][]string{}
	for _, e := range cfg.Externals {
		imports[e.From] = append(imports[e.From], e.Name)
	}
	for from, names := range cfg.TypeImports {
		imports[from] = append(imports[from], names...)
	}
	froms := make([]string, 0, len(imports))
	for from := range imports {
		froms = append(froms, from)
	}
	sort.Strings(froms)
	for _, from := range froms {
		names := dedupe(imports[from])
		fmt.Fprintf(&b, "import type { %s } from %s;\n", strings.Join(names, ", "), strconv.Quote(from))
	}
	if len(froms) > 0 {
		b.WriteString("\n")
	}

	for _, e := range cfg.Enums {
		quoted := make([]string, len(e.Values))
		for i, v := range e.Values {
			quoted[i] = "'" + v + "'"
		}
		fmt.Fprintf(&b, "/** Go: %s */\nexport type %s = %s;\n\n", goName(e.Type), e.Name, strings.Join(quoted, " | "))
	}
	for _, d := range cfg.Decls {
		fields, err := g.fields(d.Type)
		if err != nil {
			return "", fmt.Errorf("%s: %w", d.Name, err)
		}
		doc := "Go: " + goName(d.Type)
		if d.Doc != "" {
			doc = d.Doc + " " + doc
		}
		fmt.Fprintf(&b, "/** %s */\nexport interface %s {\n", doc, d.Name)
		for _, f := range fields {
			opt := ""
			if f.optional {
				opt = "?"
			}
			fmt.Fprintf(&b, "  %s%s: %s;\n", f.name, opt, f.ts)
		}
		b.WriteString("}\n\n")
	}
	return strings.TrimRight(b.String(), "\n") + "\n", nil
}

type field struct {
	name     string
	ts       string
	optional bool
	depth    int
}

// hasCustomEncoding reports whether t writes its own JSON, which field tags
// cannot describe.
func hasCustomEncoding(t reflect.Type) bool {
	for _, c := range []reflect.Type{t, reflect.PointerTo(t)} {
		if c.Implements(jsonMarshaler) || c.Implements(textMarshaler) {
			return true
		}
		if _, ok := c.MethodByName("MarshalJSONTo"); ok {
			return true
		}
	}
	return false
}

func (g *generator) fields(t reflect.Type) ([]field, error) {
	var out []field
	if err := g.collect(t, 0, &out); err != nil {
		return nil, err
	}
	// A shallower field hides an inlined one with the same name, as in the encoder.
	keep := map[string]int{}
	for i, f := range out {
		j, ok := keep[f.name]
		if !ok {
			keep[f.name] = i
			continue
		}
		switch {
		case f.depth < out[j].depth:
			keep[f.name] = i
		case f.depth == out[j].depth:
			return nil, fmt.Errorf("field %q appears twice at one depth", f.name)
		}
	}
	var res []field
	for i, f := range out {
		if keep[f.name] == i {
			res = append(res, f)
		}
	}
	return res, nil
}

func (g *generator) collect(t reflect.Type, depth int, out *[]field) error {
	if hasCustomEncoding(t) {
		return fmt.Errorf("%s writes its own JSON, so register it as an External", goName(t))
	}
	for i := range t.NumField() {
		sf := t.Field(i)
		tag, hasTag := sf.Tag.Lookup("json")
		if tag == "-" {
			continue
		}
		name, opts, _ := strings.Cut(tag, ",")
		options := map[string]bool{}
		for o := range strings.SplitSeq(opts, ",") {
			if o != "" {
				options[o] = true
			}
		}
		if options["inline"] {
			ft := sf.Type
			if ft.Kind() == reflect.Pointer {
				ft = ft.Elem()
			}
			if ft.Kind() != reflect.Struct {
				return fmt.Errorf("inline field %s is not a struct", sf.Name)
			}
			if err := g.collect(ft, depth+1, out); err != nil {
				return err
			}
			continue
		}
		if !sf.IsExported() {
			continue
		}
		if sf.Anonymous && !hasTag {
			return fmt.Errorf("embedded field %s needs a json tag (inline or a name)", sf.Name)
		}
		if name == "" {
			name = sf.Name
		}
		if options["string"] {
			return fmt.Errorf("field %s uses the string option, which tsgen does not support", sf.Name)
		}
		f, err := g.field(sf, name, options)
		if err != nil {
			return err
		}
		f.depth = depth
		*out = append(*out, f)
	}
	return nil
}

func (g *generator) field(sf reflect.StructField, name string, options map[string]bool) (field, error) {
	ft := sf.Type
	nullable := false
	if ft.Kind() == reflect.Pointer {
		nullable = true
		ft = ft.Elem()
	}
	var ts string
	if override, _, _ := strings.Cut(sf.Tag.Get("tstype"), ","); override == "" {
		var err error
		if ts, err = g.typeOf(ft); err != nil {
			return field{}, fmt.Errorf("field %s: %w", sf.Name, err)
		}
	}
	optional := options["omitzero"] || (options["omitempty"] && (nullable || canEncodeEmpty(ft)))
	if nullable && !optional {
		ts += " | null"
	}
	if override, ok := sf.Tag.Lookup("tstype"); ok {
		typ, mode, _ := strings.Cut(override, ",")
		if typ != "" {
			ts = typ
		}
		switch mode {
		case "":
		case "optional":
			optional = true
		case "required":
			optional = false
		default:
			return field{}, fmt.Errorf("field %s: unknown tstype option %q", sf.Name, mode)
		}
	}
	return field{name: name, ts: ts, optional: optional}, nil
}

// canEncodeEmpty reports whether a value of t can encode as "", [] or {},
// the values omitempty drops.
func canEncodeEmpty(t reflect.Type) bool {
	switch t.Kind() {
	case reflect.String, reflect.Slice, reflect.Array, reflect.Map:
		return true
	case reflect.Interface:
		return true
	}
	return false
}

func (g *generator) typeOf(t reflect.Type) (string, error) {
	if name, ok := g.names[t]; ok {
		return name, nil
	}
	if t == timeType {
		return "string", nil
	}
	switch t.Kind() {
	case reflect.String:
		return "string", nil
	case reflect.Bool:
		return "boolean", nil
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64,
		reflect.Float32, reflect.Float64:
		return "number", nil
	case reflect.Interface:
		return "unknown", nil
	case reflect.Slice, reflect.Array:
		if t.Elem().Kind() == reflect.Uint8 {
			return "", errors.New("byte slices are not supported")
		}
		elem, err := g.typeOf(t.Elem())
		if err != nil {
			return "", err
		}
		if strings.Contains(elem, " ") {
			elem = "(" + elem + ")"
		}
		return elem + "[]", nil
	case reflect.Map:
		if t.Key().Kind() != reflect.String {
			return "", fmt.Errorf("map key %v is not a string", t.Key())
		}
		elem, err := g.typeOf(t.Elem())
		if err != nil {
			return "", err
		}
		return "Record<string, " + elem + ">", nil
	case reflect.Pointer:
		elem, err := g.typeOf(t.Elem())
		if err != nil {
			return "", err
		}
		return elem + " | null", nil
	}
	return "", fmt.Errorf("%v is not registered", goName(t))
}

func goName(t reflect.Type) string {
	pkg := t.PkgPath()
	if i := strings.LastIndex(pkg, "/"); i >= 0 {
		pkg = pkg[i+1:]
	}
	if pkg == "" {
		return t.String()
	}
	return pkg + "." + t.Name()
}

func dedupe(names []string) []string {
	sort.Strings(names)
	out := names[:0]
	for i, n := range names {
		if i == 0 || n != names[i-1] {
			out = append(out, n)
		}
	}
	return out
}
