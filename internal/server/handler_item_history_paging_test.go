package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"
)

type itemHistoryPage struct {
	Moves []struct {
		ID string `json:"id"`
	} `json:"moves"`
	NextBefore string `json:"nextBefore"`
}

func readItemHistoryPage(t *testing.T, fx *twoHouseholds, h fixtureHousehold, itemID, query string, want int) itemHistoryPage {
	t.Helper()
	body := householdRequest(t, fx, h, http.MethodGet, "/api/items/"+itemID+"/history"+query, "", want)
	var page itemHistoryPage
	if err := json.Unmarshal(body, &page); err != nil {
		t.Fatal(err)
	}
	return page
}

func TestItemHistoryPagesBackToTheOldestMove(t *testing.T) {
	fx := newTwoHouseholds(t)
	const itemID = "item-alder-837-paging"
	seedHouseholdItemPage(t, fx, fx.Alder, itemID, "group-alder-837", "move-alder-837-seed")
	base := time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC)
	const total = 103
	var wantOrder []string
	for i := 0; i < total; i++ {
		// Groups of four share a timestamp and mix directions, so the cursor must break ties.
		at := base.Add(time.Duration(i/4) * time.Hour)
		direction := "in"
		if i%2 == 0 {
			direction = "out"
		}
		id := fmt.Sprintf("move-837-%03d", i)
		if _, err := fx.DB.Exec(`
			INSERT INTO stock_moves (id, item_id, product_id, direction, quantity, at, source, household_id)
			VALUES (?, ?, ?, ?, 1, ?, 'manual', ?)`, id, itemID, fx.Alder.ProductID, direction, at, fx.Alder.ID); err != nil {
			t.Fatal(err)
		}
	}

	first := readItemHistoryPage(t, fx, fx.Alder, itemID, "", http.StatusOK)
	if len(first.Moves) != 40 || first.NextBefore == "" {
		t.Fatalf("first page = %d moves, nextBefore %q", len(first.Moves), first.NextBefore)
	}
	for _, m := range first.Moves {
		wantOrder = append(wantOrder, m.ID)
	}
	cursor := first.NextBefore
	for pages := 0; cursor != ""; pages++ {
		if pages > 5 {
			t.Fatal("paging did not end")
		}
		page := readItemHistoryPage(t, fx, fx.Alder, itemID, "?before="+url.QueryEscape(cursor), http.StatusOK)
		for _, m := range page.Moves {
			wantOrder = append(wantOrder, m.ID)
		}
		cursor = page.NextBefore
	}

	seen := map[string]bool{}
	for _, id := range wantOrder {
		if seen[id] {
			t.Fatalf("move %s listed twice", id)
		}
		seen[id] = true
	}
	// The seed move plus the generated ones, each exactly once.
	if len(wantOrder) != total+1 {
		t.Fatalf("paged %d moves, want %d", len(wantOrder), total+1)
	}
	// Paging in 40s must give the same order as one big page.
	whole := readItemHistoryPage(t, fx, fx.Alder, itemID, "?limit=100", http.StatusOK)
	for i, m := range whole.Moves {
		if m.ID != wantOrder[i] {
			t.Fatalf("move %d = %s, paged order has %s", i, m.ID, wantOrder[i])
		}
	}
}

func TestItemHistoryPagingRefusals(t *testing.T) {
	fx := newTwoHouseholds(t)
	const itemID = "item-alder-837-refuse"
	seedHouseholdItemPage(t, fx, fx.Alder, itemID, "group-alder-837-r", "move-alder-837-r")
	seedHouseholdItemPage(t, fx, fx.Birch, "item-birch-837-refuse", "group-birch-837-r", "move-birch-837-r")
	base := time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC)
	for i := 0; i < 45; i++ {
		if _, err := fx.DB.Exec(`
			INSERT INTO stock_moves (id, item_id, product_id, direction, quantity, at, source, household_id)
			VALUES (?, ?, ?, 'in', 1, ?, 'manual', ?)`, fmt.Sprintf("move-837-r-%02d", i), itemID, fx.Alder.ProductID, base.Add(time.Duration(i)*time.Minute), fx.Alder.ID); err != nil {
			t.Fatal(err)
		}
	}
	first := readItemHistoryPage(t, fx, fx.Alder, itemID, "", http.StatusOK)
	if first.NextBefore == "" {
		t.Fatal("expected a cursor")
	}
	readItemHistoryPage(t, fx, fx.Alder, itemID, "?before=not-a-cursor", http.StatusBadRequest)
	readItemHistoryPage(t, fx, fx.Alder, itemID, "?limit=0", http.StatusBadRequest)
	readItemHistoryPage(t, fx, fx.Alder, itemID, "?limit=101", http.StatusBadRequest)
	// Another household's item stays hidden even with a valid cursor.
	readItemHistoryPage(t, fx, fx.Birch, itemID, "?before="+url.QueryEscape(first.NextBefore), http.StatusNotFound)
}
