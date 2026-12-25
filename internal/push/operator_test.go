package push

import (
	"context"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/tenant"
)

func TestOperatorPushOmitsScanContents(t *testing.T) {
	subs := newTestSubscriptions(t)
	ctx := context.Background()
	scope := testScope(t, subs)
	if _, err := subs.db.Exec(`
		INSERT INTO users (id, name, email_norm, pw_hash, idp, operator, created_at)
		VALUES ('op-1', 'Nia North', 'nia-op@example.test', 'hash', 'local', 1, '2026-06-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	sub := sampleSub("https://push.example/operator")
	sub.UserID = "op-1"
	if err := subs.Save(ctx, scope, sub); err != nil {
		t.Fatal(err)
	}
	member := sampleSub("https://push.example/member")
	if err := subs.Save(ctx, scope, member); err != nil {
		t.Fatal(err)
	}
	var payloads []string
	sender := NewSender(subs, Config{Post: func(_ context.Context, _ Subscription, body []byte) (int, error) {
		payloads = append(payloads, string(body))
		return 201, nil
	}})
	sender.NotifyOperators(ctx, Notice{
		Title: "A hub dropped unsent scans",
		Body:  "North Cupboard — A hub dropped unsent scans.",
		Names: []string{"ZZ-FAKE-ITEM-9"},
		Count: 1,
		URL:   "/",
	})
	if len(payloads) != 1 {
		t.Fatalf("payloads %d", len(payloads))
	}
	if !strings.Contains(payloads[0], "North Cupboard") || strings.Contains(payloads[0], "ZZ-FAKE-ITEM-9") || strings.Contains(payloads[0], "scans are waiting") {
		t.Fatalf("payload %s", payloads[0])
	}
}

func TestSendSkipsLegacyPrivateEndpoint(t *testing.T) {
	subs := newTestSubscriptions(t)
	ctx := context.Background()
	scope := testScope(t, subs)
	for _, endpoint := range []string{"https://192.168.1.20/push", "https://push.example/public"} {
		if _, err := subs.db.Exec(
			`INSERT INTO push_subscriptions (endpoint, household_id, p256dh, auth) VALUES (?, ?, 'k', 'a')`,
			endpoint, scope.HouseholdID()); err != nil {
			t.Fatal(err)
		}
	}
	var reached []string
	sender := NewSender(subs, Config{Post: func(_ context.Context, sub Subscription, _ []byte) (int, error) {
		reached = append(reached, sub.Endpoint)
		return 201, nil
	}})
	sender.deliverAll(ctx, scope, Notice{Title: "t", Body: "b", URL: "/"}, mustList(t, subs, scope))
	if len(reached) != 1 || reached[0] != "https://push.example/public" {
		t.Fatalf("reached %v", reached)
	}
	if got := mustList(t, subs, scope); len(got) != 2 {
		t.Fatalf("legacy row should be kept, have %d rows", len(got))
	}
}

func mustList(t *testing.T, subs *Subscriptions, scope tenant.Scope) []Subscription {
	t.Helper()
	got, err := subs.List(context.Background(), scope)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestSaveDoesNotReassignAccount(t *testing.T) {
	subs := newTestSubscriptions(t)
	ctx := context.Background()
	scope := testScope(t, subs)
	if _, err := subs.db.Exec(`INSERT INTO memberships (household_id, user_id, role, created_at) VALUES (?, 'user-a', 'member', '2026-06-01T00:00:00Z')`, scope.HouseholdID()); err != nil {
		t.Fatal(err)
	}
	sub := sampleSub("https://push.example/shared")
	sub.UserID = "user-a"
	if err := subs.Save(ctx, scope, sub); err != nil {
		t.Fatal(err)
	}
	sub.UserID = "user-b"
	if _, err := subs.SaveChanged(ctx, scope, sub); err != nil {
		t.Fatal(err)
	}
	if got := mustList(t, subs, scope); len(got) != 1 || got[0].UserID != "user-a" {
		t.Fatalf("rows %+v", got)
	}
}
