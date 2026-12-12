package brand

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

func pngSize(t *testing.T, path string) (int, int) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	if len(data) < 24 || string(data[:8]) != "\x89PNG\r\n\x1a\n" {
		t.Fatalf("%s is not a PNG", path)
	}
	return int(binary.BigEndian.Uint32(data[16:20])), int(binary.BigEndian.Uint32(data[20:24]))
}

// The installed app and the browser tab are the user-visible promise: the
// Android build must ship Stockbot's own launcher icon (with an adaptive and a
// themed variant) and the web app must serve icons at the sizes browsers ask for.
func TestLauncherAndWebIconsExistAtTheirSizes(t *testing.T) {
	shell := filepath.Join("..", "..", "android-shell")
	config, err := os.ReadFile(filepath.Join(shell, "app.config.js"))
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"icon", "foregroundImage", "monochromeImage"} {
		m := regexp.MustCompile(`\b` + key + `:\s*'(\./assets/[^']+\.png)'`).FindSubmatch(config)
		if m == nil {
			t.Fatalf("app.config.js does not set %s, so the APK falls back to Expo's default icon", key)
		}
		w, h := pngSize(t, filepath.Join(shell, string(m[1])))
		if w != 1024 || h != 1024 {
			t.Errorf("%s image is %dx%d, want 1024x1024", key, w, h)
		}
	}
	if !regexp.MustCompile(`backgroundColor:\s*'#0D9488'`).Match(config) {
		t.Error("adaptive icon background is not the brand teal")
	}

	public := filepath.Join("..", "..", "frontend", "public")
	for name, size := range map[string]int{
		"favicon-16.png": 16, "favicon-32.png": 32, "apple-touch-icon.png": 180,
		"icon-192.png": 192, "icon-512.png": 512,
	} {
		if w, h := pngSize(t, filepath.Join(public, name)); w != size || h != size {
			t.Errorf("%s is %dx%d, want %dx%d", name, w, h, size, size)
		}
	}
	if w, h := pngSize(t, "logo.png"); w != 512 || h != 512 {
		t.Errorf("logo.png is %dx%d, want 512x512", w, h)
	}
}
