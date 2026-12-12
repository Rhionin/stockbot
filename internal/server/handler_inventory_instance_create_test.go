package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/product"
)

func TestInventoryInstanceCreateHandler(t *testing.T) {
	now := time.Now()
	expiresAt := now.Add(7 * 24 * time.Hour)

	tests := []handlerTestCase{
		{
			name: "creates instance with expiration date",
			setup: func(env testEnv) {
				if err := env.ProductStore.CreateProduct(context.Background(), product.Product{
					ID: "prod-1", Name: "Milk", Category: "Dairy", UnitOfMeasure: "gallon",
				}); err != nil {
					env.T.Fatalf("CreateProduct: %v", err)
				}
				if _, err := env.DB.ExecContext(context.Background(),
					`INSERT INTO items (id, user_id, product_id) VALUES ('item-1', 'user-1', 'prod-1')`); err != nil {
					env.T.Fatalf("create item: %v", err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/inventory/item-1/instances",
				body:           `{"expiresAt":"` + expiresAt.Format(time.RFC3339) + `"}`,
				expectedStatus: http.StatusCreated,
				assertions: []assertion{
					{path: "$.itemId", value: "item-1"},
				},
			},
			afterRequest: exchanges(httpExchange{
				method:         "GET",
				path:           "/api/inventory/item-1/instances",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0].itemId", value: "item-1"},
				},
			}),
		},
		{
			name: "creates instance without expiration date",
			setup: func(env testEnv) {
				if err := env.ProductStore.CreateProduct(context.Background(), product.Product{
					ID: "prod-2", Name: "Canned Beans", Category: "Canned", UnitOfMeasure: "can",
				}); err != nil {
					env.T.Fatalf("CreateProduct: %v", err)
				}
				if _, err := env.DB.ExecContext(context.Background(),
					`INSERT INTO items (id, user_id, product_id) VALUES ('item-2', 'user-1', 'prod-2')`); err != nil {
					env.T.Fatalf("create item: %v", err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/inventory/item-2/instances",
				body:           `{}`,
				expectedStatus: http.StatusCreated,
				assertions: []assertion{
					{path: "$.itemId", value: "item-2"},
				},
			},
			afterRequest: exchanges(httpExchange{
				method:         "GET",
				path:           "/api/inventory/item-2/instances",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0].itemId", value: "item-2"},
				},
			}),
		},
		{
			name: "allows multiple instances for same item",
			setup: func(env testEnv) {
				if err := env.ProductStore.CreateProduct(context.Background(), product.Product{
					ID: "prod-multi", Name: "Yogurt", Category: "Dairy", UnitOfMeasure: "cup",
				}); err != nil {
					env.T.Fatalf("CreateProduct: %v", err)
				}
				if _, err := env.DB.ExecContext(context.Background(),
					`INSERT INTO items (id, user_id, product_id) VALUES ('item-multi', 'user-1', 'prod-multi')`); err != nil {
					env.T.Fatalf("create item: %v", err)
				}
				if _, err := env.DB.ExecContext(context.Background(), `
					INSERT INTO item_instances (id, item_id, stock_in_at, expires_at)
					VALUES ('inst-existing', 'item-multi', ?, ?)`,
					now, sql.NullTime{Time: expiresAt, Valid: true}); err != nil {
					env.T.Fatalf("create existing instance: %v", err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/inventory/item-multi/instances",
				body:           `{"expiresAt":"` + expiresAt.Format(time.RFC3339) + `"}`,
				expectedStatus: http.StatusCreated,
			},
			afterRequest: exchanges(httpExchange{
				method:         "GET",
				path:           "/api/inventory/item-multi/instances",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$[0].itemId", value: "item-multi"},
					{path: "$[1].itemId", value: "item-multi"},
				},
			}),
		},
		{
			name: "returns the move id, and undoing that move takes the unit back off the shelf",
			setup: func(env testEnv) {
				if err := env.ProductStore.CreateProduct(context.Background(), product.Product{
					ID: "prod-undo", Name: "Oats", Category: "Grains", UnitOfMeasure: "bag",
				}); err != nil {
					env.T.Fatalf("CreateProduct: %v", err)
				}
				if _, err := env.DB.ExecContext(context.Background(),
					`INSERT INTO items (id, user_id, product_id) VALUES ('item-undo', 'user-1', 'prod-undo')`); err != nil {
					env.T.Fatalf("create item: %v", err)
				}
				if _, err := env.DB.ExecContext(context.Background(), `
					INSERT INTO item_instances (id, item_id, stock_in_at) VALUES ('inst-undo-kept', 'item-undo', ?)`,
					now.Add(-time.Hour)); err != nil {
					env.T.Fatalf("create existing instance: %v", err)
				}
			},
			httpExchange: httpExchange{
				method:         "POST",
				path:           "/api/inventory/item-undo/instances",
				body:           `{}`,
				expectedStatus: http.StatusCreated,
				assertions: []assertion{
					{path: "$.itemId", value: "item-undo"},
				},
			},
			afterRequest: func(env testEnv) {
				var created struct {
					ID     string `json:"id"`
					MoveID string `json:"moveId"`
				}
				body, _ := io.ReadAll(env.Res.Body)
				if err := json.Unmarshal(body, &created); err != nil {
					env.T.Fatal(err)
				}
				if created.MoveID == "" || created.MoveID == created.ID {
					env.T.Fatalf("moveId = %q, want the history move id (instance %q)", created.MoveID, created.ID)
				}
				exchanges(
					httpExchange{
						method:         "GET",
						path:           "/api/inventory/item-undo/instances",
						expectedStatus: http.StatusOK,
						assertions:     []assertion{{path: "$[1].itemId", value: "item-undo"}},
					},
					httpExchange{
						method:         "DELETE",
						path:           "/api/moves/" + created.MoveID,
						expectedStatus: http.StatusOK,
						assertions:     []assertion{{path: "$.onHand", value: float64(1)}},
					},
					httpExchange{
						method:         "GET",
						path:           "/api/inventory/item-undo/instances",
						expectedStatus: http.StatusOK,
						assertions:     []assertion{{path: "$[0].id", value: "inst-undo-kept"}},
						bodyExcludes:   []string{created.ID},
					},
				)(env)
			},
		},
	}

	runHandlerTests(t, tests)
}
