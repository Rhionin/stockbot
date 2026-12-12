// Package update holds the pantry updater logic that has moved out of
// deploy/systemd/pantry-update.sh. The shell script stays the systemd entry
// point and calls the stockbot-pantry-update binary from the host bundle,
// falling back to its own bash copy when the binary is missing or fails.
package update

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// DeployStatusFile is the file under the pantry directory that records the
// outcome of the last deploy for operators.
const DeployStatusFile = "last-deploy-status"

// DeployStatus is one record of last-deploy-status.
type DeployStatus struct {
	Result        string
	Reason        string
	ImageRevision string
	At            time.Time
}

// Encode renders the status as the key=value lines operators and the bash
// tests read. writer=go tells an operator which path wrote the file while the
// bash fallback still exists.
func (s DeployStatus) Encode() string {
	var b strings.Builder
	fmt.Fprintf(&b, "result=%s\n", s.Result)
	fmt.Fprintf(&b, "reason=%s\n", s.Reason)
	fmt.Fprintf(&b, "timestamp=%s\n", s.At.UTC().Format("2006-01-02T15:04:05Z"))
	fmt.Fprintf(&b, "image_revision=%s\n", s.ImageRevision)
	b.WriteString("writer=go\n")
	return b.String()
}

// WriteDeployStatus replaces dir/last-deploy-status atomically, so a reader
// never sees a half-written file.
func WriteDeployStatus(dir string, s DeployStatus) error {
	dest := filepath.Join(dir, DeployStatusFile)
	tmp, err := os.CreateTemp(dir, DeployStatusFile+".*")
	if err != nil {
		return fmt.Errorf("could not write %s: %w", dest, err)
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.WriteString(s.Encode()); err != nil {
		tmp.Close()
		return fmt.Errorf("could not write %s: %w", dest, err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("could not write %s: %w", dest, err)
	}
	if err := os.Rename(tmpName, dest); err != nil {
		return fmt.Errorf("could not write %s: %w", dest, err)
	}
	return nil
}
