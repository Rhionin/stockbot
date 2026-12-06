package restock

import (
	"context"
	"testing"
)

func TestSetItemInGroupIsScopedToTheHousehold(t *testing.T) {
	ctx := context.Background()
	targets, db := newTestTargets(t)
	primary := primaryScope(t, db)
	cedarScope(t, db)
	insertProduct(t, db, "prod-beans", "Cut Green Beans")
	for _, stmt := range []string{
		`INSERT INTO items (id, user_id, product_id) VALUES ('item-beans', 'user-1', 'prod-beans')`,
		`INSERT INTO product_groups (id, household_id, user_id, name, name_key, rule) VALUES ('g-cedar', '` + cedarHouseholdID + `', 'user-1', 'Green beans', 'green beans', 'same_as_ran_out')`,
		`INSERT INTO product_group_members (household_id, product_id, group_id) VALUES ('` + cedarHouseholdID + `', 'prod-beans', 'g-cedar')`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	if err := targets.SetItem(ctx, primary, "item-beans", Target{Kind: KindAmount, Value: 2}); err != nil {
		t.Fatalf("another household's group blocked this one: %v", err)
	}
}
