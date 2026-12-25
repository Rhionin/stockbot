package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/events"
	"github.com/Rhionin/stockbot/internal/push"
	webpush "github.com/SherClockHolmes/webpush-go"
)

func testPushConfig(t *testing.T, post func(context.Context, push.Subscription, []byte) (int, error)) push.Config {
	t.Helper()
	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatalf("vapid keys: %v", err)
	}
	if !(push.Config{PublicKey: publicKey, PrivateKey: privateKey}).Configured() {
		t.Fatal("generated VAPID keys were rejected")
	}
	return push.Config{
		PublicKey:  publicKey,
		PrivateKey: privateKey,
		Subject:    "mailto:pantry@localhost",
		Post:       post,
	}
}

func TestPushSubscriptionAPI(t *testing.T) {
	cfg := testPushConfig(t, nil)
	runHandlerTests(t, []handlerTestCase{
		{
			name:    "public key is empty until VAPID is configured",
			options: nil,
			httpExchange: httpExchange{
				method:         "GET",
				path:           "/api/push/vapid-public-key",
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.publicKey", value: ""}},
			},
		},
		{
			name:    "subscribe explains that background alerts are not set up",
			options: nil,
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"endpoint":"https://push.example/device","keys":{"p256dh":"p256","auth":"auth"}}`,
				expectedStatus: http.StatusBadRequest,
				assertions:     []assertion{{path: "$.error", value: "Background scan alerts are not set up on this pantry yet."}},
			},
		},
		{
			name:    "subscribe stores a browser and unsubscribe removes it",
			options: []Option{WithPush(cfg)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"endpoint":"https://push.example/device","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`,
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.endpoint", value: "https://push.example/device"},
				},
				bodyExcludes: []string{cfg.PrivateKey},
			},
			afterRequest: exchanges(
				httpExchange{
					method:         "GET",
					path:           "/api/push/vapid-public-key",
					expectedStatus: http.StatusOK,
					assertions:     []assertion{{path: "$.publicKey", value: cfg.PublicKey}},
					bodyExcludes:   []string{cfg.PrivateKey},
				},
				httpExchange{
					method:         "POST",
					path:           "/api/push/subscriptions",
					body:           `{"endpoint":"https://push.example/device","keys":{"p256dh":"p256dh-key","auth":"auth-rotated"}}`,
					expectedStatus: http.StatusOK,
					assertions:     []assertion{{path: "$.endpoint", value: "https://push.example/device"}},
				},
				httpExchange{
					method:         "POST",
					path:           "/api/push/subscriptions",
					body:           `{"endpoint":"http://push.example/device","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`,
					expectedStatus: http.StatusBadRequest,
					assertions:     []assertion{{path: "$.error", value: "Enter a push subscription from this browser."}},
				},
				httpExchange{
					method:         "DELETE",
					path:           "/api/push/subscriptions",
					body:           `{"endpoint":"https://push.example/device"}`,
					expectedStatus: http.StatusNoContent,
				},
				httpExchange{
					method:         "DELETE",
					path:           "/api/push/subscriptions",
					body:           `{"endpoint":"https://push.example/device"}`,
					expectedStatus: http.StatusNoContent,
				},
			),
		},
	})
}

const (
	appToken  = "fcm-token-AAAAAAAAAAAAAAAA:APA91bExampleAAAAAAAAAAAAAAAA"
	appToken2 = "fcm-token-BBBBBBBBBBBBBBBB:APA91bExampleBBBBBBBBBBBBBBBB"
)

func testFCM() *push.FCM {
	return &push.FCM{
		ProjectID: "stockbot-fcm",
		BaseURL:   "http://127.0.0.1:1",
		Token:     func(context.Context) (string, error) { return "unused", nil },
	}
}

func assertStoredKinds(env testEnv, want map[string]string) {
	env.T.Helper()
	rows, err := env.DB.Query(`SELECT endpoint, kind FROM push_subscriptions`)
	if err != nil {
		env.T.Fatal(err)
	}
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var endpoint, kind string
		if err := rows.Scan(&endpoint, &kind); err != nil {
			env.T.Fatal(err)
		}
		got[endpoint] = kind
	}
	if err := rows.Err(); err != nil {
		env.T.Fatal(err)
	}
	if len(got) != len(want) {
		env.T.Fatalf("subscription kinds = %#v, want %#v", got, want)
	}
	for endpoint, kind := range want {
		if got[endpoint] != kind {
			env.T.Fatalf("subscription kinds = %#v, want %#v", got, want)
		}
	}
}

func TestPushAndroidAppSubscriptionAPI(t *testing.T) {
	both := testPushConfig(t, nil)
	both.FCM = testFCM()
	browserOnly := testPushConfig(t, nil)
	appOnly := push.Config{FCM: testFCM()}
	appBody := `{"kind":"fcm","token":"` + appToken + `","deviceId":"app-1"}`
	runHandlerTests(t, []handlerTestCase{
		{
			name:    "the key lookup says whether the app can be reached",
			options: []Option{WithPush(both)},
			httpExchange: httpExchange{
				method:         "GET",
				path:           "/api/push/vapid-public-key",
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.fcm", value: true}, {path: "$.publicKey", value: both.PublicKey}},
			},
		},
		{
			name:    "the key lookup says no when Firebase is not set up",
			options: []Option{WithPush(browserOnly)},
			httpExchange: httpExchange{
				method:         "GET",
				path:           "/api/push/vapid-public-key",
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.fcm", value: false}},
			},
		},
		{
			name:    "the app can report a token when only Firebase is set up",
			options: []Option{WithPush(appOnly)},
			httpExchange: httpExchange{
				method:         "GET",
				path:           "/api/push/vapid-public-key",
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.fcm", value: true}, {path: "$.publicKey", value: ""}},
			},
		},
		{
			name:    "an app token is stored with its kind",
			options: []Option{WithPush(both)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           appBody,
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.endpoint", value: appToken}},
			},
			afterRequest: func(env testEnv) {
				assertStoredKinds(env, map[string]string{appToken: "fcm"})
			},
		},
		{
			name:    "an app token is removed by token and the browser stays",
			options: []Option{WithPush(both)},
			setup: func(env testEnv) {
				execPushRows(env,
					`INSERT INTO push_subscriptions (endpoint, p256dh, auth, kind) VALUES ('https://push.example/browser', 'p', 'a', 'webpush')`,
					`INSERT INTO push_subscriptions (endpoint, p256dh, auth, kind) VALUES ('`+appToken+`', '', '', 'fcm')`,
				)
			},
			httpExchange: httpExchange{
				method:         "DELETE",
				path:           "/api/push/subscriptions",
				body:           `{"token":"` + appToken + `"}`,
				expectedStatus: http.StatusNoContent,
			},
			afterRequest: func(env testEnv) {
				assertStoredKinds(env, map[string]string{"https://push.example/browser": "webpush"})
			},
		},
		{
			name:    "a new token from the same app replaces the old one and leaves browsers",
			options: []Option{WithPush(both)},
			setup: func(env testEnv) {
				execPushRows(env,
					`INSERT INTO push_subscriptions (endpoint, p256dh, auth, device_id, kind) VALUES ('https://push.example/browser', 'p', 'a', 'browser-1', 'webpush')`,
					`INSERT INTO push_subscriptions (endpoint, p256dh, auth, device_id, kind) VALUES ('`+appToken+`', '', '', 'app-1', 'fcm')`,
				)
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"kind":"fcm","token":"` + appToken2 + `","deviceId":"app-1"}`,
				expectedStatus: http.StatusOK,
			},
			afterRequest: func(env testEnv) {
				assertStoredKinds(env, map[string]string{"https://push.example/browser": "webpush", appToken2: "fcm"})
			},
		},
		{
			name:    "an app token is refused, and not stored, when Firebase is not set up",
			options: []Option{WithPush(browserOnly)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           appBody,
				expectedStatus: http.StatusBadRequest,
				assertions:     []assertion{{path: "$.error", value: "Background scan alerts are not set up on this pantry yet."}},
			},
			afterRequest: func(env testEnv) { assertStoredKinds(env, nil) },
		},
		{
			name:    "a browser is refused when only Firebase is set up",
			options: []Option{WithPush(appOnly)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"endpoint":"https://push.example/device","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`,
				expectedStatus: http.StatusBadRequest,
				assertions:     []assertion{{path: "$.error", value: "Background scan alerts are not set up on this pantry yet."}},
			},
			afterRequest: func(env testEnv) { assertStoredKinds(env, nil) },
		},
		{
			name:    "a malformed app token is refused with a plain sentence",
			options: []Option{WithPush(both)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"kind":"fcm","token":"has spaces in it and is not a token"}`,
				expectedStatus: http.StatusBadRequest,
				assertions:     []assertion{{path: "$.error", value: "Enter a push token from this device."}},
			},
			afterRequest: func(env testEnv) { assertStoredKinds(env, nil) },
		},
		{
			name:    "an app subscription cannot carry browser keys",
			options: []Option{WithPush(both)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"kind":"fcm","token":"` + appToken + `","keys":{"p256dh":"p","auth":"a"}}`,
				expectedStatus: http.StatusBadRequest,
			},
			afterRequest: func(env testEnv) { assertStoredKinds(env, nil) },
		},
	})
}

func execPushRows(env testEnv, statements ...string) {
	env.T.Helper()
	for _, statement := range statements {
		if _, err := env.DB.Exec(statement); err != nil {
			env.T.Fatal(err)
		}
	}
}

func TestPushSubscriptionFollowsThePublicHost(t *testing.T) {
	cfg := testPushConfig(t, nil)
	cfg.PublicHost = "stockbot.rhionin.com"
	cfg.LegacyHost = "pantry.rhionin.com"
	runHandlerTests(t, []handlerTestCase{
		{
			name:    "a subscription from the previous host is rejected and removed",
			options: []Option{WithPush(cfg)},
			setup: func(env testEnv) {
				_, err := env.DB.Exec(`
					INSERT INTO push_subscriptions (endpoint, p256dh, auth, origin)
					VALUES ('https://push.example/old', 'p256dh-key', 'auth-key', 'pantry.rhionin.com')`)
				if err != nil {
					env.T.Fatal(err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				headers:        map[string]string{"Origin": "https://pantry.rhionin.com"},
				body:           `{"endpoint":"https://push.example/old","keys":{"p256dh":"p256dh-key","auth":"auth-key"},"userId":"user-1","deviceId":"phone-a"}`,
				expectedStatus: http.StatusBadRequest,
				assertions:     []assertion{{path: "$.error", value: "This address no longer sends scan alerts. Open the current site and allow notifications again."}},
			},
			afterRequest: func(env testEnv) {
				assertSubscriptionEndpoints(env, nil)
			},
		},
		{
			name:    "re-subscribe stores the current host and replaces that device",
			options: []Option{WithPush(cfg)},
			setup: func(env testEnv) {
				_, err := env.DB.Exec(`
					INSERT INTO push_subscriptions (endpoint, p256dh, auth, origin, user_id, device_id)
					VALUES ('https://push.example/old', 'p256dh-key', 'auth-key', 'stockbot.rhionin.com', 'user-1', 'phone-a')`)
				if err != nil {
					env.T.Fatal(err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				headers:        map[string]string{"Origin": "https://stockbot.rhionin.com"},
				body:           `{"endpoint":"https://push.example/new","keys":{"p256dh":"p256dh-key","auth":"auth-key"},"userId":"user-1","deviceId":"phone-a"}`,
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.endpoint", value: "https://push.example/new"}},
			},
			afterRequest: func(env testEnv) {
				assertSubscriptionEndpoints(env, map[string]string{
					"https://push.example/new": "stockbot.rhionin.com",
				})
			},
		},
		{
			name:    "a subscription stored before origins existed stays",
			options: []Option{WithPush(cfg)},
			setup: func(env testEnv) {
				_, err := env.DB.Exec(`
					INSERT INTO push_subscriptions (endpoint, p256dh, auth)
					VALUES ('https://push.example/live', 'p256dh-key', 'auth-key')`)
				if err != nil {
					env.T.Fatal(err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				headers:        map[string]string{"Origin": "https://stockbot.rhionin.com"},
				body:           `{"endpoint":"https://push.example/new","keys":{"p256dh":"p256dh-key","auth":"auth-key"},"userId":"user-1","deviceId":"phone-a"}`,
				expectedStatus: http.StatusOK,
			},
			afterRequest: func(env testEnv) {
				assertSubscriptionEndpoints(env, map[string]string{
					"https://push.example/live": "",
					"https://push.example/new":  "stockbot.rhionin.com",
				})
			},
		},
	})
}

func assertSubscriptionEndpoints(env testEnv, want map[string]string) {
	env.T.Helper()
	rows, err := env.DB.Query(`SELECT endpoint, origin FROM push_subscriptions`)
	if err != nil {
		env.T.Fatal(err)
	}
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var endpoint, origin string
		if err := rows.Scan(&endpoint, &origin); err != nil {
			env.T.Fatal(err)
		}
		got[endpoint] = origin
	}
	if err := rows.Err(); err != nil {
		env.T.Fatal(err)
	}
	if len(got) != len(want) {
		env.T.Fatalf("subscriptions = %#v, want %#v", got, want)
	}
	for endpoint, origin := range want {
		if got[endpoint] != origin {
			env.T.Fatalf("subscriptions = %#v, want %#v", got, want)
		}
	}
}

func TestPushUnrecognizedScan(t *testing.T) {
	var mu sync.Mutex
	var got []map[string]string
	delivered := make(chan struct{}, 4)
	cfg := testPushConfig(t, func(_ context.Context, sub push.Subscription, payload []byte) (int, error) {
		if sub.Endpoint != "https://push.example/phone" {
			t.Errorf("endpoint = %s", sub.Endpoint)
		}
		var body map[string]string
		if err := json.Unmarshal(payload, &body); err != nil {
			t.Errorf("payload: %v", err)
		}
		mu.Lock()
		got = append(got, body)
		mu.Unlock()
		delivered <- struct{}{}
		return http.StatusCreated, nil
	})
	handler, _ := setupTestWithContributor(t, nil, WithPush(cfg))

	subscribe := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(
		`{"endpoint":"https://push.example/phone","keys":{"p256dh":"phone-p256","auth":"phone-auth"}}`,
	))
	subscribe.Header.Set("Content-Type", "application/json")
	subRec := httptest.NewRecorder()
	handler.ServeHTTP(subRec, subscribe)
	if subRec.Code != http.StatusOK {
		t.Fatalf("subscribe = %d %s", subRec.Code, subRec.Body.String())
	}

	scanReq := httptest.NewRequest(http.MethodPost, "/api/scans", strings.NewReader(
		`{"barcode":"910000000182","userId":"user-1","direction":"stock_in"}`,
	))
	scanReq.Header.Set("Content-Type", "application/json")
	scanRec := httptest.NewRecorder()
	handler.ServeHTTP(scanRec, scanReq)
	if scanRec.Code != http.StatusCreated {
		t.Fatalf("scan = %d %s", scanRec.Code, scanRec.Body.String())
	}

	select {
	case <-delivered:
	case <-time.After(3 * time.Second):
		t.Fatal("no push reached the sender")
	}
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 1 {
		t.Fatalf("pushes = %#v", got)
	}
	if got[0]["title"] != "Unrecognized product" {
		t.Fatalf("title = %q", got[0]["title"])
	}
	if !strings.Contains(got[0]["body"], "910000000182") {
		t.Fatalf("body = %q", got[0]["body"])
	}
	if got[0]["url"] != "/?scanAlert=stock_in" {
		t.Fatalf("url = %q", got[0]["url"])
	}
}

// TestPushUnrecognizedScanReachesTheAndroidApp follows the whole server side
// of a phone alert: the app registers its device token, a scan the pantry
// cannot place arrives, and Firebase is asked to show the alert on that phone
// with the link that opens the right scan tab.
func TestPushUnrecognizedScanReachesTheAndroidApp(t *testing.T) {
	var mu sync.Mutex
	var sent []map[string]any
	delivered := make(chan struct{}, 4)
	firebase := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Message map[string]any `json:"message"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		sent = append(sent, body.Message)
		mu.Unlock()
		defer func() { delivered <- struct{}{} }()
		if r.URL.Path != "/v1/projects/stockbot-fcm/messages:send" || r.Header.Get("Authorization") != "Bearer test-access" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"name":"projects/stockbot-fcm/messages/1"}`))
	}))
	t.Cleanup(firebase.Close)
	cfg := push.Config{FCM: &push.FCM{
		ProjectID: "stockbot-fcm",
		BaseURL:   firebase.URL,
		Token:     func(context.Context) (string, error) { return "test-access", nil },
	}}
	handler, _ := setupTestWithContributor(t, nil, WithPush(cfg))

	register := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(
		`{"kind":"fcm","token":"`+appToken+`","deviceId":"app-1"}`,
	))
	register.Header.Set("Content-Type", "application/json")
	registered := httptest.NewRecorder()
	handler.ServeHTTP(registered, register)
	if registered.Code != http.StatusOK {
		t.Fatalf("register the app = %d %s", registered.Code, registered.Body.String())
	}

	scan := httptest.NewRequest(http.MethodPost, "/api/scans", strings.NewReader(
		`{"barcode":"910000000182","userId":"user-1","direction":"stock_in"}`,
	))
	scan.Header.Set("Content-Type", "application/json")
	scanned := httptest.NewRecorder()
	handler.ServeHTTP(scanned, scan)
	if scanned.Code != http.StatusCreated {
		t.Fatalf("scan = %d %s", scanned.Code, scanned.Body.String())
	}

	select {
	case <-delivered:
	case <-time.After(3 * time.Second):
		t.Fatal("no push reached the sender")
	}
	mu.Lock()
	defer mu.Unlock()
	if len(sent) != 1 {
		t.Fatalf("Firebase messages = %#v, want exactly one", sent)
	}
	msg := sent[0]
	if msg["token"] != appToken {
		t.Fatalf("token = %v, want the registered app", msg["token"])
	}
	note, _ := msg["notification"].(map[string]any)
	if note["title"] != "Unrecognized product" || !strings.Contains(note["body"].(string), "910000000182") {
		t.Fatalf("notification = %#v", note)
	}
	data, _ := msg["data"].(map[string]any)
	if data["url"] != "/?scanAlert=stock_in" {
		t.Fatalf("data = %#v, want the link to the stock-in scan tab", data)
	}
}

func TestPushListenerStopsWithTheServer(t *testing.T) {
	cfg := testPushConfig(t, func(context.Context, push.Subscription, []byte) (int, error) {
		return http.StatusCreated, nil
	})
	b := events.NewBroadcaster()
	streams := NewStreamShutdown()
	before := b.SubscriberCount()
	setupOnDB(t, setupTestDB(t), nil, WithBroadcaster(b), WithPush(cfg), WithStreamShutdown(streams))
	listening := b.SubscriberCount()
	if listening <= before {
		t.Fatalf("subscribers = %d after the handler started, want more than %d", listening, before)
	}
	streams.Stop()
	deadline := time.Now().Add(2 * time.Second)
	// WHY: push.Listen's done channel is discarded by the server, so the unsubscribe can only be observed by polling the subscriber count.
	poll := time.NewTicker(10 * time.Millisecond)
	defer poll.Stop()
	for b.SubscriberCount() >= listening && time.Now().Before(deadline) {
		<-poll.C
	}
	if got := b.SubscriberCount(); got != listening-1 {
		t.Fatalf("subscribers after shutdown = %d, want %d", got, listening-1)
	}
}

func TestPushRequiresAccountSession(t *testing.T) {
	cfg := testPushConfig(t, nil)
	db := setupTestDB(t)
	setupDir := t.TempDir()
	svc := auth.NewService(db, setupDir)
	site := accountsSite(t)
	handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site), WithPush(cfg))
	if err := svc.Ensure(t.Context()); err != nil {
		t.Fatal(err)
	}
	code, err := auth.ReadSetupCode(setupDir)
	if err != nil {
		t.Fatal(err)
	}
	setup := accountsDo(handler, http.MethodPost, "/setup", "", map[string]string{
		"setupCode": code, "name": "Ada Lovelace", "email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	if setup.Code != http.StatusOK {
		t.Fatalf("setup %d %s", setup.Code, setup.Body.String())
	}

	open := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(
		`{"endpoint":"https://push.example/phone","keys":{"p256dh":"phone-p256","auth":"phone-auth"}}`,
	))
	open.Header.Set("Content-Type", "application/json")
	open = open.WithContext(app.WithEntry(open.Context(), app.EntryPublic))
	openRec := httptest.NewRecorder()
	handler.ServeHTTP(openRec, open)
	if openRec.Code != http.StatusUnauthorized {
		t.Fatalf("public subscribe without a session = %d", openRec.Code)
	}

	worker := httptest.NewRequest(http.MethodGet, "/sw.js", nil)
	worker = worker.WithContext(app.WithEntry(worker.Context(), app.EntryPublic))
	workerRec := httptest.NewRecorder()
	handler.ServeHTTP(workerRec, worker)
	if workerRec.Code == http.StatusUnauthorized {
		t.Fatal("the service worker was blocked")
	}
	body, _ := io.ReadAll(workerRec.Result().Body)
	if strings.Contains(string(body), cfg.PrivateKey) {
		t.Fatal("service worker response included the VAPID private key")
	}

	login := accountsDo(handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"email": "ada@pantry.test", "password": "correct horse",
	}, app.EntryPublic, "")
	if login.Code != http.StatusOK {
		t.Fatalf("login = %d %s", login.Code, login.Body.String())
	}
	sessionCookie := cookieFrom(t, login, site.SessionCookie().Name)

	authed := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(
		`{"endpoint":"https://push.example/phone","keys":{"p256dh":"phone-p256","auth":"phone-auth"}}`,
	))
	authed.Header.Set("Content-Type", "application/json")
	authed.Header.Set("Origin", "https://pantry.test")
	authed.Host = "pantry.test"
	authed = authed.WithContext(app.WithEntry(authed.Context(), app.EntryPublic))
	authed.AddCookie(&http.Cookie{Name: site.SessionCookie().Name, Value: sessionCookie})
	authedRec := httptest.NewRecorder()
	handler.ServeHTTP(authedRec, authed)
	if authedRec.Code != http.StatusOK {
		t.Fatalf("signed-in subscribe = %d %s", authedRec.Code, authedRec.Body.String())
	}
	if strings.Contains(authedRec.Body.String(), cfg.PrivateKey) {
		t.Fatal("subscribe response included the VAPID private key")
	}
}

func TestPushSaveDefaultsUserIDFromPrincipal(t *testing.T) {
	cfg := testPushConfig(t, nil)
	handler, _ := setupTestWithContributor(t, nil, WithPush(cfg))
	body := `{"endpoint":"https://push.example/device","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`
	req := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req = req.WithContext(auth.WithPrincipal(req.Context(), auth.Principal{Kind: "account", UserID: "not a token"}))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
}

func TestPushSubscriptionRejectsInternalHosts(t *testing.T) {
	cfg := testPushConfig(t, nil)
	var cases []handlerTestCase
	for _, host := range []string{"127.0.0.1", "10.0.0.5", "192.168.1.20", "169.254.169.254", "100.64.0.9", "[::1]", "printer.local", "localhost"} {
		cases = append(cases, handlerTestCase{
			name:    "rejects " + host,
			options: []Option{WithPush(cfg)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"endpoint":"https://` + host + `/push/abc","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`,
				expectedStatus: http.StatusBadRequest,
				assertions:     []assertion{{path: "$.error", value: "Enter a push subscription from this browser."}},
			},
			afterRequest: func(env testEnv) { assertStoredKinds(env, map[string]string{}) },
		})
	}
	runHandlerTests(t, cases)
}

func TestPushSubscriptionAcceptsBrowserPushServices(t *testing.T) {
	cfg := testPushConfig(t, nil)
	endpoints := []string{
		"https://fcm.googleapis.com/fcm/send/abc123",
		"https://updates.push.services.mozilla.com/wpush/v2/abc123",
		"https://web.push.apple.com/QabC123",
	}
	var cases []handlerTestCase
	for _, endpoint := range endpoints {
		cases = append(cases, handlerTestCase{
			name:    "accepts " + endpoint,
			options: []Option{WithPush(cfg)},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/push/subscriptions",
				body:           `{"endpoint":"` + endpoint + `","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`,
				expectedStatus: http.StatusOK,
				assertions:     []assertion{{path: "$.endpoint", value: endpoint}},
			},
		})
	}
	runHandlerTests(t, cases)
}

func TestPushMemberCannotClaimOperatorNotifications(t *testing.T) {
	var mu sync.Mutex
	var reached []string
	cfg := testPushConfig(t, func(_ context.Context, sub push.Subscription, _ []byte) (int, error) {
		mu.Lock()
		defer mu.Unlock()
		reached = append(reached, sub.Endpoint)
		return 201, nil
	})
	handler, env := setupTestWithContributor(t, nil, WithPush(cfg))
	if _, err := env.DB.Exec(`
		INSERT INTO users (id, name, email_norm, pw_hash, idp, operator, created_at)
		VALUES ('op-1', 'Nia North', 'nia-op@example.test', 'hash', 'local', 1, '2026-06-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	save := func(userID, endpoint, bodyUserID string) {
		body := `{"endpoint":"` + endpoint + `","userId":"` + bodyUserID + `","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`
		req := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(auth.WithPrincipal(req.Context(), auth.Principal{Kind: "account", UserID: userID}))
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("save = %d %s", rec.Code, rec.Body.String())
		}
	}
	save("op-1", "https://push.example/operator", "")
	save("member-id", "https://push.example/member", "op-1")

	sender := push.NewSender(push.NewSubscriptions(env.DB), cfg)
	sender.NotifyOperators(context.Background(), push.Notice{Title: "Hub alert", Body: "A hub dropped unsent scans.", URL: "/"})

	mu.Lock()
	defer mu.Unlock()
	if len(reached) != 1 || reached[0] != "https://push.example/operator" {
		t.Fatalf("operator alerts reached %v", reached)
	}
}

func TestPushSaveIgnoresBodyUserID(t *testing.T) {
	cfg := testPushConfig(t, nil)
	handler, env := setupTestWithContributor(t, nil, WithPush(cfg))
	body := `{"endpoint":"https://push.example/device","userId":"operator-id","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`
	req := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req = req.WithContext(auth.WithPrincipal(req.Context(), auth.Principal{Kind: "account", UserID: "member-id"}))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	var stored string
	if err := env.DB.QueryRow(`SELECT user_id FROM push_subscriptions`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != "member-id" {
		t.Fatalf("stored user %q", stored)
	}
}

func pushRepairEnv(t *testing.T) (http.Handler, testEnv, string, func(userID, endpoint string) int) {
	t.Helper()
	handler, env := setupTestWithContributor(t, nil, WithPush(testPushConfig(t, nil)))
	var house string
	if err := env.DB.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&house); err != nil {
		t.Fatal(err)
	}
	save := func(userID, endpoint string) int {
		body := `{"endpoint":"` + endpoint + `","keys":{"p256dh":"p256dh-key","auth":"auth-key"}}`
		req := httptest.NewRequest(http.MethodPost, "/api/push/subscriptions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(auth.WithPrincipal(req.Context(), auth.Principal{Kind: "account", UserID: userID}))
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec.Code
	}
	return handler, env, house, save
}

func addPushMember(env testEnv, house, id string, operator int) {
	env.T.Helper()
	execPushRows(env,
		`INSERT INTO users (id, name, email_norm, pw_hash, idp, operator, created_at)
		 VALUES ('`+id+`', 'Member', '`+id+`@example.test', 'hash', 'local', `+string(rune('0'+operator))+`, '2026-06-01T00:00:00Z')`,
		`INSERT INTO memberships (household_id, user_id, role, created_at)
		 VALUES ('`+house+`', '`+id+`', 'member', '2026-06-01T00:00:00Z')`,
	)
}

func storedPushUser(env testEnv, endpoint string) string {
	env.T.Helper()
	var user sql.NullString
	if err := env.DB.QueryRow(`SELECT user_id FROM push_subscriptions WHERE endpoint = ?`, endpoint).Scan(&user); err != nil {
		env.T.Fatal(err)
	}
	return user.String
}

func TestPushResaveRepairsPlaceholderOwner(t *testing.T) {
	_, env, house, save := pushRepairEnv(t)
	addPushMember(env, house, "op-1", 1)
	const endpoint = "https://push.example/old"
	execPushRows(env, `INSERT INTO push_subscriptions (endpoint, household_id, p256dh, auth, origin, user_id, device_id, kind)
		VALUES ('`+endpoint+`', '`+house+`', 'p256dh-key', 'auth-key', '', 'user-1', '', 'webpush')`)
	if code := save("op-1", endpoint); code != http.StatusOK {
		t.Fatalf("save = %d", code)
	}
	if got := storedPushUser(env, endpoint); got != "op-1" {
		t.Fatalf("owner %q", got)
	}
	ops, err := push.NewSubscriptions(env.DB).ListOperator(t.Context())
	if err != nil || len(ops) != 1 || ops[0].Endpoint != endpoint {
		t.Fatalf("operator rows %v %v", ops, err)
	}
}

func TestPushResaveKeepsCurrentMemberOwner(t *testing.T) {
	_, env, house, save := pushRepairEnv(t)
	addPushMember(env, house, "member-a", 0)
	addPushMember(env, house, "member-b", 0)
	const endpoint = "https://push.example/a"
	if code := save("member-a", endpoint); code != http.StatusOK {
		t.Fatalf("save a = %d", code)
	}
	if code := save("member-b", endpoint); code != http.StatusOK {
		t.Fatalf("save b = %d", code)
	}
	if got := storedPushUser(env, endpoint); got != "member-a" {
		t.Fatalf("owner %q", got)
	}
}

func TestPushResaveReplacesFormerMemberOwner(t *testing.T) {
	_, env, house, save := pushRepairEnv(t)
	addPushMember(env, house, "member-b", 0)
	const endpoint = "https://push.example/former"
	execPushRows(env, `INSERT INTO push_subscriptions (endpoint, household_id, p256dh, auth, origin, user_id, device_id, kind)
		VALUES ('`+endpoint+`', '`+house+`', 'p256dh-key', 'auth-key', '', 'gone-user', '', 'webpush')`)
	if code := save("member-b", endpoint); code != http.StatusOK {
		t.Fatalf("save = %d", code)
	}
	if got := storedPushUser(env, endpoint); got != "member-b" {
		t.Fatalf("owner %q", got)
	}
}
