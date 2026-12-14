package tsgen

import (
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/go-json-experiment/json"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestContractFileIsUpToDate(t *testing.T) {
	want, err := Generate(Contract())
	require.NoError(t, err)
	got, err := os.ReadFile(filepath.Join("..", "..", ContractPath))
	require.NoError(t, err)
	assert.Equal(t, want, string(got), "%s is out of date. Run: go run ./cmd/tsgen", ContractPath)
}

// The optional marks must agree with what the server's encoder really writes:
// a zero value carries every required key and none of the optional ones.
func TestContractOptionalityMatchesEncoder(t *testing.T) {
	cfg := Contract()
	g := generator{names: map[reflect.Type]string{}, enums: map[reflect.Type]bool{}}
	for _, e := range cfg.Externals {
		g.names[e.Type] = e.Name
	}
	for _, e := range cfg.Enums {
		g.names[e.Type] = e.Name
	}
	for _, d := range cfg.Decls {
		g.names[d.Type] = d.Name
	}
	for _, d := range cfg.Decls {
		t.Run(d.Name, func(t *testing.T) {
			fields, err := g.fields(d.Type)
			require.NoError(t, err)
			required := []string{}
			for _, f := range fields {
				if !f.optional {
					required = append(required, f.name)
				}
			}
			raw, err := json.Marshal(reflect.New(d.Type).Interface())
			require.NoError(t, err)
			var obj map[string]any
			require.NoError(t, json.Unmarshal(raw, &obj))
			keys := make([]string, 0, len(obj))
			for k := range obj {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			sort.Strings(required)
			assert.Equal(t, required, keys)
		})
	}
}

type color string

const (
	red  color = "red"
	blue color = "blue"
)

type inner struct {
	Shared string `json:"shared"`
	Deep   int    `json:"deep"`
}

type sample struct {
	inner    `json:",inline"`
	Shared   bool           `json:"shared"`
	Name     string         `json:"name"`
	Nick     string         `json:"nick,omitempty"`
	Count    int            `json:"count,omitempty"`
	Zero     int            `json:"zero,omitzero"`
	Ptr      *int           `json:"ptr"`
	PtrOpt   *int           `json:"ptrOpt,omitempty"`
	At       time.Time      `json:"at"`
	When     *time.Time     `json:"when"`
	Tags     []string       `json:"tags"`
	Hues     []*color       `json:"hues,omitempty"`
	Scores   map[string]int `json:"scores"`
	Any      any            `json:"any"`
	Hue      color          `json:"hue"`
	Kind     string         `json:"kind" tstype:"'a' | 'b'"`
	Forced   string         `json:"forced,omitempty" tstype:",required"`
	Maybe    int            `json:"maybe" tstype:",optional"`
	Skip     string         `json:"-"`
	private  string         //nolint:unused
	Untagged string
	Children map[string]sample `json:"children,omitempty"`
}

func TestGenerateWritesFieldRules(t *testing.T) {
	out, err := Generate(Config{
		Header: "// header\n",
		Enums:  []Enum{EnumOf("Color", red, blue)},
		Decls:  []Decl{DeclOf[sample]("Sample", "A sample.")},
	})
	require.NoError(t, err)
	assert.Equal(t, `// header
/** Go: tsgen.color */
export type Color = 'red' | 'blue';

/** A sample. Go: tsgen.sample */
export interface Sample {
  deep: number;
  shared: boolean;
  name: string;
  nick?: string;
  count: number;
  zero?: number;
  ptr: number | null;
  ptrOpt?: number;
  at: string;
  when: string | null;
  tags: string[];
  hues?: (Color | null)[];
  scores: Record<string, number>;
  any: unknown;
  hue: Color;
  kind: 'a' | 'b';
  forced: string;
  maybe?: number;
  Untagged: string;
  children?: Record<string, Sample>;
}
`, out)
}

func TestGenerateImportsExternalsByModule(t *testing.T) {
	type wrap struct {
		In inner `json:"in"`
	}
	out, err := Generate(Config{
		Externals:   []External{ExternalOf[inner]("Inner", "../types")},
		TypeImports: map[string][]string{"../types": {"Extra", "Inner"}, "./other": {"Other"}},
		Decls:       []Decl{DeclOf[wrap]("Wrap", "")},
	})
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(out, `import type { Extra, Inner } from "../types";
import type { Other } from "./other";

`), out)
	assert.Contains(t, out, "  in: Inner;\n")
	assert.NotContains(t, out, "interface Inner")
}

type withMarshaler struct{}

func (withMarshaler) MarshalJSON() ([]byte, error) { return []byte(`"x"`), nil }

func TestGenerateRefusesShapesItCannotDescribe(t *testing.T) {
	type unregistered struct {
		In inner `json:"in"`
	}
	type Base struct {
		ID string `json:"id"`
	}
	type embedded struct {
		Base
		Name string `json:"name"`
	}
	type stringOpt struct {
		N int `json:"n,string"`
	}
	type badMode struct {
		N int `json:"n" tstype:",sometimes"`
	}
	type other struct {
		Shared string `json:"shared"`
	}
	type clash struct {
		A inner `json:",inline"`
		B other `json:",inline"`
	}
	type bytes struct {
		B []byte `json:"b"`
	}
	type intKeys struct {
		M map[int]string `json:"m"`
	}
	cases := map[string]struct {
		cfg  Config
		want string
	}{
		"unregistered struct":  {Config{Decls: []Decl{DeclOf[unregistered]("U", "")}}, "tsgen.inner is not registered"},
		"embedded without tag": {Config{Decls: []Decl{DeclOf[embedded]("E", "")}}, "needs a json tag"},
		"string option":        {Config{Decls: []Decl{DeclOf[stringOpt]("S", "")}}, "string option"},
		"bad tstype mode":      {Config{Decls: []Decl{DeclOf[badMode]("B", "")}}, "unknown tstype option"},
		"same name twice":      {Config{Decls: []Decl{DeclOf[clash]("C", "")}}, "appears twice"},
		"byte slice":           {Config{Decls: []Decl{DeclOf[bytes]("B", "")}}, "byte slices"},
		"int map keys":         {Config{Decls: []Decl{DeclOf[intKeys]("M", "")}}, "is not a string"},
		"custom marshaler":     {Config{Decls: []Decl{DeclOf[withMarshaler]("W", "")}}, "writes its own JSON"},
		"duplicate name": {Config{Decls: []Decl{DeclOf[inner]("X", ""), DeclOf[sample]("X", "")}},
			"X is declared twice"},
		"duplicate type": {Config{Decls: []Decl{DeclOf[inner]("X", ""), DeclOf[inner]("Y", "")}},
			"registered twice"},
		"empty enum":      {Config{Enums: []Enum{EnumOf[color]("Color")}}, "has no values"},
		"non-struct decl": {Config{Decls: []Decl{DeclOf[color]("C", "")}}, "is not a struct"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Generate(tc.cfg)
			require.Error(t, err)
			assert.Contains(t, err.Error(), tc.want)
		})
	}
}
