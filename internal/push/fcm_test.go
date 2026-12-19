package push

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const (
	tokenA = "fcm-token-AAAAAAAAAAAAAAAA:APA91bExampleAAAAAAAAAAAAAAAA"
	tokenB = "fcm-token-BBBBBBBBBBBBBBBB:APA91bExampleBBBBBBBBBBBBBBBB"
)

func serviceAccountB64(t *testing.T, mutate func(map[string]string)) string {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	account := map[string]string{
		"type":         "service_account",
		"project_id":   "stockbot-fcm",
		"client_email": "stockbot-push@stockbot-fcm.iam.gserviceaccount.com",
		"private_key":  string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})),
		"token_uri":    "https://oauth2.googleapis.com/token",
	}
	if mutate != nil {
		mutate(account)
	}
	raw, err := json.Marshal(account)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(raw)
}

func TestNewFCMReadsAServiceAccount(t *testing.T) {
	fcm, err := NewFCM(serviceAccountB64(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	if fcm.ProjectID != "stockbot-fcm" {
		t.Fatalf("project = %q", fcm.ProjectID)
	}
	cfg := ConfigFromEnv(func(k string) string {
		if k == "FCM_SERVICE_ACCOUNT_B64" {
			return serviceAccountB64(t, nil)
		}
		return ""
	})
	if cfg.FCM == nil || !cfg.CanSend() {
		t.Fatal("a valid service account should turn Android sending on")
	}
}

func TestNewFCMRefusesAnUnusableKey(t *testing.T) {
	missing := func(field string) func(map[string]string) {
		return func(a map[string]string) { delete(a, field) }
	}
	cases := map[string]string{
		"empty":           "",
		"not base64":      "%%%",
		"not json":        base64.StdEncoding.EncodeToString([]byte("hello")),
		"no project":      serviceAccountB64(t, missing("project_id")),
		"no email":        serviceAccountB64(t, missing("client_email")),
		"no private key":  serviceAccountB64(t, missing("private_key")),
		"wrong type":      serviceAccountB64(t, func(a map[string]string) { a["type"] = "authorized_user" }),
		"garbage private": serviceAccountB64(t, func(a map[string]string) { a["private_key"] = "not a pem" }),
	}
	for name, value := range cases {
		t.Run(name, func(t *testing.T) {
			fcm, err := NewFCM(value)
			if err == nil || fcm != nil {
				t.Fatalf("NewFCM(%s) = %v, %v; want an error", name, fcm, err)
			}
			if strings.Contains(err.Error(), "PRIVATE KEY") {
				t.Fatal("the error repeated key material")
			}
		})
	}
	cfg := ConfigFromEnv(func(k string) string {
		if k == "FCM_SERVICE_ACCOUNT_B64" {
			return "%%%"
		}
		return ""
	})
	if cfg.FCM != nil || cfg.CanSend() {
		t.Fatal("an unusable key must leave Android sending off")
	}
}

func TestFCMTokenProblems(t *testing.T) {
	ok := Subscription{Kind: KindFCM, Endpoint: tokenA, DeviceID: "phone-a"}
	if problem := ok.Problem(); problem != "" {
		t.Fatalf("a real-looking token was refused: %s", problem)
	}
	bad := map[string]Subscription{
		"too short":         {Kind: KindFCM, Endpoint: "short"},
		"has a space":       {Kind: KindFCM, Endpoint: "fcm-token AAAAAAAAAAAAAAAA:APA91bExample"},
		"has a slash":       {Kind: KindFCM, Endpoint: "fcm-token-AAAAAAAAAAAAAAAA/APA91bExample"},
		"a web push URL":    {Kind: KindFCM, Endpoint: "https://push.example/device-device-device"},
		"carries web keys":  {Kind: KindFCM, Endpoint: tokenA, P256dh: "p256", Auth: "auth"},
		"unknown kind":      {Kind: "apns", Endpoint: tokenA},
		"device id invalid": {Kind: KindFCM, Endpoint: tokenA, DeviceID: "has space"},
	}
	for name, sub := range bad {
		if sub.Problem() == "" {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestSubscriptionStoresKind(t *testing.T) {
	subs := newTestSubscriptions(t)
	scope := testScope(t, subs)
	ctx := context.Background()
	if err := subs.Save(ctx, scope, sampleSub("https://push.example/browser")); err != nil {
		t.Fatal(err)
	}
	if err := subs.Save(ctx, scope, Subscription{Kind: KindFCM, Endpoint: tokenA, DeviceID: "app-1"}); err != nil {
		t.Fatal(err)
	}
	got, err := subs.List(ctx, scope)
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]string{}
	for _, sub := range got {
		kinds[sub.Endpoint] = sub.Kind
	}
	if kinds["https://push.example/browser"] != KindWebPush || kinds[tokenA] != KindFCM {
		t.Fatalf("kinds = %#v", kinds)
	}
	// A new token from the same app replaces the old one, and leaves the browser.
	if err := subs.Save(ctx, scope, Subscription{Kind: KindFCM, Endpoint: tokenB, DeviceID: "app-1"}); err != nil {
		t.Fatal(err)
	}
	got, err = subs.List(ctx, scope)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("subscriptions = %#v, want the browser and the new token", got)
	}
	for _, sub := range got {
		if sub.Endpoint == tokenA {
			t.Fatal("the old app token should have been replaced")
		}
	}
}

// fakeFCM answers messages:send and records what it was sent.
type fakeFCM struct {
	mu       sync.Mutex
	requests []fcmRecord
	reply    func(token string) (int, string)
}

type fcmRecord struct {
	path  string
	auth  string
	token string
	body  map[string]any
}

func (f *fakeFCM) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	var body map[string]any
	_ = json.Unmarshal(raw, &body)
	msg, _ := body["message"].(map[string]any)
	token, _ := msg["token"].(string)
	f.mu.Lock()
	f.requests = append(f.requests, fcmRecord{path: r.URL.Path, auth: r.Header.Get("Authorization"), token: token, body: msg})
	f.mu.Unlock()
	status, reply := http.StatusOK, `{"name":"projects/stockbot-fcm/messages/1"}`
	if f.reply != nil {
		status, reply = f.reply(token)
	}
	w.WriteHeader(status)
	_, _ = io.WriteString(w, reply)
}

func (f *fakeFCM) tokens() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, r := range f.requests {
		out = append(out, r.token)
	}
	return out
}

func newFCMFixture(t *testing.T, reply func(string) (int, string)) (*fakeFCM, *FCM) {
	t.Helper()
	fake := &fakeFCM{reply: reply}
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)
	return fake, &FCM{
		ProjectID: "stockbot-fcm",
		BaseURL:   srv.URL,
		Token:     func(context.Context) (string, error) { return "test-access-token", nil },
	}
}

func scanNotice() Notice {
	return Notice{
		Title: "Scans are waiting",
		Body:  "ignored when names are set",
		Tag:   "scan-alert-stock_in",
		URL:   "/?scanAlert=stock_in",
		Count: 2,
		Names: []string{"Milk", "Eggs"},
	}
}

func saveApp(t *testing.T, subs *Subscriptions, token, device string) {
	t.Helper()
	scope := testScope(t, subs)
	if err := subs.Save(context.Background(), scope, Subscription{Kind: KindFCM, Endpoint: token, DeviceID: device}); err != nil {
		t.Fatal(err)
	}
}

func storedEndpoints(t *testing.T, subs *Subscriptions) map[string]bool {
	t.Helper()
	got, err := subs.List(context.Background(), testScope(t, subs))
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	for _, sub := range got {
		out[sub.Endpoint] = true
	}
	return out
}

func TestNotifySendsTheAlertToTheApp(t *testing.T) {
	fake, fcm := newFCMFixture(t, nil)
	subs := newTestSubscriptions(t)
	saveApp(t, subs, tokenA, "app-1")

	NewSender(subs, Config{FCM: fcm}).Notify(context.Background(), testScope(t, subs), scanNotice())

	if len(fake.requests) != 1 {
		t.Fatalf("requests = %d, want 1", len(fake.requests))
	}
	got := fake.requests[0]
	if got.path != "/v1/projects/stockbot-fcm/messages:send" {
		t.Fatalf("path = %s", got.path)
	}
	if got.auth != "Bearer test-access-token" {
		t.Fatalf("authorization = %q", got.auth)
	}
	if got.token != tokenA {
		t.Fatalf("token = %q", got.token)
	}
	note, _ := got.body["notification"].(map[string]any)
	if note["title"] != "Scans are waiting" || note["body"] != "2 scans are waiting: Milk, Eggs" {
		t.Fatalf("notification = %#v", note)
	}
	data, _ := got.body["data"].(map[string]any)
	if data["url"] != "/?scanAlert=stock_in" {
		t.Fatalf("data = %#v", data)
	}
	android, _ := got.body["android"].(map[string]any)
	androidNote, _ := android["notification"].(map[string]any)
	if android["priority"] != "HIGH" || android["ttl"] != "86400s" || android["collapse_key"] != "scan-alert-stock_in" {
		t.Fatalf("android = %#v", android)
	}
	if androidNote["channel_id"] != FCMChannelID || androidNote["tag"] != "scan-alert-stock_in" {
		t.Fatalf("android notification = %#v", androidNote)
	}
}

func TestNotifyDropsOnlyTheTokenFirebaseForgot(t *testing.T) {
	cases := []struct {
		name     string
		status   int
		body     string
		wantKept bool
	}{
		{"unregistered", 404, `{"error":{"code":404,"status":"NOT_FOUND","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"UNREGISTERED"}]}}`, false},
		{"not found", 404, `{"error":{"code":404,"status":"NOT_FOUND"}}`, false},
		{"invalid token", 400, `{"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.BadRequest","fieldViolations":[{"field":"message.token"}]}]}}`, false},
		{"bad message", 400, `{"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.BadRequest","fieldViolations":[{"field":"message.android.ttl"}]}]}}`, true},
		{"bad credentials", 401, `{"error":{"code":401,"status":"UNAUTHENTICATED"}}`, true},
		{"firebase down", 503, `{"error":{"code":503,"status":"UNAVAILABLE"}}`, true},
		{"rate limited", 429, `{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}`, true},
		{"not json", 502, `<html>bad gateway</html>`, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// tokenB always works, so a wrong delete would show as a missing row
			// and a wrong send to tokenB as an extra request.
			fake, fcm := newFCMFixture(t, func(token string) (int, string) {
				if token == tokenA {
					return tc.status, tc.body
				}
				return 200, `{}`
			})
			subs := newTestSubscriptions(t)
			saveApp(t, subs, tokenA, "app-1")
			saveApp(t, subs, tokenB, "app-2")

			NewSender(subs, Config{FCM: fcm}).Notify(context.Background(), testScope(t, subs), scanNotice())

			if len(fake.tokens()) != 2 {
				t.Fatalf("sent to %v, want both tokens", fake.tokens())
			}
			kept := storedEndpoints(t, subs)
			if !kept[tokenB] {
				t.Fatal("the healthy device was removed")
			}
			if kept[tokenA] != tc.wantKept {
				t.Fatalf("token kept = %v, want %v", kept[tokenA], tc.wantKept)
			}
		})
	}
}

func TestNotifyReachesBrowsersAndTheApp(t *testing.T) {
	fake, fcm := newFCMFixture(t, nil)
	subs := newTestSubscriptions(t)
	scope := testScope(t, subs)
	if err := subs.Save(context.Background(), scope, sampleSub("https://push.example/browser")); err != nil {
		t.Fatal(err)
	}
	saveApp(t, subs, tokenA, "app-1")
	var mu sync.Mutex
	var browsers []string
	cfg := Config{
		FCM: fcm,
		Post: func(_ context.Context, sub Subscription, _ []byte) (int, error) {
			mu.Lock()
			defer mu.Unlock()
			browsers = append(browsers, sub.Endpoint)
			return 201, nil
		},
	}

	NewSender(subs, cfg).Notify(context.Background(), scope, scanNotice())

	if len(browsers) != 1 || browsers[0] != "https://push.example/browser" {
		t.Fatalf("browser sends = %v; the app token must not go through Web Push", browsers)
	}
	if got := fake.tokens(); len(got) != 1 || got[0] != tokenA {
		t.Fatalf("app sends = %v", got)
	}
}

func TestNotifyOnlyFirebaseLeavesBrowsersAlone(t *testing.T) {
	fake, fcm := newFCMFixture(t, nil)
	subs := newTestSubscriptions(t)
	scope := testScope(t, subs)
	if err := subs.Save(context.Background(), scope, sampleSub("https://push.example/browser")); err != nil {
		t.Fatal(err)
	}
	saveApp(t, subs, tokenA, "app-1")
	captured := &captureTransport{}
	previous := pushClient
	pushClient = &http.Client{Transport: captured}
	t.Cleanup(func() { pushClient = previous })

	// No VAPID keys: only Firebase can send.
	sender := NewSender(subs, Config{FCM: fcm})
	if !sender.cfg.CanSend() {
		t.Fatal("Firebase alone should be enough to send")
	}
	sender.Notify(context.Background(), scope, scanNotice())

	if len(captured.body) != 0 {
		t.Fatal("a browser was contacted without VAPID keys")
	}
	if got := fake.tokens(); len(got) != 1 {
		t.Fatalf("app sends = %v", got)
	}
	if !storedEndpoints(t, subs)["https://push.example/browser"] {
		t.Fatal("the browser row should stay for when VAPID keys are set")
	}
}

func TestNotifySkipsAppTokensWithoutAFirebaseKey(t *testing.T) {
	subs := newTestSubscriptions(t)
	scope := testScope(t, subs)
	saveApp(t, subs, tokenA, "app-1")
	var sent []string
	cfg := Config{Post: func(_ context.Context, sub Subscription, _ []byte) (int, error) {
		sent = append(sent, sub.Endpoint)
		return 201, nil
	}}

	NewSender(subs, cfg).Notify(context.Background(), scope, scanNotice())

	if len(sent) != 0 {
		t.Fatalf("the app token reached Web Push: %v", sent)
	}
	if !storedEndpoints(t, subs)[tokenA] {
		t.Fatal("the app token should stay for when the Firebase key is set")
	}
}
