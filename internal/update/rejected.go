package update

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// RejectedDigestFile lists the image digests a rollback rejected, one
// "service<TAB>digest" per line. Operators delete a line to retry a digest.
const RejectedDigestFile = ".update-rejected-digest"

// SkipWarnedFile lists the rejected digests already warned about, so later
// runs log a quiet one-line skip instead of a journald warning.
const SkipWarnedFile = ".update-skip-warned"

const rejectedDigestHeader = "# Image digests rolled back by pantry-update.sh, one service per line. Not a setup last-known-good sha.\n"

// readLines returns the file's lines without their newlines. A missing file
// has no lines.
func readLines(path string) ([]string, error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("could not read %s: %w", path, err)
	}
	if len(raw) == 0 {
		return nil, nil
	}
	return strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n"), nil
}

// rejectedIn reports whether lines record service and digest. A legacy line
// with only the digest still matches, for any service.
func rejectedIn(lines []string, service, digest string) bool {
	if digest == "" {
		return false
	}
	for _, line := range lines {
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		gotService, gotDigest, ok := strings.Cut(line, "\t")
		if !ok {
			if line == digest {
				return true
			}
			continue
		}
		if gotService == service && gotDigest == digest {
			return true
		}
	}
	return false
}

// DigestRejected reports whether dir's rejected-digest file records service
// and digest.
func DigestRejected(dir, service, digest string) (bool, error) {
	lines, err := readLines(filepath.Join(dir, RejectedDigestFile))
	if err != nil {
		return false, err
	}
	return rejectedIn(lines, service, digest), nil
}

// appendLine adds line to path, starting a new line first when the file does
// not end in one, so a hand-edited file never joins two records.
func appendLine(path, header, line string) error {
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return err
	}
	var b strings.Builder
	if info.Size() == 0 {
		b.WriteString(header)
	} else {
		last := make([]byte, 1)
		if _, err := f.ReadAt(last, info.Size()-1); err != nil && !errors.Is(err, io.EOF) {
			f.Close()
			return err
		}
		if last[0] != '\n' {
			b.WriteByte('\n')
		}
	}
	b.WriteString(line)
	b.WriteByte('\n')
	if _, err := f.WriteString(b.String()); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// RememberRejectedDigest records service and digest unless already recorded.
// It reports whether it added a line.
func RememberRejectedDigest(dir, service, digest string) (bool, error) {
	if service == "" || digest == "" {
		return false, nil
	}
	path := filepath.Join(dir, RejectedDigestFile)
	lines, err := readLines(path)
	if err != nil {
		return false, err
	}
	if rejectedIn(lines, service, digest) {
		return false, nil
	}
	if err := appendLine(path, rejectedDigestHeader, service+"\t"+digest); err != nil {
		return false, fmt.Errorf("could not record rejected %s digest %s in %s: %w", service, digest, path, err)
	}
	return true, nil
}

// PruneSkipWarnings drops warning marks whose digest is no longer rejected,
// so deleting a line in the rejected-digest file warns again the next time
// that digest is skipped.
func PruneSkipWarnings(dir string) error {
	markPath := filepath.Join(dir, SkipWarnedFile)
	if _, err := os.Stat(markPath); errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	marks, err := readLines(markPath)
	if err != nil {
		return err
	}
	rejected, err := readLines(filepath.Join(dir, RejectedDigestFile))
	if err != nil {
		return err
	}
	var b strings.Builder
	for _, line := range marks {
		service, digest, _ := strings.Cut(strings.Trim(line, "\t"), "\t")
		digest = strings.Trim(digest, "\t")
		if service == "" || digest == "" {
			continue
		}
		if rejectedIn(rejected, service, digest) {
			fmt.Fprintf(&b, "%s\t%s\n", service, digest)
		}
	}
	return replaceFile(markPath, b.String())
}

// replaceFile swaps path's contents atomically.
func replaceFile(path, body string) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*")
	if err != nil {
		return fmt.Errorf("could not write %s: %w", path, err)
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.WriteString(body); err != nil {
		tmp.Close()
		return fmt.Errorf("could not write %s: %w", path, err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("could not write %s: %w", path, err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		return fmt.Errorf("could not write %s: %w", path, err)
	}
	return nil
}

// NoteSkippedDigest logs that a rejected digest was skipped. The first skip
// of a digest is a journald warning (<4>) and is remembered; later skips log
// one quiet line. Failing to remember the warning is logged, not returned,
// because the skip itself already happened.
func NoteSkippedDigest(dir, service, digest string, log io.Writer) error {
	markPath := filepath.Join(dir, SkipWarnedFile)
	marks, err := readLines(markPath)
	if err != nil {
		return err
	}
	want := service + "\t" + digest
	for _, line := range marks {
		if line == want {
			fmt.Fprintf(log, "pantry update: skipping rejected %s\n", digest)
			return nil
		}
	}
	fmt.Fprintf(log, "<4>pantry update: warning: skipping rejected %s; delete that line in %s to retry it\n", digest, RejectedDigestFile)
	if err := appendLine(markPath, "", want); err != nil {
		fmt.Fprintf(log, "pantry update: could not record that %s was already warned\n", digest)
	}
	return nil
}
