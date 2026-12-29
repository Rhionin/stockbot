package server

import (
	"context"
	"time"

	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type shoppingPlanWriter interface {
	shoppingListReader
	SavePlannedLines(ctx context.Context, scope tenant.Scope, lines []shopping.PlannedLine, members []shopping.ShelfMember) error
}

// stageShoppingPlan snapshots the current supply plan into the staged cart.
// A later read or send uses those rows, including quantities the owner changed.
func stageShoppingPlan(ctx context.Context, scope tenant.Scope, pantry pantryLister, list shoppingPlanWriter, supplySvc *supply.Service, now time.Time) (shoppingProvision, error) {
	if err := scope.Require(); err != nil {
		return shoppingProvision{}, err
	}
	snap, err := listmodel.LoadSnapshot(ctx, scope, pantry, list)
	if err != nil {
		return shoppingProvision{}, err
	}
	if supplySvc == nil {
		return snap, nil
	}
	planned, err := supplySvc.Plan(ctx, scope, now)
	if err != nil {
		return shoppingProvision{}, err
	}
	groupOf := map[string]string{}
	if lookup, ok := list.(interface {
		ItemGroups(ctx context.Context, scope tenant.Scope) (map[string]string, error)
	}); ok {
		groupOf, err = lookup.ItemGroups(ctx, scope)
		if err != nil {
			return shoppingProvision{}, err
		}
	}
	if err := list.SavePlannedLines(ctx, scope, plannedLines(planned, snap.Items), shelfMembers(snap.Items, groupOf)); err != nil {
		return shoppingProvision{}, err
	}
	rows, err := list.ListUnpurchased(ctx, scope)
	if err != nil {
		return shoppingProvision{}, err
	}
	snap.Rows = rows
	return snap, nil
}

func plannedLines(lines []supply.Line, items []inventory.Item) []shopping.PlannedLine {
	byProduct := map[string]inventory.Item{}
	for _, item := range items {
		byProduct[item.ProductID] = item
	}
	out := make([]shopping.PlannedLine, 0, len(lines))
	for _, line := range lines {
		item, ok := byProduct[string(line.Product)]
		if !ok {
			continue
		}
		out = append(out, shopping.PlannedLine{
			ProductID: string(line.Product),
			ItemID:    item.ID,
			GroupKey:  line.GroupID,
			Quantity:  int(line.Buy),
			Note:      line.Note,
			Manual:    line.Source == supply.SourceManual,
		})
	}
	return out
}

func shelfMembers(items []inventory.Item, groupOf map[string]string) []shopping.ShelfMember {
	members := make([]shopping.ShelfMember, 0, len(items))
	for _, item := range items {
		members = append(members, shopping.ShelfMember{ItemID: item.ID, GroupKey: groupOf[item.ID]})
	}
	return members
}

func itemName(needs []shopping.ReplenishmentItem, itemID string) string {
	for _, item := range needs {
		if item.ItemID == itemID {
			return item.Name
		}
	}
	return ""
}

func supplyPlanSnapshot(supplySvc *supply.Service, pantry pantryLister, list *shopping.Store) shopping.PlanSnapshot {
	return func(ctx context.Context, scope tenant.Scope, now time.Time) ([]shopping.PlannedLine, []shopping.ShelfMember, error) {
		if supplySvc == nil {
			return nil, nil, nil
		}
		lines, err := supplySvc.Plan(ctx, scope, now)
		if err != nil {
			return nil, nil, err
		}
		items, err := pantry.ListItems(ctx, scope)
		if err != nil {
			return nil, nil, err
		}
		groupOf := map[string]string{}
		if list != nil {
			groupOf, err = list.ItemGroups(ctx, scope)
			if err != nil {
				return nil, nil, err
			}
		}
		return plannedLines(lines, items), shelfMembers(items, groupOf), nil
	}
}
