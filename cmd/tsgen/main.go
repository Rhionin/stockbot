// Command tsgen writes shared/generated/api.ts from the Go API types. Run it
// from the repository root after changing a type listed in tsgen.Contract.
package main

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/Rhionin/stockbot/internal/tsgen"
)

func main() {
	src, err := tsgen.Generate(tsgen.Contract())
	if err != nil {
		fmt.Fprintln(os.Stderr, "Couldn't generate the TypeScript contract:", err)
		os.Exit(1)
	}
	if err := os.MkdirAll(filepath.Dir(tsgen.ContractPath), 0o755); err != nil {
		fmt.Fprintln(os.Stderr, "Couldn't create the output folder:", err)
		os.Exit(1)
	}
	if err := os.WriteFile(tsgen.ContractPath, []byte(src), 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "Couldn't write the TypeScript contract:", err)
		os.Exit(1)
	}
}
