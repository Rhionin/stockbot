package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

// hostedHandler is a server with accounts and one signed-up household
// admin, run in the given hosting mode.
func hostedHandler(t *testing.T, h Hosting) http.Handler {
	t.Helper()
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "pantry.db"))
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site, err := app.LoadRuntimeConfig(func(key string) string {
		if key == "APP_BASE_URL" {
			return "https://pantry.test"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site), WithHosting(h))
	accountsDo(handler, http.MethodGet, "/setup", "", nil, app.EntryPublic, "192.0.2.8:9")
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	if rec := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "Grace", "email": "grace@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "192.0.2.8:9"); rec.Code != http.StatusOK {
		t.Fatalf("setup %d %s", rec.Code, rec.Body.String())
	}
	return handler
}

func flyRequest(method, path, edgeIP string, body *strings.Reader) *http.Request {
	var req *http.Request
	if body != nil {
		req = httptest.NewRequest(method, path, body)
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	req.Host = "pantry.test"
	req.RemoteAddr = "172.16.0.2:5555"
	req.Header.Set("Origin", "https://pantry.test")
	req.Header.Set("Fly-Client-IP", edgeIP)
	return req
}

func serve(handler http.Handler, req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestFlyHealthIsPublicAndInventoryIsNot(t *testing.T) {
	handler := hostedHandler(t, Hosting{Fly: true})
	health := serve(handler, flyRequest(http.MethodGet, flyHealthPath, "198.51.100.7", nil))
	if health.Code != http.StatusOK {
		t.Fatalf("health = %d %s", health.Code, health.Body.String())
	}
	req := flyRequest(http.MethodGet, "/api/inventory", "198.51.100.7", nil)
	req.Header.Set(entryHeader, "lan")
	if rec := serve(handler, req); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous inventory = %d %s", rec.Code, rec.Body.String())
	}
}

// caddySecurityHeaders reads the header block Caddy applies to every public
// path, so a change to one file without the other fails here.
func caddySecurityHeaders(t *testing.T) map[string]string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "deploy", "Caddyfile.tunnel"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	start := strings.Index(text, "(security_headers) {")
	if start < 0 {
		t.Fatal("Caddyfile.tunnel has no security_headers block")
	}
	block := text[start:]
	block = block[:strings.Index(block, "\n}\n")]
	line := regexp.MustCompile(`(?m)^\s*([A-Za-z-]+) (?:"([^"]*)"|(\S+))\s*$`)
	out := map[string]string{}
	for _, m := range line.FindAllStringSubmatch(block, -1) {
		if m[1] == "header" {
			continue
		}
		v := m[2]
		if v == "" {
			v = m[3]
		}
		out[m[1]] = v
	}
	if len(out) < 6 {
		t.Fatalf("parsed %d Caddy headers: %v", len(out), out)
	}
	return out
}

func TestFlyHeadersMatchCaddy(t *testing.T) {
	handler := hostedHandler(t, Hosting{Fly: true})
	rec := serve(handler, flyRequest(http.MethodGet, "/health", "198.51.100.7", nil))
	for name, want := range caddySecurityHeaders(t) {
		if strings.HasPrefix(name, "-") {
			if got := rec.Header().Get(strings.TrimPrefix(name, "-")); got != "" {
				t.Errorf("%s = %q, Caddy removes it", strings.TrimPrefix(name, "-"), got)
			}
			continue
		}
		if got := rec.Header().Get(name); got != want {
			t.Errorf("%s = %q, Caddy sends %q", name, got, want)
		}
	}
}

func TestFlyRefusesBodyOverOneMegabyte(t *testing.T) {
	handler := hostedHandler(t, Hosting{Fly: true})
	big := strings.NewReader(`{"email":"grace@pantry.test","password":"` + strings.Repeat("x", 2<<20) + `"}`)
	rec := serve(handler, flyRequest(http.MethodPost, "/api/auth/login", "198.51.100.7", big))
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("2 MB body = %d %s", rec.Code, rec.Body.String())
	}
	small := strings.NewReader(`{"email":"grace@pantry.test","password":"wrong password"}`)
	if rec := serve(handler, flyRequest(http.MethodPost, "/api/auth/login", "198.51.100.7", small)); rec.Code != http.StatusUnauthorized {
		t.Fatalf("small body = %d %s", rec.Code, rec.Body.String())
	}
}

func flyLogin(handler http.Handler, edgeIP, cfIP string) *httptest.ResponseRecorder {
	body := strings.NewReader(`{"email":"grace@pantry.test","password":"wrong password"}`)
	req := flyRequest(http.MethodPost, "/api/auth/login", edgeIP, body)
	if cfIP != "" {
		req.Header.Set("CF-Connecting-IP", cfIP)
	}
	return serve(handler, req)
}

func TestFlyLockoutIgnoresSpoofedCloudflareHeader(t *testing.T) {
	handler := hostedHandler(t, Hosting{Fly: true})
	spoofs := []string{"203.0.113.1", "203.0.113.2", "203.0.113.3", "203.0.113.4", "203.0.113.5"}
	for i, spoof := range spoofs {
		if rec := flyLogin(handler, "198.51.100.9", spoof); rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d = %d %s", i, rec.Code, rec.Body.String())
		}
	}
	if rec := flyLogin(handler, "198.51.100.9", "203.0.113.99"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("sixth attempt from the same real address = %d, want locked out", rec.Code)
	}
}

func TestFlyTrustsCloudflareHeaderFromCloudflareEdge(t *testing.T) {
	handler := hostedHandler(t, Hosting{Fly: true})
	const edge = "104.16.0.5"
	for i := 0; i < 5; i++ {
		if rec := flyLogin(handler, edge, "203.0.113.50"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d = %d", i, rec.Code)
		}
	}
	if rec := flyLogin(handler, edge, "203.0.113.50"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("locked visitor = %d", rec.Code)
	}
	if rec := flyLogin(handler, edge, "203.0.113.51"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("another visitor behind the same edge = %d, want not locked", rec.Code)
	}
}

func TestCloudflareRanges(t *testing.T) {
	for ip, want := range map[string]bool{
		"104.16.0.1": true, "173.245.48.1": true, "172.67.1.1": true, "2606:4700::1": true,
		"198.51.100.9": false, "104.15.255.255": false, "172.16.0.2": false, "2001:db8::1": false, "": false, "nope": false,
	} {
		if got := isCloudflareIP(ip); got != want {
			t.Errorf("isCloudflareIP(%q) = %v, want %v", ip, got, want)
		}
	}
}

func TestHostingFromEnv(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	if h := HostingFromEnv(env(nil)); h.Fly || h.ReadOnly {
		t.Fatalf("empty env = %+v", h)
	}
	if h := HostingFromEnv(env(map[string]string{"FLY_APP_NAME": "stockbot"})); !h.Fly {
		t.Fatal("FLY_APP_NAME should select Fly mode")
	}
	if h := HostingFromEnv(env(map[string]string{"PANTRY_HOST": "fly", "PANTRY_READ_ONLY": "1"})); !h.Fly || !h.ReadOnly {
		t.Fatalf("PANTRY_HOST/READ_ONLY = %+v", h)
	}
	if h := HostingFromEnv(env(map[string]string{"PANTRY_READ_ONLY": "0"})); h.ReadOnly {
		t.Fatal("PANTRY_READ_ONLY=0 should be off")
	}
}

func TestReadOnlyRefusesWritesAndKeepsReads(t *testing.T) {
	db := openMigratedDB(t, filepath.Join(t.TempDir(), "pantry.db"))
	handler, _ := setupOnDB(t, db, nil, WithHosting(Hosting{ReadOnly: true}))
	post := func(path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		return serve(handler, req)
	}
	rec := post("/api/products", `{"name":"Oat milk","category":"dairy"}`)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "Stockbot is moving to a new home. Changes are paused for a few minutes.") || !strings.Contains(rec.Body.String(), `"code":"read_only"`) {
		t.Fatalf("write = %d %s", rec.Code, rec.Body.String())
	}
	list := serve(handler, httptest.NewRequest(http.MethodGet, "/api/products", nil))
	if list.Code != http.StatusOK || strings.Contains(list.Body.String(), "Oat milk") {
		t.Fatalf("read after refused write = %d %s", list.Code, list.Body.String())
	}
	if rec := post("/api/deploy-hook", `{}`); strings.Contains(rec.Body.String(), "read_only") {
		t.Fatalf("deploy hook was paused: %s", rec.Body.String())
	}
}

// flyHealthPath is the route fly.toml checks. TestFlyHealthIsPublicAndInventoryIsNot
// proves it answers without credentials.
const flyHealthPath = "/health"

func TestFlyTomlKeepsThePlansContract(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "fly.toml"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	want := map[string]string{
		`primary_region`:       `"sjc"`,
		`memory`:               `"256mb"`,
		`destination`:          `"/data"`,
		`auto_stop_machines`:   `"off"`,
		`min_machines_running`: `1`,
		`internal_port`:        `8080`,
		`force_https`:          `true`,
		`path`:                 `"` + flyHealthPath + `"`,
	}
	for key, value := range want {
		re := regexp.MustCompile(`(?m)^\s*` + key + `\s*=\s*` + regexp.QuoteMeta(value) + `\s*(#.*)?$`)
		if !re.MatchString(text) {
			t.Errorf("fly.toml must set %s = %s", key, value)
		}
	}
}
