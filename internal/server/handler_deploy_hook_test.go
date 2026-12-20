package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-json-experiment/json"
)

func TestDeployHookRouteWritesTrigger(t *testing.T) {
	dir := t.TempDir()
	trigger := filepath.Join(dir, "request")
	const secret = "test-secret"
	handler, _ := setupTestWithContributor(t, nil, WithDeployHook(secret, trigger))

	body := `{"sha":"abc1234","ref":"master"}`
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(ts))
	mac.Write([]byte{'.'})
	mac.Write([]byte(body))
	req := httptest.NewRequest(http.MethodPost, "/api/deploy-hook", strings.NewReader(body))
	req.Header.Set("X-Pantry-Deploy-Timestamp", ts)
	req.Header.Set("X-Pantry-Deploy-Signature", hex.EncodeToString(mac.Sum(nil)))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}
	got, err := os.ReadFile(trigger)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(got), "sha=abc1234") || !strings.Contains(string(got), "ref=master") {
		t.Fatalf("trigger = %q", got)
	}

	again := httptest.NewRequest(http.MethodPost, "/api/deploy-hook", strings.NewReader(body))
	again.Header = req.Header
	replay := httptest.NewRecorder()
	handler.ServeHTTP(replay, again)
	if replay.Code != http.StatusUnauthorized {
		t.Fatalf("replay status = %d, body %s", replay.Code, replay.Body.String())
	}
}

func TestDeployHookRejectsWhenUnset(t *testing.T) {
	handler, _ := setupTestWithDB(t)
	req := httptest.NewRequest(http.MethodPost, "/api/deploy-hook", strings.NewReader(`{}`))
	req.Header.Set("X-Pantry-Deploy-Timestamp", strconv.FormatInt(time.Now().Unix(), 10))
	req.Header.Set("X-Pantry-Deploy-Signature", strings.Repeat("ab", 32))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}
}

type failingBody struct{}

func (failingBody) Read([]byte) (int, error) { return 0, errors.New("connection reset") }

func signDeployBody(secret, ts, body string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(ts))
	mac.Write([]byte{'.'})
	mac.Write([]byte(body))
	return hex.EncodeToString(mac.Sum(nil))
}

// The deploy hook answers a CI caller, not the web app, so its refusals carry
// only a sentence and never the app's error code.
func TestDeployHookRefusalsHaveASentenceAndNoCode(t *testing.T) {
	const secret = "test-secret"
	const body = `{"sha":"abc1234","ref":"master"}`
	now := strconv.FormatInt(time.Now().Unix(), 10)

	cases := []struct {
		name     string
		secret   string
		trigger  func(t *testing.T) string
		method   string
		reader   io.Reader
		sig      string
		status   int
		sentence string
	}{
		{name: "not configured", secret: "", method: http.MethodPost, status: http.StatusServiceUnavailable, sentence: "deploy hook is not configured"},
		{name: "too large", secret: secret, method: http.MethodPost, reader: strings.NewReader(strings.Repeat("x", 5000)), status: http.StatusRequestEntityTooLarge, sentence: "request is too large"},
		{name: "unreadable body", secret: secret, method: http.MethodPost, reader: failingBody{}, status: http.StatusBadRequest, sentence: "could not read the request"},
		{name: "bad signature", secret: secret, method: http.MethodPost, sig: strings.Repeat("ab", 32), status: http.StatusUnauthorized, sentence: "invalid signature"},
		{
			name: "trigger not writable", secret: secret, method: http.MethodPost, sig: signDeployBody(secret, now, body),
			trigger: func(t *testing.T) string { return filepath.Join(t.TempDir(), "missing", "request") },
			status:  http.StatusInternalServerError, sentence: "could not start the update",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			trigger := filepath.Join(t.TempDir(), "request")
			if tc.trigger != nil {
				trigger = tc.trigger(t)
			}
			handler, _ := setupTestWithContributor(t, nil, WithDeployHook(tc.secret, trigger))
			reader := tc.reader
			if reader == nil {
				reader = strings.NewReader(body)
			}
			req := httptest.NewRequest(tc.method, "/api/deploy-hook", reader)
			req.Header.Set("X-Pantry-Deploy-Timestamp", now)
			req.Header.Set("X-Pantry-Deploy-Signature", tc.sig)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d, body %s", rec.Code, tc.status, rec.Body.String())
			}
			var got map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("body is not JSON: %v", err)
			}
			if got["error"] != tc.sentence {
				t.Fatalf("error = %v, want %q", got["error"], tc.sentence)
			}
			if _, has := got["code"]; has {
				t.Fatalf("deploy hook refusal carries a code: %s", rec.Body.String())
			}
			if _, err := os.Stat(trigger); err == nil {
				t.Fatal("a refused request wrote the trigger file")
			}
		})
	}
}

// The web shell is plain text, not the JSON error envelope.
func TestWebShellRefusesNonGetInPlainText(t *testing.T) {
	handler, _ := setupTestWithDB(t)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/some-page", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Fatalf("content type = %q, want plain text", ct)
	}
	if strings.Contains(rec.Body.String(), `"code"`) {
		t.Fatalf("web shell body has a code: %s", rec.Body.String())
	}
}
