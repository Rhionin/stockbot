package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

// Test633ForeignExportJobReturnsNotFound pins that Birch's owner cannot read or
// download a real export job that belongs to Alder, and that no
// export.downloaded audit row is written.
func Test633ForeignExportJobReturnsNotFound(t *testing.T) {
	db, _, handler, alderOwner, alderHouse, alderUserID := accountsOwner(t, "Alder Owner Q633", "alder-owner-q633@pantry.test")
	const alderPantry = "alder-pantry-q633"
	const birchPantry = "birch-pantry-q633"
	const alderTyped = "alder-typed-q633"

	if rec := alderOwner.authed(http.MethodPatch, "/api/households/"+alderHouse, map[string]string{"name": alderPantry}); rec.Code != http.StatusOK {
		t.Fatalf("rename alder %d %s", rec.Code, rec.Body.String())
	}

	start := alderOwner.authed(http.MethodPost, "/api/operator/household-invites", nil)
	var startInvite auth.InviteCreated
	if err := json.Unmarshal(start.Body.Bytes(), &startInvite); err != nil || start.Code != http.StatusCreated {
		t.Fatalf("operator invite %d %s", start.Code, start.Body.String())
	}

	birchOnly := &accountsCaller{t: t, h: handler}
	birchAccept := birchOnly.call(http.MethodPost, "/api/invites/accept", map[string]any{
		"code": startInvite.Code,
		"account": map[string]string{
			"name": "Birch Owner Q633", "email": "birch-owner-q633@pantry.test", "password": "correct horse",
		},
		"household": map[string]string{"name": birchPantry},
	}, app.EntryPublic, nil)
	if birchAccept.Code != http.StatusOK {
		t.Fatalf("birch accept %d %s", birchAccept.Code, birchAccept.Body.String())
	}
	var birchSession auth.SessionView
	if err := json.Unmarshal(birchAccept.Body.Bytes(), &birchSession); err != nil || birchSession.User == nil || birchSession.ActiveHouseholdID == nil {
		t.Fatal(birchAccept.Body.String())
	}
	birchOwner := &accountsCaller{
		t: t, h: handler,
		cookie: cookieFrom(t, birchAccept, accountsSite(t).SessionCookie().Name),
		house:  *birchSession.ActiveHouseholdID,
	}

	var alderMembers int
	if err := db.QueryRow(`SELECT COUNT(*) FROM memberships WHERE household_id = ? AND user_id = ?`, alderHouse, birchSession.User.ID).Scan(&alderMembers); err != nil {
		t.Fatal(err)
	}
	if alderMembers != 0 {
		t.Fatalf("birch owner is a member of alder (%d rows)", alderMembers)
	}

	execSQL(t, db, `INSERT INTO products (id, name) VALUES ('p-alder-q633', 'alder-catalog-q633'), ('p-birch-q633', 'birch-catalog-q633')`)
	execSQL(t, db, `INSERT INTO household_product_overrides (household_id, product_id, display_name, updated_at) VALUES (?, 'p-alder-q633', ?, '2026-01-01T00:00:00Z')`, alderHouse, alderTyped)
	execSQL(t, db, `INSERT INTO items (id, user_id, product_id, household_id) VALUES ('i-alder-q633', ?, 'p-alder-q633', ?)`, alderUserID, alderHouse)
	execSQL(t, db, `INSERT INTO shopping_list_items (id, user_id, item_id, quantity, source, household_id) VALUES ('shop-alder-q633', ?, 'i-alder-q633', 3, 'manual', ?)`, alderUserID, alderHouse)

	createdJob := alderOwner.authed(http.MethodPost, "/api/export", map[string]any{})
	if createdJob.Code != http.StatusAccepted || !strings.Contains(createdJob.Body.String(), `"status":"ready"`) {
		t.Fatalf("alder create export %d %s", createdJob.Code, createdJob.Body.String())
	}
	var job struct {
		JobID string `json:"jobId"`
	}
	if err := json.Unmarshal(createdJob.Body.Bytes(), &job); err != nil || job.JobID == "" {
		t.Fatal(createdJob.Body.String())
	}

	status := alderOwner.authed(http.MethodGet, "/api/export/"+job.JobID, nil)
	if status.Code != http.StatusOK || !strings.Contains(status.Body.String(), `"/api/export/`+job.JobID+`/stockbot-export.json"`) {
		t.Fatalf("alder export status %d %s", status.Code, status.Body.String())
	}
	jsonRec := alderOwner.authed(http.MethodGet, "/api/export/"+job.JobID+"/stockbot-export.json", nil)
	if jsonRec.Code != http.StatusOK || !strings.Contains(jsonRec.Body.String(), alderPantry) || !strings.Contains(jsonRec.Body.String(), alderTyped) {
		t.Fatalf("alder export json %d %s", jsonRec.Code, jsonRec.Body.String())
	}

	leakNeedles := []string{alderPantry, alderTyped, "alder-catalog-q633"}
	routes := []struct {
		name string
		path string
	}{
		{"GET_export_status", "/api/export/" + job.JobID},
		{"GET_export_download", "/api/export/" + job.JobID + "/download"},
		{"GET_export_json", "/api/export/" + job.JobID + "/stockbot-export.json"},
		{"GET_export_items_csv", "/api/export/" + job.JobID + "/items.csv"},
		{"GET_export_shopping_csv", "/api/export/" + job.JobID + "/shopping-list.csv"},
		{"GET_household_exports_download", "/api/household/exports/" + job.JobID + "/download"},
	}

	for _, route := range routes {
		t.Run(route.name, func(t *testing.T) {
			auditsBefore := auditCount(t, db, "export.downloaded")
			rec := birchOwner.authed(http.MethodGet, route.path, nil)
			body := rec.Body.String()
			if rec.Code == http.StatusOK {
				t.Fatalf("%s returned 200 with body %s", route.path, snippet([]byte(body)))
			}
			if rec.Code == http.StatusForbidden || strings.Contains(body, `"code":"forbidden_role"`) {
				t.Fatalf("%s returned forbidden (want not_found): %d %s", route.path, rec.Code, snippet([]byte(body)))
			}
			if rec.Code != http.StatusNotFound || !strings.Contains(body, `"code":"not_found"`) {
				t.Fatalf("%s = %d %s", route.path, rec.Code, snippet([]byte(body)))
			}
			for _, needle := range leakNeedles {
				if strings.Contains(body, needle) {
					t.Fatalf("%s body leaked %q: %s", route.path, needle, snippet([]byte(body)))
				}
			}
			if auditsBefore != auditCount(t, db, "export.downloaded") {
				t.Fatalf("%s wrote export.downloaded audit", route.path)
			}
		})
	}
}
