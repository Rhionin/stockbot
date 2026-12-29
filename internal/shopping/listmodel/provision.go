package listmodel

import (
	"context"

	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/tenant"
)

// Provision is the list after the supply snapshot has been written.
type Provision struct {
	Items  []inventory.Item
	Counts map[string]int
	Rows   []shopping.ShoppingListItem
	Needs  []shopping.ReplenishmentItem
	Deals  []shopping.Deal
}

type ListReader interface {
	ListManualItems(ctx context.Context, scope tenant.Scope) ([]shopping.ShoppingListItem, error)
	ListUnpurchased(ctx context.Context, scope tenant.Scope) ([]shopping.ShoppingListItem, error)
	ListDeals(ctx context.Context, scope tenant.Scope) ([]shopping.Deal, error)
}

type PantryLister interface {
	ListItems(ctx context.Context, scope tenant.Scope) ([]inventory.Item, error)
	ListItemInstances(ctx context.Context, scope tenant.Scope, itemID string) ([]inventory.ItemInstance, error)
}

// LoadSnapshot reads the staged cart. It does not recompute the supply plan.
func LoadSnapshot(ctx context.Context, scope tenant.Scope, pantry PantryLister, list ListReader) (Provision, error) {
	if err := scope.Require(); err != nil {
		return Provision{}, err
	}
	items, err := pantry.ListItems(ctx, scope)
	if err != nil {
		return Provision{}, err
	}
	deals, err := list.ListDeals(ctx, scope)
	if err != nil {
		return Provision{}, err
	}
	counts, err := batchInstanceCounts(ctx, scope, pantry, items)
	if err != nil {
		return Provision{}, err
	}
	rows, err := list.ListUnpurchased(ctx, scope)
	if err != nil {
		return Provision{}, err
	}
	return Provision{
		Items:  items,
		Counts: counts,
		Rows:   rows,
		Needs:  replenishmentNeeds(items, counts),
		Deals:  deals,
	}, nil
}

func productNameUnit(item inventory.Item) (string, string) {
	if item.Product == nil {
		return "", ""
	}
	return item.Product.Name, item.Product.UnitOfMeasure
}

func replenishmentNeeds(items []inventory.Item, counts map[string]int) []shopping.ReplenishmentItem {
	needs := make([]shopping.ReplenishmentItem, 0, len(items))
	for _, item := range items {
		name, unit := productNameUnit(item)
		needs = append(needs, shopping.ReplenishmentItem{
			ItemID:        item.ID,
			Name:          name,
			UnitOfMeasure: unit,
			CurrentCount:  counts[item.ID],
		})
	}
	return needs
}

type instanceCountBatch interface {
	CountActiveInstances(ctx context.Context, scope tenant.Scope) (map[string]int, error)
}

func batchInstanceCounts(ctx context.Context, scope tenant.Scope, pantry PantryLister, items []inventory.Item) (map[string]int, error) {
	if batch, ok := pantry.(instanceCountBatch); ok {
		all, err := batch.CountActiveInstances(ctx, scope)
		if err != nil {
			return nil, err
		}
		counts := make(map[string]int, len(items))
		for _, item := range items {
			counts[item.ID] = all[item.ID]
		}
		return counts, nil
	}
	return loadInstanceCounts(ctx, scope, pantry.ListItemInstances, items)
}

func loadInstanceCounts(ctx context.Context, scope tenant.Scope, list func(context.Context, tenant.Scope, string) ([]inventory.ItemInstance, error), items []inventory.Item) (map[string]int, error) {
	counts := make(map[string]int, len(items))
	for _, item := range items {
		instances, err := list(ctx, scope, item.ID)
		if err != nil {
			return nil, err
		}
		counts[item.ID] = len(instances)
	}
	return counts, nil
}
