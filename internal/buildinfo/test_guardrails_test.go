package buildinfo

import (
	"os/exec"
	"path/filepath"
	"testing"
)

// The Go job is the one CI run that always follows a change to Go files, so
// the sleep and test-seam baselines are enforced here.
func TestGoTestGuardrailsHoldAgainstBaseline(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 is not installed")
	}
	scripts, err := filepath.Abs(filepath.Join("..", "..", "scripts"))
	if err != nil {
		t.Fatal(err)
	}
	for _, script := range []string{"check_go_test_sleeps.py", "check_go_test_sleeps_test.py"} {
		cmd := exec.Command(python, filepath.Join(scripts, script))
		cmd.Dir = scripts
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Errorf("%s failed:\n%s", script, out)
		}
	}
}
