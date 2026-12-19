package server

import (
	"net/http"
	"testing"
)

func seedMemberFacts(env testEnv) {
	mustGroupProductWithItem(env, "p1", "Alpha")
	mustGroupProductWithItem(env, "p2", "Beta")
	mustGroupProductWithItem(env, "other", "Other")
	insertGroup(env, "group-a", "Beans")
	insertMember(env, "group-a", "p1")
	insertMember(env, "group-a", "p2")
	mustExec(env, `INSERT INTO item_instances (id, item_id, stock_in_at) VALUES
		('a1', 'item-p1', '2026-01-01T00:00:00Z'),
		('a2', 'item-p1', '2026-01-02T00:00:00Z'),
		('b1', 'item-p2', '2026-01-03T00:00:00Z'),
		('o1', 'item-other', '2026-01-04T00:00:00Z'),
		('o2', 'item-other', '2026-01-04T00:00:00Z'),
		('o3', 'item-other', '2026-01-04T00:00:00Z'),
		('o4', 'item-other', '2026-01-04T00:00:00Z'),
		('o5', 'item-other', '2026-01-04T00:00:00Z')`)
	mustExec(env, `INSERT INTO item_instances (id, item_id, stock_in_at, removed_at) VALUES
		('a3', 'item-p1', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'),
		('b2', 'item-p2', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z')`)
	mustExec(env, `INSERT INTO consumption_events (id, item_id, consumed_at) VALUES
		('c1', 'item-p1', '2026-03-01T00:00:00Z'),
		('c2', 'item-p1', '2026-02-01T00:00:00Z'),
		('c3', 'item-other', '2026-06-01T00:00:00Z')`)
	mustExec(env, `INSERT INTO stock_in_events (id, product_id, at) VALUES
		(1, 'p1', '2026-01-02T00:00:00Z'),
		(2, 'p1', '2026-01-01T00:00:00Z'),
		(3, 'other', '2026-07-01T00:00:00Z')`)
	mustExec(env, `INSERT INTO item_targets (household_id, item_id, kind, value) VALUES
		((SELECT id FROM households WHERE is_primary = 1), 'item-p2', 'amount', 0),
		((SELECT id FROM households WHERE is_primary = 1), 'item-other', 'amount', 0)`)
}

func TestGroupMemberFactsComeFromEachMembersOwnRows(t *testing.T) {
	runHandlerTests(t, []handlerTestCase{
		{
			name:  "group read",
			setup: seedMemberFacts,
			httpExchange: httpExchange{
				method:         http.MethodGet,
				path:           "/api/groups/group-a",
				expectedStatus: http.StatusOK,
				assertions: []assertion{
					{path: "$.members[0].productId", value: "p1"},
					{path: "$.members[0].onHand", value: float64(2)},
					{path: "$.members[0].itemId", value: "item-p1"},
					{path: "$.members[0].lastConsumedAt", value: "2026-03-01T00:00:00Z"},
					{path: "$.members[0].lastStockedAt", value: "2026-01-02T00:00:00Z"},
					{path: "$.members[0].noRestock", absent: true},
					{path: "$.members[1].productId", value: "p2"},
					{path: "$.members[1].onHand", value: float64(1)},
					{path: "$.members[1].itemId", value: "item-p2"},
					{path: "$.members[1].lastConsumedAt", absent: true},
					{path: "$.members[1].lastStockedAt", absent: true},
					{path: "$.members[1].noRestock", value: true},
				},
			},
		},
		{
			name:  "inventory group summary",
			setup: seedMemberFacts,
			httpExchange: httpExchange{
				method:         http.MethodGet,
				path:           "/api/inventory",
				expectedStatus: http.StatusOK,
				bodyContains: []string{
					`"onHand":3`,
					`{"productId":"p1","name":"Alpha","onHand":2,"itemId":"item-p1"`,
					`{"productId":"p2","name":"Beta","onHand":1,"itemId":"item-p2"`,
				},
			},
		},
	})
}
