# Go guidelines (`internal/`)

Read with the root `AGENTS.md`, which covers testing in general, negative-path locks and code style.

## API tests first

Prefer API tests using the apitest framework in `internal/server/`. These exercise behavior from the customer's perspective and often eliminate the need for lower-level unit tests. Write unit tests only when API tests are insufficient (e.g., testing internal algorithms, edge cases in pure functions).

Handler tests use a declarative table-driven framework with HTTP exchanges. Use `afterRequest: exchanges()` to verify behavior through subsequent HTTP requests rather than direct database queries. Test the HTTP contract, not implementation details. Direct DB queries in `afterRequest` are only acceptable when the data being verified is not exposed through any API endpoint.

## Handler test framework

Handler tests use `handlerTestCase` and `runHandlerTests` (defined in `test_runner_test.go`). Do not introduce separate test case types.

The `setup` and `afterRequest` callbacks both receive a `testEnv` struct:

```go
type testEnv struct {
    T             *testing.T
    DB            *sql.DB
    ProductStore  *product.Catalog
    OpenFoodFacts *fakeOpenFoodFacts
    Res           *http.Response // populated only inside afterRequest callbacks
}
```

The `testEnv.DB` is the **same connection** the handler under test uses, so rows inserted in `setup` are immediately visible to the handler.

```go
handlerTestCase{
    name: "example",
    setup: func(env testEnv) {
        // seed state — env.DB, env.ProductStore, env.T all available
    },
    httpExchange: httpExchange{...},
    afterRequest: exchanges(
        httpExchange{...}, // verify state through HTTP, not DB queries
    ),
}
```

Use `exchanges()` for `afterRequest` whenever the effect is observable via the HTTP API. Direct DB queries are a last resort for internal state that no endpoint exposes (e.g. timestamp precision checks).

## Database Setup in Tests

Use `app.RunMigrations(conn)` to initialize test databases—never duplicate the schema inline. In a test binary, `RunMigrations` on an empty `:memory:` database loads one shared, fully migrated copy instead of replaying every migration (`internal/app/migrate_clone.go`), so every such database has the same primary household id. File databases, partial runs (`RunMigrationsThrough`) and tests that replace a migration hook still replay for real, except that in `internal/server` `openMigratedDB` starts a new file database as a copy of one migrated file, so open file databases there with `openMigratedDB` rather than replaying migrations yourself. That matters most under `go test -race`, where each replay costs about ten times as much. The `newTestPantry` helper in `internal/inventory/inventory_test.go` is the canonical pattern for the inventory package. Other packages follow the same convention (see `newTestCatalog` in `internal/product/product_test.go`, `newTestQueue` in `internal/scan/scan_test.go`, `newTestConsumptionLog` in `internal/consumption/consumption_test.go`).

## Streaming responses in tests

When a goroutine serves a handler (the event stream) while the test polls its output, record it with `newStreamRecorder()` (`internal/server/stream_recorder_test.go`) and read `Body()` and `Status()`. `httptest.ResponseRecorder` is not safe for that: polling its `Body` or `Code` while the handler writes is a data race. Check a change with `go test -race -shuffle=on ./internal/server`.

## Naming

Data-access types are named for *what* they store, not *how* they store it — never `Repo` or generic `Store`. Each feature package has exactly one data-access type, named after its domain concept:

| Package      | Type              | Constructor           |
|---------------|--------------------|------------------------|
| `product`     | `Catalog`          | `NewCatalog`           |
| `inventory`   | `Pantry`           | `NewPantry`            |
| `scan`        | `Queue`            | `NewQueue`             |
| `consumption` | `Log`              | `NewLog`               |
| `shopping`    | `Store`            | `NewStore`             |

`shopping.Store` is acceptable because it's namespaced by the `shopping` package (there's no ambiguity about what it stores) and that package has only one data-access type. Outside its own package, or in a handler struct field, disambiguate by what it holds — e.g. a handler depending on the shopping store names the field `ShoppingList`, not `Store`. Local variables follow the same rule: `catalog`, `pantry`, `scanQueue`, `consumptionLog`, `shoppingList` — never `repo` or generic `store`.
