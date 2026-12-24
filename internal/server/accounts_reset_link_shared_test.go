package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/auth"
)

// joinAs invites a new account into the operator's household with role and returns its id.
func joinAs(t *testing.T, inviter *accountsCaller, handler http.Handler, role, name, email string) (*accountsCaller, string) {
	t.Helper()
	inv := inviter.authed(http.MethodPost, "/api/invites", map[string]string{"role": role})
	var created auth.InviteCreated
	if err := json.Unmarshal(inv.Body.Bytes(), &created); err != nil || inv.Code != http.StatusCreated {
		t.Fatalf("invite %d %s", inv.Code, inv.Body.String())
	}
	c := &accountsCaller{t: t, h: handler}
	acc := c.call(http.MethodPost, "/api/invites/accept", map[string]any{
		"code":    created.Code,
		"account": map[string]string{"name": name, "email": email, "password": "correct horse"},
	}, app.EntryPublic, nil)
	var sess auth.SessionView
	if err := json.Unmarshal(acc.Body.Bytes(), &sess); err != nil || acc.Code != http.StatusOK || sess.User == nil {
		t.Fatalf("accept %d %s", acc.Code, acc.Body.String())
	}
	login := c.call(http.MethodPost, "/api/auth/login", map[string]string{"email": email, "password": "correct horse"}, app.EntryPublic, nil)
	if login.Code != http.StatusOK {
		t.Fatalf("login %d %s", login.Code, login.Body.String())
	}
	c.cookie = cookieFrom(t, login, accountsSite(t).SessionCookie().Name)
	c.house = inviter.house
	return c, sess.User.ID
}

func TestAccountsResetLinkRefusesSharedAndOperatorTargets(t *testing.T) {
	db, _, handler, operator, house, operatorID := accountsOwner(t, "Op Q1174", "op-q1174@pantry.test")
	owner, _ := joinAs(t, operator, handler, "owner", "Owner Q1174", "owner-q1174@pantry.test")
	_, shared := joinAs(t, operator, handler, "member", "Shared Q1174", "shared-q1174@pantry.test")
	_, solo := joinAs(t, operator, handler, "member", "Solo Q1174", "solo-q1174@pantry.test")
	_, staleOther := joinAs(t, operator, handler, "member", "Stale Q1174", "stale-q1174@pantry.test")

	now := time.Now().UTC().Format(time.RFC3339)
	addOther := func(id, userID string, deleted bool) {
		if _, err := db.Exec(`INSERT INTO households (id, name, created_at, channel_key, is_primary) VALUES (?, 'Other', ?, ?, 0)`,
			id, now, strings.Repeat(id[:1], 32)); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO memberships (household_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)`, id, userID, now); err != nil {
			t.Fatal(err)
		}
		if deleted {
			if _, err := db.Exec(`UPDATE households SET deleted_at = ? WHERE id = ?`, now, id); err != nil {
				t.Fatal(err)
			}
		}
	}
	addOther("a0000000-0000-4000-8000-000000000001", shared, false)
	addOther("b0000000-0000-4000-8000-000000000002", staleOther, true)

	links := func(user string) int {
		var n int
		if err := db.QueryRow(`SELECT COUNT(*) FROM reset_links WHERE user_id = ?`, user).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	reset := func(c *accountsCaller, user string) (int, string) {
		rec := c.authed(http.MethodPost, "/api/households/"+house+"/members/"+user+"/reset-link", nil)
		return rec.Code, rec.Body.String()
	}

	for name, target := range map[string]string{"shared member": shared, "operator": operatorID} {
		code, body := reset(owner, target)
		if code != http.StatusForbidden || !strings.Contains(body, `"code":"forbidden_role"`) ||
			!strings.Contains(body, "only the server operator can reset their password") {
			t.Fatalf("%s: %d %s", name, code, body)
		}
		if links(target) != 0 {
			t.Fatalf("%s: reset link row was created", name)
		}
	}

	for name, target := range map[string]string{"solo member": solo, "member with deleted other household": staleOther} {
		code, body := reset(owner, target)
		if code != http.StatusCreated || !strings.Contains(body, "/reset/sbr_") {
			t.Fatalf("%s: %d %s", name, code, body)
		}
		if links(target) != 1 {
			t.Fatalf("%s: want one reset link row, got %d", name, links(target))
		}
	}

	if code, body := reset(operator, shared); code != http.StatusCreated || !strings.Contains(body, "/reset/sbr_") {
		t.Fatalf("operator reset of shared member: %d %s", code, body)
	}
}
