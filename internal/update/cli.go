package update

import (
	"flag"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/buildinfo"
)

// Exit codes for stockbot-pantry-update. Any non-zero code makes the shell
// wrapper use its bash fallback.
const (
	ExitOK    = 0
	ExitError = 1
	ExitUsage = 2
	// ExitNo is a clean "no" from a yes/no command such as rejected-check.
	ExitNo = 3
)

const usage = "usage: stockbot-pantry-update deploy-status|rejected-check|rejected-add|skip-prune|skip-note|compose-images|version"

// CLI runs stockbot-pantry-update. args are the arguments after the program
// name. stdin is read only by compose-images.
func CLI(args []string, stdin io.Reader, stdout, stderr io.Writer, now func() time.Time) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return ExitUsage
	}
	switch args[0] {
	case "deploy-status":
		return cmdDeployStatus(args[1:], stderr, now)
	case "rejected-check":
		return cmdRejectedCheck(args[1:], stderr)
	case "rejected-add":
		return cmdRejectedAdd(args[1:], stderr)
	case "skip-prune":
		return cmdSkipPrune(args[1:], stderr)
	case "skip-note":
		return cmdSkipNote(args[1:], stderr)
	case "compose-images":
		return cmdComposeImages(args[1:], stdin, stdout, stderr)
	case "version", "-version", "--version":
		fmt.Fprintf(stdout, "stockbot-pantry-update %s %s\n", buildinfo.VisibleVersion(), buildinfo.Commit)
		return ExitOK
	case "-h", "--help", "help":
		fmt.Fprintln(stdout, usage)
		return ExitOK
	default:
		fmt.Fprintf(stderr, "unknown command %q\n%s\n", args[0], usage)
		return ExitUsage
	}
}

func cmdDeployStatus(args []string, stderr io.Writer, now func() time.Time) int {
	fs := flag.NewFlagSet("deploy-status", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	dir := fs.String("dir", "", "pantry directory")
	result := fs.String("result", "", "deploy result, such as success or blocked")
	reason := fs.String("reason", "", "short reason code")
	revision := fs.String("revision", "", "image revision, if known")
	if err := fs.Parse(args); err != nil {
		fmt.Fprintf(stderr, "deploy-status: %v\n", err)
		return ExitUsage
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(stderr, "deploy-status: unexpected argument %q\n", fs.Arg(0))
		return ExitUsage
	}
	if *dir == "" || *result == "" || *reason == "" {
		fmt.Fprintln(stderr, "deploy-status needs -dir, -result and -reason")
		return ExitUsage
	}
	err := WriteDeployStatus(*dir, DeployStatus{
		Result:        *result,
		Reason:        *reason,
		ImageRevision: *revision,
		At:            now(),
	})
	if err != nil {
		fmt.Fprintf(stderr, "pantry update: %v\n", err)
		return ExitError
	}
	return ExitOK
}

// digestFlags parses -dir, -service and -digest. required lists the flags
// that must be non-empty.
func digestFlags(name string, args []string, stderr io.Writer, required ...string) (dir, service, digest string, ok bool) {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	d := fs.String("dir", "", "pantry directory")
	s := fs.String("service", "", "compose service")
	g := fs.String("digest", "", "image digest")
	if err := fs.Parse(args); err != nil {
		fmt.Fprintf(stderr, "%s: %v\n", name, err)
		return "", "", "", false
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(stderr, "%s: unexpected argument %q\n", name, fs.Arg(0))
		return "", "", "", false
	}
	values := map[string]string{"dir": *d, "service": *s, "digest": *g}
	for _, f := range required {
		if values[f] == "" {
			fmt.Fprintf(stderr, "%s needs -%s\n", name, strings.Join(required, ", -"))
			return "", "", "", false
		}
	}
	return *d, *s, *g, true
}

func cmdRejectedCheck(args []string, stderr io.Writer) int {
	dir, service, digest, ok := digestFlags("rejected-check", args, stderr, "dir")
	if !ok {
		return ExitUsage
	}
	rejected, err := DigestRejected(dir, service, digest)
	if err != nil {
		fmt.Fprintf(stderr, "pantry update: %v\n", err)
		return ExitError
	}
	if !rejected {
		return ExitNo
	}
	return ExitOK
}

func cmdRejectedAdd(args []string, stderr io.Writer) int {
	dir, service, digest, ok := digestFlags("rejected-add", args, stderr, "dir", "service", "digest")
	if !ok {
		return ExitUsage
	}
	added, err := RememberRejectedDigest(dir, service, digest)
	if err != nil {
		fmt.Fprintf(stderr, "pantry update: %v\n", err)
		return ExitError
	}
	if added {
		fmt.Fprintf(stderr, "pantry update: recorded rejected %s digest %s\n", service, digest)
	}
	return ExitOK
}

func cmdSkipPrune(args []string, stderr io.Writer) int {
	dir, _, _, ok := digestFlags("skip-prune", args, stderr, "dir")
	if !ok {
		return ExitUsage
	}
	if err := PruneSkipWarnings(dir); err != nil {
		fmt.Fprintf(stderr, "pantry update: %v\n", err)
		return ExitError
	}
	return ExitOK
}

func cmdSkipNote(args []string, stderr io.Writer) int {
	dir, service, digest, ok := digestFlags("skip-note", args, stderr, "dir", "service", "digest")
	if !ok {
		return ExitUsage
	}
	if err := NoteSkippedDigest(dir, service, digest, stderr); err != nil {
		fmt.Fprintf(stderr, "pantry update: %v\n", err)
		return ExitError
	}
	return ExitOK
}

func cmdComposeImages(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 0 {
		fmt.Fprintf(stderr, "compose-images: unexpected argument %q\n", args[0])
		return ExitUsage
	}
	images, err := ComposeServiceImages(stdin)
	if err != nil {
		fmt.Fprintf(stderr, "pantry update: could not read the compose config: %v\n", err)
		return ExitError
	}
	var b strings.Builder
	for _, si := range images {
		fmt.Fprintf(&b, "%s\t%s\n", si.Service, si.Image)
	}
	if _, err := io.WriteString(stdout, b.String()); err != nil {
		return ExitError
	}
	return ExitOK
}
