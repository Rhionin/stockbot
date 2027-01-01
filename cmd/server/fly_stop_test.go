package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

// replicaFlushHeadroom is the stop time fly.toml must leave after the
// server's drain: the Sentry flush and Litestream's last WAL upload to R2
// both run after it, before Fly sends SIGKILL.
const replicaFlushHeadroom = 20 * time.Second

func TestFlyStopLeavesTimeToFlushTheReplica(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "fly.toml"))
	if err != nil {
		t.Fatal(err)
	}
	// kill_signal and kill_timeout are app-level keys, so they must sit above
	// the first table header to take effect.
	top, _, _ := strings.Cut(string(raw), "\n[")

	if !regexp.MustCompile(`(?m)^kill_signal\s*=\s*"SIGTERM"\s*(#.*)?$`).MatchString(top) {
		t.Error(`fly.toml must set kill_signal = "SIGTERM" at the top level`)
	}
	m := regexp.MustCompile(`(?m)^kill_timeout\s*=\s*"([0-9]+s)"\s*(#.*)?$`).FindStringSubmatch(top)
	if m == nil {
		t.Fatal(`fly.toml must set kill_timeout = "<seconds>s" at the top level`)
	}
	timeout, err := time.ParseDuration(m[1])
	if err != nil {
		t.Fatal(err)
	}
	if timeout < shutdownTimeout+replicaFlushHeadroom {
		t.Fatalf("fly.toml kill_timeout %s leaves under %s after the server's %s drain",
			timeout, replicaFlushHeadroom, shutdownTimeout)
	}
}
