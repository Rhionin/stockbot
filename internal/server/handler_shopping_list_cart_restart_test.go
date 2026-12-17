package server

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/Rhionin/stockbot/internal/cart/carttest"
)

const restartTestProvider = "test-none-server_push"

func seedRestartCartItem(env testEnv, qty int) {
	env.T.Helper()
	createItemViaStockIn(env.T, env.DB, env.ProductStore, "user-1", "prod-rs", "Milk", "item-rs")
	insertManualShoppingItem(env.T, env.DB, "sli-rs", "user-1", "item-rs", qty)
	if err := env.ProductStore.UpsertBarcodeMapping(context.Background(), "rs1", "prod-rs", "global", ""); err != nil {
		env.T.Fatal(err)
	}
	script := carttest.NewScript().
		WithDispositions(cart.DispositionAccepted, cart.DispositionAccepted, cart.DispositionAccepted, cart.DispositionAccepted).
		WithIdentityLookup("rs1", cart.ProductIdentity("SKU-RS"))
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
	at := time.Now().UTC().Add(-age).Format(time.RFC3339)
	if _, err := env.DB.Exec(`UPDATE provider_cart_state SET last_sent_at = ?, open_since = ? WHERE provider_id = ?`, at, at, restartTestProvider); err != nil {
		env.T.Fatal(err)
	}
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
