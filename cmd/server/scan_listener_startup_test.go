package main

import (
	"io"
	"net/http"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/scanlistener"
	"github.com/Rhionin/stockbot/internal/server"
)

// startWithUSBScanner starts the server with a USB scan listener that would
// start: distinct control barcodes and the default device source. The device
// path is missing, as it is on a machine with no scanner plugged in.
func startWithUSBScanner(t *testing.T, pantryHost string) (addr string, stop chan struct{}, done chan error) {
	t.Helper()
	quietSite(t)
	dir := t.TempDir()
	addr = freeAddr(t)
	t.Setenv("DB_PATH", filepath.Join(dir, "pantry.db"))
	t.Setenv("SETUP_DIR", dir)
	t.Setenv("LAN_LISTEN_ADDR", addr)
	t.Setenv("PUBLIC_LISTEN_ADDR", "off")
	t.Setenv("DISABLE_EXTERNAL_PRODUCT_LOOKUP", "true")
	t.Setenv("DISABLE_KROGER", "true")
	t.Setenv("STOCK_IN_CONTROL_BARCODE", "STOCK_IN")
	t.Setenv("STOCK_OUT_CONTROL_BARCODE", "STOCK_OUT")
	t.Setenv("SCANNER_DEVICE", filepath.Join(dir, "missing-scanner"))
	t.Setenv("PANTRY_HOST", pantryHost)
	t.Setenv("FLY_APP_NAME", "")

	stop = make(chan struct{})
	done = make(chan error, 1)
	go func() { done <- start(stop) }()
	waitHealth(t, addr, done)
	return addr, stop, done
}

func stopServer(t *testing.T, stop chan struct{}, done chan error) {
	t.Helper()
	close(stop)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(8 * time.Second):
		t.Fatal("server did not shut down")
	}
}

func healthBody(t *testing.T, addr string) string {
	t.Helper()
	res, err := http.Get("http://" + addr + "/health")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("health = %d %s", res.StatusCode, body)
	}
	return string(body)
}

func deviceListenerRunning() bool {
	buf := make([]byte, 1<<20)
	return strings.Contains(string(buf[:runtime.Stack(buf, true)]), "scanlistener.(*ScanListener).runDevice")
}

// waitDeviceListener polls until a device listener goroutine is running (want
// true) or none is (want false).
func waitDeviceListener(t *testing.T, want bool, why string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	poll := time.NewTicker(10 * time.Millisecond)
	defer poll.Stop()
	for deviceListenerRunning() != want {
		if time.Now().After(deadline) {
			t.Fatal(why)
		}
		<-poll.C
	}
}

func TestStartOnFlyLeavesTheUSBScanListenerOff(t *testing.T) {
	addr, stop, done := startWithUSBScanner(t, "fly")
	defer stopServer(t, stop, done)

	if body := healthBody(t, addr); strings.Contains(body, `"scanner"`) {
		t.Fatalf("a Fly server reported a USB scanner in /health: %s", body)
	}
	if deviceListenerRunning() {
		t.Fatal("a Fly server is polling for a USB scanner device")
	}
}

func TestStartOffFlyRunsTheUSBScanListenerUntilStopped(t *testing.T) {
	addr, stop, done := startWithUSBScanner(t, "")

	if body := healthBody(t, addr); !strings.Contains(body, `"scanner"`) {
		t.Fatalf("a server off Fly must report its USB scanner in /health: %s", body)
	}
	waitDeviceListener(t, true, "a server off Fly never started the USB scan listener")

	stopServer(t, stop, done)
	waitDeviceListener(t, false, "the USB scan listener kept polling after the server stopped")
}

func TestLocalScanListenerOnFlyStartsOnlyForStdin(t *testing.T) {
	t.Setenv("STOCK_IN_CONTROL_BARCODE", "IN")
	t.Setenv("STOCK_OUT_CONTROL_BARCODE", "OUT")
	fly := server.Hosting{Fly: true}

	for _, input := range []string{"", "device", "camera"} {
		t.Setenv("SCAN_INPUT", input)
		if listener, ok := loadLocalScanListener(fly); ok || listener != nil {
			t.Fatalf("SCAN_INPUT=%q on Fly gave a listener %+v", input, listener)
		}
		if _, ok := loadLocalScanListener(server.Hosting{}); !ok {
			t.Fatalf("SCAN_INPUT=%q off Fly must still give a listener", input)
		}
	}

	t.Setenv("SCAN_INPUT", "stdin")
	listener, ok := loadLocalScanListener(fly)
	if !ok || listener.Source != scanlistener.SourceStdin {
		t.Fatalf("SCAN_INPUT=stdin on Fly must give a stdin listener, got %+v ok %v", listener, ok)
	}
}
