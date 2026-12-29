package main

import (
	"bytes"
	"log"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// lockedBuffer lets the test read the log while main writes it.
type lockedBuffer struct {
	mu     sync.Mutex
	buf    bytes.Buffer
	notify chan struct{}
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	n, err := b.buf.Write(p)
	if b.notify != nil && strings.Contains(b.buf.String(), "disabled until") {
		select {
		case b.notify <- struct{}{}:
		default:
		}
	}
	return n, err
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestProcessMainWaitsUntilTheProcessIsSignaled(t *testing.T) {
	for _, key := range []string{"GROCY_URL", "GROCY_API_KEY", "PANTRY_SYNC_TOKEN", "GROCY_SYNC_INTERVAL", "PANTRY_URL", "GROCY_SYNC_MAP"} {
		t.Setenv(key, "")
	}
	logs := lockedBuffer{notify: make(chan struct{}, 1)}
	prevLog := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() {
		log.SetOutput(prevLog)
		signal.Reset(os.Interrupt, syscall.SIGTERM)
	})

	done := make(chan struct{})
	go func() {
		main()
		close(done)
	}()
	select {
	case <-logs.notify:
	case <-time.After(2 * time.Second):
		t.Fatalf("main did not wait: %s", logs.String())
	}
	if err := syscall.Kill(os.Getpid(), syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("main did not return after SIGTERM")
	}
}
