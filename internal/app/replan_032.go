package app

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"time"
)

const replan032Key = "list_replan_032"

// HouseholdListPlanner refills one household's shopping list.
type HouseholdListPlanner func(ctx context.Context, householdID string, now time.Time) error

// ReplanAfterGroupGoals refills each household's list once after migration
// 032, so a grouped product planned on its own before the move to one goal
// per group leaves the list at the first start. A household whose refill
// fails is tried again at the next start.
func ReplanAfterGroupGoals(ctx context.Context, db *sql.DB, now time.Time, plan HouseholdListPlanner) error {
	rows, err := db.QueryContext(ctx, `
		SELECT h.id FROM households h
		WHERE h.deleted_at IS NULL
		  AND NOT EXISTS (SELECT 1 FROM household_settings s WHERE s.household_id = h.id AND s.key = ?)
		ORDER BY h.id`, replan032Key)
	if err != nil {
		return fmt.Errorf("could not read households to refresh: %w", err)
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return fmt.Errorf("could not read households to refresh: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("could not read households to refresh: %w", err)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("could not read households to refresh: %w", err)
	}
	for _, id := range ids {
		if err := plan(ctx, id, now); err != nil {
			slog.Warn("list refresh after group goals failed", "household", id, "error", err)
			continue
		}
		if _, err := db.ExecContext(ctx, `
			INSERT INTO household_settings (household_id, key, value) VALUES (?, ?, ?)
			ON CONFLICT (household_id, key) DO NOTHING`,
			id, replan032Key, now.UTC().Format(time.RFC3339)); err != nil {
			return fmt.Errorf("could not record the list refresh: %w", err)
		}
	}
	return nil
}
