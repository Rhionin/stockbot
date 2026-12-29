package server

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

func TestDeviceListShowsDirectScannerOnlyWhenAttached(t *testing.T) {
	for _, tc := range []struct {
		name       string
		attached   bool
		wantDirect bool
	}{
		{name: "listener running", attached: true, wantDirect: true},
		{name: "no listener", attached: false, wantDirect: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := openMigratedDB(t, filepath.Join(t.TempDir(), "pantry.db"))
			setupDir := t.TempDir()
			svc := auth.NewService(db, setupDir)
			svc.SetDirectScanner(func() bool { return tc.attached })
			site := accountsSite(t)
			handler, _ := setupOnDB(t, db, nil, WithAccounts(svc, site))
			c := &accountsCaller{t: t, h: handler}

			c.call(http.MethodGet, "/setup", nil, app.EntryPublic, nil)
			code, err := auth.ReadSetupCode(setupDir)
			if err != nil {
				t.Fatal(err)
			}
			if rec := c.call(http.MethodPost, "/setup", map[string]string{
				"setupCode": code, "name": "Nia North", "email": "nia@example.test", "password": "correct horse",
			}, app.EntryPublic, nil); rec.Code != http.StatusOK {
				t.Fatalf("setup %d %s", rec.Code, rec.Body.String())
			}
			login := c.call(http.MethodPost, "/api/auth/login", map[string]string{
				"email": "nia@example.test", "password": "correct horse",
			}, app.EntryPublic, map[string]string{"X-Stockbot-Client": "expo/1.2.3"})
			var session auth.SessionView
			if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil || session.ActiveHouseholdID == nil {
				t.Fatalf("login %d %s", login.Code, login.Body.String())
			}
			c.cookie = cookieFrom(t, login, site.SessionCookie().Name)
			c.house = *session.ActiveHouseholdID

			var directRows int
			if err := db.QueryRow(`SELECT COUNT(*) FROM devices WHERE kind = 'direct' AND household_id = ?`, c.house).Scan(&directRows); err != nil || directRows != 1 {
				t.Fatalf("direct device must exist in the database so the filter is what hides it: rows=%d err=%v", directRows, err)
			}
			if _, err := db.Exec(`INSERT INTO devices (id, household_id, kind, label, created_at) VALUES ('hub-1', ?, 'pi_hub', 'Hub', '2026-01-01T00:00:00Z')`, c.house); err != nil {
				t.Fatal(err)
			}

			rec := c.authed(http.MethodGet, "/api/devices", nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("devices %d %s", rec.Code, rec.Body.String())
			}
			var body struct {
				Devices []struct {
					ID     string `json:"id"`
					Kind   string `json:"kind"`
					Online bool   `json:"online"`
				} `json:"devices"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			var hub, direct, directOnline bool
			for _, d := range body.Devices {
				switch {
				case d.ID == "hub-1":
					hub = true
				case d.Kind == "direct":
					direct, directOnline = true, d.Online
				}
			}
			if !hub {
				t.Fatalf("hub missing from %s", rec.Body.String())
			}
			if direct != tc.wantDirect || (tc.wantDirect && !directOnline) {
				t.Fatalf("direct listed=%v online=%v, want listed=%v online=%v: %s", direct, directOnline, tc.wantDirect, tc.wantDirect, rec.Body.String())
			}
		})
	}
}
