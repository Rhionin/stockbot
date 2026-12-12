package update

import (
	"flag"
	"fmt"
	"io"
	"time"

	"github.com/Rhionin/stockbot/internal/buildinfo"
)

// Exit codes for stockbot-pantry-update. Any non-zero code makes the shell
// wrapper use its bash fallback.
const (
	ExitOK    = 0
	ExitError = 1
	ExitUsage = 2
)

const usage = "usage: stockbot-pantry-update deploy-status|version"

// CLI runs stockbot-pantry-update. args are the arguments after the program
// name.
func CLI(args []string, stdout, stderr io.Writer, now func() time.Time) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return ExitUsage
	}
	switch args[0] {
	case "deploy-status":
		return cmdDeployStatus(args[1:], stderr, now)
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
