package server

import (
	"context"
	"testing"

	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
	"github.com/Rhionin/stockbot/internal/supply"
)

func TestBatchOffListPropagatesNameLookupErrors(t *testing.T) {
	t.Run("group_names", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		_ = handler
		scope := primaryScope(t, env.DB)
		if err := env.DB.Close(); err != nil {
			t.Fatal(err)
		}
		groupID := "grp-offlist-err"
		key := shopping.GroupLineKey(groupID)
		planViews := map[string]supply.LinePlanView{
			key: {GroupID: groupID, ItemID: "item-g"},
		}
		_, err := listmodel.OffListGroupNames(context.Background(), env.DB, scope, planViews)
		if err == nil {
			t.Fatal("expected group name lookup error")
		}
	})
	t.Run("product_names", func(t *testing.T) {
		handler, env := setupTestWithDB(t)
		_ = handler
		scope := primaryScope(t, env.DB)
		if err := env.DB.Close(); err != nil {
			t.Fatal(err)
		}
		const itemID = "item-offlist-err"
		key := shopping.ItemLineKey(itemID)
		planViews := map[string]supply.LinePlanView{
			key: {ProductID: "prod-offlist-err", ItemID: itemID},
		}
		_, err := listmodel.OffListProductNames(context.Background(), env.DB, scope, planViews)
		if err == nil {
			t.Fatal("expected product name lookup error")
		}
	})
}
