package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/carttest"
)

const restartTestProvider = "test-none-server_push"

func seedRestartCartItem(env testEnv, qty int) {
	env.T.Helper()
	seedRestartCartItemWithAddHook(env, qty, nil)
}

// seedRestartCartItemWithAddHook is seedRestartCartItem whose provider runs
// onAdd before each Add.
func seedRestartCartItemWithAddHook(env testEnv, qty int, onAdd func(string) error) {
	env.T.Helper()
	createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-rs", "Milk", "item-rs")
	insertManualShoppingItem(env.T, env.DB, "sli-rs", "user-1", "item-rs", qty)
	if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), "rs1", "prod-rs", "global", ""); err != nil {
		env.T.Fatal(err)
	}
	script := carttest.NewScript().
		WithDispositions(cart.DispositionAccepted, cart.DispositionAccepted, cart.DispositionAccepted, cart.DispositionAccepted).
		WithIdentityLookup("rs1", cart.ProductIdentity("SKU-RS"))
	if onAdd != nil {
		script = script.WithAddAuthCheck(onAdd)
	}
	provider := carttest.NewFake(cart.Capabilities{
		Auth:         cart.AuthNone,
		Delivery:     cart.DeliveryServerPush,
		Confirmation: cart.ConfirmPerRequest,
		Mutation:     cart.MutateAddOnly,
		Identity:     cart.IdentityDerived,
	}, script)
	if err := env.Registry.Register(provider, cart.WithCredentialsConfigured(true)); err != nil {
		env.T.Fatal(err)
	}
	seedDefaultExportApp(env.T, env.DB, string(provider.ID()))
}

func exportExchange(body string, assertions ...assertion) httpExchange {
	return httpExchange{
		method: "POST", path: "/api/shopping-list/export", body: body,
		expectedStatus: http.StatusOK, assertions: assertions,
	}
}

func cartStatusExchange(assertions ...assertion) httpExchange {
	return httpExchange{
		method: "GET", path: "/api/shopping-list", query: map[string]string{"status": "1"},
		expectedStatus: http.StatusOK, assertions: assertions,
	}
}

func ageLastSend(env testEnv, age time.Duration) {
	env.T.Helper()
	ageCart(env, age, age)
}

// ageCart dates the cart's first send openedAgo back and its latest send
// lastSentAgo back, as if the household had topped it up in between.
func ageCart(env testEnv, openedAgo, lastSentAgo time.Duration) {
	env.T.Helper()
	now := time.Now().UTC()
	opened := now.Add(-openedAgo).Format(time.RFC3339)
	last := now.Add(-lastSentAgo).Format(time.RFC3339)
	if _, err := env.DB.Exec(`UPDATE provider_cart_state SET last_sent_at = ?, open_since = ? WHERE provider_id = ?`, last, opened, restartTestProvider); err != nil {
		env.T.Fatal(err)
	}
}

// seedPutAwayBurst adds stock-in products beyond the cart item until the
// household has `total` distinct ones, then dates them two hours back so the
// cluster is old enough to close.
func seedPutAwayBurst(env testEnv, total int) {
	env.T.Helper()
	createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-auto", "Eggs", "item-auto")
	for i := 2; i < total; i++ {
		id := fmt.Sprintf("burst-%d", i)
		createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-"+id, id, "item-"+id)
	}
	base := time.Now().UTC().Add(-2 * time.Hour)
	rows, err := env.DB.Query(`SELECT id FROM stock_moves WHERE direction = 'in' ORDER BY id`)
	if err != nil {
		env.T.Fatal(err)
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			env.T.Fatal(err)
		}
		ids = append(ids, id)
	}
	rows.Close()
	for i, id := range ids {
		at := base.Add(time.Duration(i) * time.Minute).Format(time.RFC3339Nano)
		if _, err := env.DB.Exec(`UPDATE stock_moves SET at = ?, source = 'scan', tracked = 1 WHERE id = ?`, at, id); err != nil {
			env.T.Fatal(err)
		}
	}
	if _, err := env.DB.Exec(`INSERT INTO shopping_list_items (id, user_id, item_id, quantity, source, purchased_at)
		VALUES ('sli-auto-bought', 'user-1', 'item-auto', 1, 'auto', ?)`, time.Now().UTC().Format(time.RFC3339)); err != nil {
		env.T.Fatal(err)
	}
	insertManualShoppingItem(env.T, env.DB, "sli-trigger", "user-1", "item-rs", 1)
}

func countRows(env testEnv, query string) int {
	env.T.Helper()
	var n int
	if err := env.DB.QueryRow(query).Scan(&n); err != nil {
		env.T.Fatal(err)
	}
	return n
}

func TestPutAwayClusterRestartsCartThroughServerWiring(t *testing.T) {
	cartKey := `$.cart["` + restartTestProvider + `"]`
	// Any list mutation runs trip maintenance, which records the cluster and
	// fires the hook that wireShopping installs.
	maintain := httpExchange{
		method: "DELETE", path: "/api/shopping-list/items/sli-trigger", expectedStatus: http.StatusOK,
	}
	boughtAutoRows := `SELECT COUNT(*) FROM shopping_list_items WHERE source = 'auto' AND purchased_at IS NOT NULL`
	sentLines := `SELECT COUNT(*) FROM fulfillment_ledger WHERE requested_quantity > 0`
	runHandlerTests(t, []handlerTestCase{
		{
			name: "a put-away cluster resets the ledger, drops checked-off auto rows and flips the cart to new",
			setup: func(env testEnv) {
				seedRestartCartItem(env, 2)
				seedPutAwayBurst(env, 5)
			},
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: func(env testEnv) {
				if countRows(env, sentLines) == 0 || countRows(env, boughtAutoRows) != 1 {
					env.T.Fatal("fixture should start with a sent ledger line and a checked-off auto row")
				}
				exchanges(
					cartStatusExchange(assertion{path: cartKey + `.state`, value: "open"}),
					maintain,
					cartStatusExchange(
						assertion{path: cartKey + `.state`, value: "new"},
						assertion{path: cartKey + `.restartReason`, value: "put_away"}),
				)(env)
				if got := countRows(env, sentLines); got != 0 {
					env.T.Fatalf("ledger should be reset, %d sent lines remain", got)
				}
				if got := countRows(env, boughtAutoRows); got != 0 {
					env.T.Fatalf("checked-off auto rows should be dropped, %d remain", got)
				}
			},
		},
		{
			name: "a burst below the cluster minimum leaves the cart and checked-off rows alone",
			setup: func(env testEnv) {
				seedRestartCartItem(env, 2)
				seedPutAwayBurst(env, 4)
			},
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: func(env testEnv) {
				exchanges(
					maintain,
					cartStatusExchange(
						assertion{path: cartKey + `.state`, value: "open"},
						assertion{path: cartKey + `.restartReason`, absent: true}),
				)(env)
				if countRows(env, sentLines) == 0 {
					env.T.Fatal("ledger must keep its sent lines below the cluster minimum")
				}
				if got := countRows(env, boughtAutoRows); got != 1 {
					env.T.Fatalf("checked-off auto row should stay, %d found", got)
				}
			},
		},
	})
}

func TestShoppingListExportCartRestart(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{
		{
			name:  "first send starts a new cart and a second adds to the open cart",
			setup: func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: exportExchange(`{"provider":"`+restartTestProvider+`"}`,
				assertion{path: "$.startedNewCart", value: true},
				assertion{path: "$.entries[0].quantity", value: float64(2)}),
			afterRequest: exchanges(
				cartStatusExchange(
					assertion{path: `$.cart["` + restartTestProvider + `"].state`, value: "open"},
					assertion{path: `$.cart["` + restartTestProvider + `"].sentLines`, value: float64(1)}),
				exportExchange(`{"provider":"`+restartTestProvider+`"}`,
					assertion{path: "$.startedNewCart", value: false}),
			),
		},
		{
			name:  "status says new before any send",
			setup: func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: cartStatusExchange(
				assertion{path: `$.cart["` + restartTestProvider + `"].state`, value: "new"}),
		},
		{
			name:         "a send 8 days ago is stale: new cart with full quantities",
			setup:        func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: func(env testEnv) {
				ageLastSend(env, 8*24*time.Hour)
				exchanges(
					cartStatusExchange(
						assertion{path: `$.cart["` + restartTestProvider + `"].state`, value: "new"},
						assertion{path: `$.cart["` + restartTestProvider + `"].restartReason`, value: "stale"}),
					exportExchange(`{"provider":"`+restartTestProvider+`"}`,
						assertion{path: "$.startedNewCart", value: true},
						assertion{path: "$.restartReason", value: "stale"},
						assertion{path: "$.entries[0].quantity", value: float64(2)}),
				)(env)
			},
		},
		{
			name:         "a send 6 days ago keeps the cart open and adds nothing already sent",
			setup:        func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: func(env testEnv) {
				ageLastSend(env, 6*24*time.Hour)
				exchanges(
					exportExchange(`{"provider":"`+restartTestProvider+`"}`,
						assertion{path: "$.startedNewCart", value: false},
						assertion{path: "$.restartReason", absent: true},
						assertion{path: "$.addedCount", value: float64(0)},
						assertion{path: "$.sentCount", value: float64(0)}),
				)(env)
			},
		},
		{
			name:         "a cart started 8 days ago restarts even though it was topped up 2 days ago",
			setup:        func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: func(env testEnv) {
				ageCart(env, 8*24*time.Hour, 2*24*time.Hour)
				exchanges(
					cartStatusExchange(
						assertion{path: `$.cart["` + restartTestProvider + `"].state`, value: "new"},
						assertion{path: `$.cart["` + restartTestProvider + `"].restartReason`, value: "stale"}),
					exportExchange(`{"provider":"`+restartTestProvider+`"}`,
						assertion{path: "$.startedNewCart", value: true},
						assertion{path: "$.restartReason", value: "stale"},
						assertion{path: "$.entries[0].quantity", value: float64(2)}),
					cartStatusExchange(
						assertion{path: `$.cart["` + restartTestProvider + `"].state`, value: "open"}),
				)(env)
			},
		},
		{
			name:         "a cart started 6 days ago and topped up yesterday stays open",
			setup:        func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: func(env testEnv) {
				ageCart(env, 6*24*time.Hour, 24*time.Hour)
				exchanges(
					cartStatusExchange(
						assertion{path: `$.cart["` + restartTestProvider + `"].state`, value: "open"}),
					exportExchange(`{"provider":"`+restartTestProvider+`"}`,
						assertion{path: "$.startedNewCart", value: false},
						assertion{path: "$.restartReason", absent: true},
						assertion{path: "$.addedCount", value: float64(0)}),
				)(env)
			},
		},
		{
			name:         "fresh sends the whole list despite a recent send",
			setup:        func(env testEnv) { seedRestartCartItem(env, 2) },
			httpExchange: exportExchange(`{"provider":"` + restartTestProvider + `"}`),
			afterRequest: exchanges(
				exportExchange(`{"provider":"`+restartTestProvider+`","fresh":true}`,
					assertion{path: "$.startedNewCart", value: true},
					assertion{path: "$.entries[0].quantity", value: float64(2)}),
			),
		},
	})
}

// A fresh send refused because another send is still running must leave the
// ledger and cart state alone, so the running send's advance stays correct and
// the next send adds nothing already in the store cart.
func TestShoppingListExportFreshRefusedMidSendKeepsLedger(t *testing.T) {
	var armed atomic.Bool
	addStarted := make(chan struct{})
	release := make(chan struct{})
	onAdd := func(string) error {
		if armed.CompareAndSwap(true, false) {
			close(addStarted)
			<-release
		}
		return nil
	}
	sentQty := `SELECT COALESCE(SUM(requested_quantity), 0) FROM fulfillment_ledger WHERE provider_id = '` + restartTestProvider + `'`
	openCarts := `SELECT COUNT(*) FROM provider_cart_state WHERE last_sent_at IS NOT NULL AND provider_id = '` + restartTestProvider + `'`
	body := `{"provider":"` + restartTestProvider + `"}`
	runHandlerTests(t, []handlerTestCase{{
		name:         "fresh send during a running send gets 409 and changes nothing",
		setup:        func(env testEnv) { seedRestartCartItemWithAddHook(env, 2, onAdd) },
		httpExchange: exportExchange(body, assertion{path: "$.entries[0].quantity", value: float64(2)}),
		afterRequest: func(env testEnv) {
			if _, err := env.DB.Exec(`UPDATE shopping_list_items SET quantity = 3 WHERE id = 'sli-rs'`); err != nil {
				env.T.Fatal(err)
			}
			handler := handlerFromEnv(env)
			armed.Store(true)
			running := make(chan int, 1)
			go func() {
				rec := httptest.NewRecorder()
				req := httptest.NewRequest(http.MethodPost, "/api/shopping-list/export", strings.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				handler.ServeHTTP(rec, req)
				running <- rec.Code
			}()
			<-addStarted

			executeExchange(env.T, handler, httpExchange{
				method: "POST", path: "/api/shopping-list/export",
				body:           `{"provider":"` + restartTestProvider + `","fresh":true}`,
				expectedStatus: http.StatusConflict,
			})
			gotQty, gotOpen := countRows(env, sentQty), countRows(env, openCarts)
			close(release)
			if code := <-running; code != http.StatusOK {
				env.T.Fatalf("running send status %d", code)
			}
			if gotQty != 2 || gotOpen != 1 {
				env.T.Fatalf("refused send changed the cart: ledger %d (want 2), open carts %d (want 1)", gotQty, gotOpen)
			}
			if got := countRows(env, sentQty); got != 3 {
				env.T.Fatalf("ledger after running send = %d, want 3", got)
			}
			executeExchange(env.T, handler, exportExchange(body,
				assertion{path: "$.startedNewCart", value: false},
				assertion{path: "$.addedCount", value: float64(0)},
				assertion{path: "$.sentCount", value: float64(0)}))
		},
	}})
}
