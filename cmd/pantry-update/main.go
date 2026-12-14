// Command stockbot-pantry-update runs the parts of the pantry updater that
// have moved from deploy/systemd/pantry-update.sh to Go. It ships in the host
// bundle and runs on the Pi host, not in a container.
package main

import (
	"os"
	"time"

	"github.com/Rhionin/stockbot/internal/update"
)

func main() {
	os.Exit(update.CLI(os.Args[1:], os.Stdin, os.Stdout, os.Stderr, time.Now))
}
