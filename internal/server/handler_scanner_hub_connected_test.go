package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

func TestScannerConfigConnectedWhenHouseholdHubIsOnline(t *testing.T) {
	fresh := time.Now().UTC().Format(time.RFC3339Nano)
	for _, tc := range []struct {
		name      string
		otherHome bool
		revoked   bool
		want      bool
	}{
		{name: "hub online in this household", want: true},
		{name: "hub online only in another household", otherHome: true, want: false},
		{name: "revoked hub with fresh heartbeat", revoked: true, want: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, _, _, owner, house, _ := accountsOwner(t, "Nia North", "nia@pantry.test")
			hubHouse := house
			if tc.otherHome {
				hubHouse = seedSecondHousehold(t, db, owner, "house-other")
			}
			revokedAt := any(nil)
			if tc.revoked {
				revokedAt = fresh
			}
			if _, err := db.Exec(`INSERT INTO devices (id, household_id, kind, label, created_at, last_seen_at, revoked_at)
				VALUES ('hub-1', ?, 'pi_hub', 'Pantry Pi', '2026-01-01T00:00:00Z', ?, ?)`, hubHouse, fresh, revokedAt); err != nil {
				t.Fatal(err)
			}
			rec := owner.authed(http.MethodGet, "/api/scanner/config", nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("config %d %s", rec.Code, rec.Body.String())
			}
			var body struct {
				Connected bool `json:"connected"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body.Connected != tc.want {
				t.Fatalf("connected = %v, want %v: %s", body.Connected, tc.want, rec.Body.String())
			}
		})
	}
}
