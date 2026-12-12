package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/cart/connection"
	"github.com/Rhionin/stockbot/internal/shopping"
)

const connAttentionProvider = "kroger"

type connAttentionEnv struct {
	*krogerConnectGateEnv
}

// setupConnAttention builds an owner and a member on a household with a Kroger
// household app and a store linked to Kroger, so short lines may be sent.
func setupConnAttention(t *testing.T, switchOn bool) *connAttentionEnv {
	t.Helper()
	var opts []Option
	if switchOn {
		opts = append(opts, WithProviderEnv(ProviderEnv{Disabled: true}))
	}
	e := setupKrogerConnectGateEnv(t, opts...)
	if got := primaryScope(t, e.db).HouseholdID(); got != e.house {
		t.Fatalf("household %q is not the primary %q", e.house, got)
	}
	mustExecTest(t, e.db, `INSERT INTO stores (id, household_id, name, name_key, kind, linked_provider, location_id, location_chain, position, created_at, updated_at)
		VALUES ('store-conn-attn', ?, 'Conn Store', 'connstore', 'physical', 'kroger', '01400376', 'KROGER', 0, datetime('now'), datetime('now'))`, e.house)
	beginUsing(t, e.db, time.Now())
	return &connAttentionEnv{e}
}

// addLine puts one product on the list; target 2 makes the line short, target 1
// leaves it covered by the single unit stocked in.
func (e *connAttentionEnv) addLine(itemID string, target int) string {
	e.t.Helper()
	createItemViaStockIn(e.t, e.db, e.env.ProductStore, "user-1", "prod-"+itemID, "Conn "+itemID, itemID)
	rec := e.owner.authed(http.MethodPut, "/api/restock/items/"+itemID, map[string]any{"kind": "amount", "value": target})
	if rec.Code != http.StatusOK {
		e.t.Fatalf("set target %d %s", rec.Code, rec.Body.String())
	}
	rec = e.owner.authed(http.MethodPost, "/api/shopping-list/fill", nil)
	if rec.Code != http.StatusOK {
		e.t.Fatalf("fill %d %s", rec.Code, rec.Body.String())
	}
	return shopping.ItemLineKey(itemID)
}

func (e *connAttentionEnv) setConnection(state connection.ConnectionState) {
	e.t.Helper()
	seedProviderLinkForGate(e.t, e.db, e.house, connAttentionProvider, state, krogerHouseholdAppKey(e.t, e.db, e.house))
}

func (e *connAttentionEnv) get(caller *accountsCaller, path string) map[string]any {
	e.t.Helper()
	rec := caller.authed(http.MethodGet, path, nil)
	return decodeConnAttention(e.t, rec)
}

func decodeConnAttention(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d %s", rec.Code, rec.Body.String())
	}
	var doc map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	return doc
}

const (
	connStatusPath  = "/api/shopping-list?status=1&provider=" + connAttentionProvider
	connSummaryPath = "/api/shopping-list/summary?provider=" + connAttentionProvider
)

func attentionForKey(doc map[string]any, lineKey string) map[string]any {
	for _, row := range statusItems686(doc) {
		if row["lineKey"] == lineKey {
			na, _ := row["needsAttention"].(map[string]any)
			return na
		}
	}
	for _, row := range statusOffList686(doc) {
		if row["id"] == lineKey {
			na, _ := row["needsAttention"].(map[string]any)
			return na
		}
	}
	return nil
}

func assertConnectFix(t *testing.T, na map[string]any, wantAllowed bool) {
	t.Helper()
	fix, _ := na["fix"].(map[string]any)
	if fix["code"] != "connect_store" || fix["allowed"] != wantAllowed {
		t.Fatalf("fix %#v", fix)
	}
	who, _ := fix["who"].(map[string]any)
	if wantAllowed && fix["who"] != nil {
		t.Fatalf("owner fix who %#v", fix["who"])
	}
	if !wantAllowed && who["role"] != "owner" {
		t.Fatalf("member fix who %#v", fix["who"])
	}
	target, _ := fix["target"].(map[string]any)
	if target["providerId"] != connAttentionProvider || target["entryId"] != nil || target["productId"] != nil {
		t.Fatalf("fix target %#v", target)
	}
}

// TestStatusAttentionConnectionFact (H13-conn) — the household's connection
// decides the reason on a short sendable line; connected adds nothing.
func TestStatusAttentionConnectionFact(t *testing.T) {
	cases := []struct {
		name  string
		state connection.ConnectionState
		want  string
	}{
		{"no_row", "", "not_connected"},
		{"disconnected", connection.StateDisconnected, "not_connected"},
		{"reauth_required", connection.StateReauthRequired, "reconnect_required"},
		{"connected", connection.StateConnected, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := setupConnAttention(t, false)
			key := e.addLine("item-conn-"+tc.name, 2)
			if tc.state != "" {
				e.setConnection(tc.state)
			}
			doc := e.get(e.owner, connStatusPath)
			na := attentionForKey(doc, key)
			if tc.want == "" {
				if na != nil {
					t.Fatalf("connected household flagged %#v", na)
				}
				if len(statusAttentionGroups686(doc)) != 0 {
					t.Fatalf("groups %#v", statusAttentionGroups686(doc))
				}
				return
			}
			if na == nil || na["reason"] != tc.want {
				t.Fatalf("needsAttention %#v want %s", na, tc.want)
			}
			assertConnectFix(t, na, true)
			groups := statusAttentionGroups686(doc)
			if len(groups) != 1 || groups[0]["reason"] != tc.want {
				t.Fatalf("groups %#v", groups)
			}
			summary := e.get(e.owner, connSummaryPath)
			if summary["needsAttention"] != float64(1) {
				t.Fatalf("summary %#v", summary)
			}
		})
	}
}

// TestStatusAttentionConnectionRank (H13-rank) — a stored reconnect_required
// send row is send_failed with detail, and ranks below a live connection block.
func TestStatusAttentionConnectionRank(t *testing.T) {
	t.Run("connected_household", func(t *testing.T) {
		e := setupConnAttention(t, false)
		key := e.addLine("item-rank-ok", 2)
		e.setConnection(connection.StateConnected)
		seedCartLineFailedSend(t, e.db, e.house, "item-rank-ok", "reconnect_required")
		na := attentionForKey(e.get(e.owner, connStatusPath), key)
		if na == nil || na["reason"] != "send_failed" || na["detail"] != "reconnect_required" {
			t.Fatalf("needsAttention %#v", na)
		}
	})
	t.Run("blocked_household", func(t *testing.T) {
		e := setupConnAttention(t, false)
		key := e.addLine("item-rank-block", 2)
		e.setConnection(connection.StateReauthRequired)
		seedCartLineFailedSend(t, e.db, e.house, "item-rank-block", "reconnect_required")
		doc := e.get(e.owner, connStatusPath)
		na := attentionForKey(doc, key)
		if na == nil || na["reason"] != "reconnect_required" {
			t.Fatalf("needsAttention %#v", na)
		}
		others, _ := na["others"].([]any)
		if len(others) != 1 || others[0] != "send_failed" {
			t.Fatalf("others %#v", others)
		}
		if _, hasDetail := na["detail"]; hasDetail {
			t.Fatalf("connection reason carries detail %#v", na["detail"])
		}
	})
}

// TestStatusAttentionConnectionExemptAndNotShort (H13-exempt) — exempt and
// not-short lines stay quiet even when the connection is blocked.
func TestStatusAttentionConnectionExemptAndNotShort(t *testing.T) {
	t.Run("exempt", func(t *testing.T) {
		e := setupConnAttention(t, false)
		key := e.addLine("item-exempt", 2)
		var tripSeq int
		if err := e.db.QueryRow(`SELECT trip_seq FROM households WHERE id = ?`, e.house).Scan(&tripSeq); err != nil {
			t.Fatal(err)
		}
		if na := attentionForKey(e.get(e.owner, connStatusPath), key); na == nil || na["reason"] != "not_connected" {
			t.Fatalf("baseline must flag the line before it is exempt: %#v", na)
		}
		mustExecTest(t, e.db, `INSERT INTO staged_cart_skips (household_id, user_id, item_id, expires_trip) VALUES (?, 'user-1', ?, ?)`,
			e.house, "item-exempt", tripSeq+1)
		doc := e.get(e.owner, connStatusPath)
		if na := attentionForKey(doc, key); na != nil {
			t.Fatalf("exempt line flagged %#v", na)
		}
		if len(statusAttentionGroups686(doc)) != 0 {
			t.Fatalf("groups %#v", statusAttentionGroups686(doc))
		}
	})
	t.Run("not_short", func(t *testing.T) {
		e := setupConnAttention(t, false)
		short := e.addLine("item-short", 2)
		covered := e.addLine("item-covered", 1)
		doc := e.get(e.owner, connStatusPath)
		if na := attentionForKey(doc, short); na == nil || na["reason"] != "not_connected" {
			t.Fatalf("short line %#v", na)
		}
		if na := attentionForKey(doc, covered); na != nil {
			t.Fatalf("not-short line flagged %#v", na)
		}
	})
}

// TestStatusAttentionConnectionStoreDisabled (H13-disabled) — while the Kroger
// switch is on the list reports storeDisabled and no connection reasons.
func TestStatusAttentionConnectionStoreDisabled(t *testing.T) {
	t.Run("switch_on", func(t *testing.T) {
		e := setupConnAttention(t, true)
		key := e.addLine("item-disabled", 2)
		for _, path := range []string{connStatusPath, connSummaryPath} {
			doc := e.get(e.owner, path)
			got, _ := doc["storeDisabled"].(map[string]any)
			if len(got) != 1 || got["providerId"] != "kroger" {
				t.Fatalf("%s storeDisabled %#v", path, doc["storeDisabled"])
			}
			if len(statusAttentionGroups686(doc)) != 0 {
				t.Fatalf("%s groups %#v", path, statusAttentionGroups686(doc))
			}
		}
		doc := e.get(e.owner, connStatusPath)
		if na := attentionForKey(doc, key); na != nil {
			t.Fatalf("connection reason while switched off %#v", na)
		}
	})
	t.Run("switch_on_send_facts_still_load", func(t *testing.T) {
		e := setupConnAttention(t, true)
		key := e.addLine("item-disabled-send", 2)
		seedCartLineFailedSend(t, e.db, e.house, "item-disabled-send", "api_error")
		na := attentionForKey(e.get(e.owner, connStatusPath), key)
		if na == nil || na["reason"] != "send_failed" {
			t.Fatalf("needsAttention %#v", na)
		}
	})
	t.Run("switch_off", func(t *testing.T) {
		e := setupConnAttention(t, false)
		e.addLine("item-enabled", 2)
		if v, present := e.get(e.owner, connStatusPath)["storeDisabled"]; !present || v != nil {
			t.Fatalf("status storeDisabled %#v present=%v", v, present)
		}
		if v := e.get(e.owner, connSummaryPath)["storeDisabled"]; v != nil {
			t.Fatalf("summary storeDisabled %#v", v)
		}
	})
}

// TestStatusAttentionConnectionRole (H13-role) — only the owner may fix it.
func TestStatusAttentionConnectionRole(t *testing.T) {
	e := setupConnAttention(t, false)
	key := e.addLine("item-role", 2)
	for _, tc := range []struct {
		name   string
		caller *accountsCaller
		owner  bool
	}{
		{"owner", e.owner, true},
		{"member", e.member, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			na := attentionForKey(e.get(tc.caller, connStatusPath), key)
			if na == nil || na["reason"] != "not_connected" {
				t.Fatalf("needsAttention %#v", na)
			}
			assertConnectFix(t, na, tc.owner)
		})
	}
}

// TestStatusAttentionConnectionReadFault (H7) — a failed connection read is a 500 with no list.
func TestStatusAttentionConnectionReadFault(t *testing.T) {
	e := setupConnAttention(t, false)
	e.addLine("item-fault", 2)
	e.setConnection(connection.StateConnected)
	if got := e.get(e.owner, connStatusPath); got["items"] == nil {
		t.Fatalf("baseline %#v", got)
	}
	restore := SetFaultAfterConnectionReadForTest(func() error { return errors.New("connection read failed") })
	defer restore()
	for _, path := range []string{connStatusPath, connSummaryPath} {
		rec := e.owner.authed(http.MethodGet, path, nil)
		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("%s status %d %s", path, rec.Code, rec.Body.String())
		}
		var doc map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &doc)
		if doc["items"] != nil || doc["attentionGroups"] != nil {
			t.Fatalf("%s partial body %s", path, rec.Body.String())
		}
	}
}

// TestStatusAttentionConnectionSkipsLinesForOtherStores — a line bound to a store
// that does not send to the connected provider is not blamed on the connection.
func TestStatusAttentionConnectionSkipsLinesForOtherStores(t *testing.T) {
	e := setupConnAttention(t, false)
	online := e.addLine("item-conn-online", 2)
	inPerson := e.addLine("item-conn-inperson", 2)
	when := time.Now().UTC().Format(time.RFC3339Nano)
	insertInPersonStoreRow(t, e.db, e.house, "store-conn-costco", when)
	mustExecTest(t, e.db, `UPDATE shopping_list_items SET run_store_id = ? WHERE household_id = ? AND item_id = ?`,
		"store-conn-costco", e.house, "item-conn-inperson")
	doc := e.get(e.owner, connStatusPath)
	if na := attentionForKey(doc, online); na == nil || na["reason"] != "not_connected" {
		t.Fatalf("online line %#v", na)
	}
	if na := attentionForKey(doc, inPerson); na != nil {
		t.Fatalf("in-person line blamed on the connection %#v", na)
	}
}
