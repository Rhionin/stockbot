package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

func TestDeviceDiagnosticsRetentionAndInvalidBatches(t *testing.T) {
	db, svc, _, owner, house, _ := accountsOwner(t, "Diagnostics", "diagnostics@example.test")
	fixed := time.Now()
	svc.SetClock(func() time.Time { return fixed })
	pair := owner.authed(http.MethodPost, "/api/devices/pair", nil)
	var code auth.PairingCode
	if err := json.Unmarshal(pair.Body.Bytes(), &code); err != nil || pair.Code != http.StatusCreated {
		t.Fatalf("pair: %d %s", pair.Code, pair.Body.String())
	}
	done := owner.anon(http.MethodPost, "/api/devices/pair/complete", map[string]any{
		"code": code.Code, "label": "diagnostics-stick",
		"hub": map[string]string{"kind": "esp32_scanner", "version": "1.0.0", "bootId": "boot-diag"},
	}, app.EntryPublic)
	var device struct {
		DeviceID string `json:"deviceId"`
		Token    string `json:"token"`
	}
	if err := json.Unmarshal(done.Body.Bytes(), &device); err != nil || done.Code != http.StatusCreated {
		t.Fatalf("complete: %d %s", done.Code, done.Body.String())
	}
	headers := map[string]string{"Authorization": "Bearer " + device.Token}
	beat := func(events []auth.DeviceDiagnosticInput) int {
		t.Helper()
		body := map[string]any{"version": "1.0.0", "bootId": "boot-diag", "uptimeS": 1, "queued": 0, "clockSynced": true}
		if events != nil {
			body["diagnostics"] = events
		}
		return owner.call(http.MethodPost, "/api/device/heartbeat", body, app.EntryPublic, headers).Code
	}
	storageCodes := []string{"storage_formatted_blank", "storage_formatted_foreign", "storage_mount_refused", "storage_write_failed", "scan_refused"}
	for start := 0; start < 108; start += 4 {
		events := make([]auth.DeviceDiagnosticInput, 4)
		for i := range events {
			events[i] = auth.DeviceDiagnosticInput{ID: fmt.Sprintf("event-%03d", start+i), BootID: "boot-diag", Code: "scanner_i2c", UptimeS: start + i}
			if offset := 107 - start - i; offset < len(storageCodes) {
				events[i].Code = storageCodes[offset]
			}
		}
		if status := beat(events); status != http.StatusOK {
			t.Fatalf("heartbeat %d: %d", start, status)
		}
	}
	view := owner.authed(http.MethodGet, "/api/devices", nil)
	var result struct {
		Devices []struct {
			ID          string                  `json:"id"`
			Diagnostics []auth.DeviceDiagnostic `json:"diagnostics"`
		} `json:"devices"`
	}
	if err := json.Unmarshal(view.Body.Bytes(), &result); err != nil || view.Code != http.StatusOK {
		t.Fatalf("devices: %d %s", view.Code, view.Body.String())
	}
	var diagnostics []auth.DeviceDiagnostic
	for _, listed := range result.Devices {
		if listed.ID == device.DeviceID {
			diagnostics = listed.Diagnostics
		}
	}
	if len(diagnostics) != 5 {
		t.Fatalf("expected five diagnostics on paired scanner: %s", view.Body.String())
	}
	for i, event := range diagnostics {
		if event.Code != storageCodes[i] {
			t.Fatalf("diagnostic %d: got %q, want %q", i, event.Code, storageCodes[i])
		}
		if event.ID != fmt.Sprintf("event-%03d", 107-i) {
			t.Fatalf("latest event %d: %s", i, event.ID)
		}
	}
	// Total retention is not exposed by the device API, which intentionally returns only five.
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM device_diagnostics WHERE household_id=? AND device_id=?`, house, device.DeviceID).Scan(&count); err != nil || count != 100 {
		t.Fatalf("retained=%d error=%v", count, err)
	}
	valid := auth.DeviceDiagnosticInput{ID: "new-event", BootID: "boot-diag", Code: "reset_usb"}
	for _, events := range [][]auth.DeviceDiagnosticInput{
		{valid, valid, valid, valid, valid},
		{valid, {ID: "bad/id", BootID: "boot-diag", Code: "reset_usb"}},
		{{ID: "negative", BootID: "boot-diag", Code: "reset_usb", UptimeS: -1}},
		{{ID: "private", BootID: "boot-diag", Code: "scan_barcode"}},
	} {
		if status := beat(events); status != http.StatusBadRequest {
			t.Fatalf("invalid batch accepted: %d", status)
		}
	}
	if status := beat(nil); status != http.StatusOK {
		t.Fatalf("old firmware heartbeat: %d", status)
	}
	if status := beat([]auth.DeviceDiagnosticInput{{ID: "event-107", BootID: "boot-diag", Code: "scan_refused", UptimeS: 107}}); status != http.StatusOK {
		t.Fatalf("retry: %d", status)
	}
	after := owner.authed(http.MethodGet, "/api/devices", nil)
	if strings.Count(after.Body.String(), `"id":"event-107"`) != 1 || strings.Contains(after.Body.String(), "new-event") {
		t.Fatalf("duplicate retry or partial invalid batch stored: %s", after.Body.String())
	}
	invite := owner.authed(http.MethodPost, "/api/operator/household-invites", nil)
	var invitation auth.InviteCreated
	if err := json.Unmarshal(invite.Body.Bytes(), &invitation); err != nil || invite.Code != http.StatusCreated {
		t.Fatalf("invite: %d %s", invite.Code, invite.Body.String())
	}
	created := owner.authed(http.MethodPost, "/api/households", map[string]string{"name": "Other household", "inviteCode": invitation.Code})
	var other struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &other); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("household: %d %s", created.Code, created.Body.String())
	}
	switched := owner.authed(http.MethodPost, "/api/auth/session/household", map[string]string{"householdId": other.ID})
	if switched.Code != http.StatusOK {
		t.Fatalf("switch: %d %s", switched.Code, switched.Body.String())
	}
	owner.house = other.ID
	foreign := owner.authed(http.MethodGet, "/api/devices", nil)
	if foreign.Code != http.StatusOK || strings.Contains(foreign.Body.String(), "event-107") || strings.Contains(foreign.Body.String(), device.DeviceID) {
		t.Fatalf("diagnostics escaped household scope: %d %s", foreign.Code, foreign.Body.String())
	}
}
