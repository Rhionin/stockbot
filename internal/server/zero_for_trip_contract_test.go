package server

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestSpec12_18_ZeroForTripTypesScriptParity(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("caller")
	}
	root := filepath.Join(filepath.Dir(file), "..", "..")
	ts := filepath.Join(root, "shared", "types.ts")
	body, err := os.ReadFile(ts)
	if err != nil {
		t.Fatal(err)
	}
	src := string(body)
	for _, frag := range []string{
		"OffListZeroForTrip",
		"actorUserId",
		"actorDisplayName",
		"setAt",
		"zeroForTrip",
	} {
		if !strings.Contains(src, frag) {
			t.Fatalf("shared/types.ts missing %q", frag)
		}
	}
}
