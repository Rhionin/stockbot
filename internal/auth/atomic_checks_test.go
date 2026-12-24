package auth

import (
	"context"
	"testing"
)

type raceFixture struct {
	ctx   context.Context
	svc   *Service
	dir   string
	owner string
	house string
}

func newRaceFixture(t *testing.T) raceFixture {
	t.Helper()
	db := openAuthDB(t)
	dir := t.TempDir()
	svc := NewService(db, dir)
	ctx := context.Background()
	if err := svc.Boot(ctx); err != nil {
		t.Fatal(err)
	}
	code, err := ReadSetupCode(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RedeemSetup(ctx, code, "Ada Owner", "ada@pantry.test", "old password 1", ""); err != nil {
		t.Fatal(err)
	}
	acct, err := svc.Authenticate(ctx, "ada@pantry.test", "old password 1")
	if err != nil {
		t.Fatal(err)
	}
	var house string
	if err := db.QueryRow(`SELECT id FROM households WHERE is_primary = 1`).Scan(&house); err != nil {
		t.Fatal(err)
	}
	return raceFixture{ctx: ctx, svc: svc, dir: dir, owner: acct.ID, house: house}
}

func (f raceFixture) addUser(t *testing.T, name, role string) string {
	t.Helper()
	hash, err := HashPassword(f.ctx, "old password 1")
	if err != nil {
		t.Fatal(err)
	}
	id := newID()
	mustExec(t, f.svc.db, `
		INSERT INTO users (id, name, email_norm, pw_hash, idp, operator, created_at)
		VALUES (?, ?, ?, ?, 'local', 0, ?)`, id, name, name+"@pantry.test", hash, stamp(f.svc.clock()))
	mustExec(t, f.svc.db, `
		INSERT INTO memberships (household_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`,
		f.house, id, role, stamp(f.svc.clock()))
	return id
}

func (f raceFixture) role(t *testing.T, user string) string {
	t.Helper()
	var role string
	if err := f.svc.db.QueryRow(`SELECT role FROM memberships WHERE household_id = ? AND user_id = ?`, f.house, user).Scan(&role); err != nil {
		return ""
	}
	return role
}

func (f raceFixture) liveSessions(t *testing.T, user string) int {
	t.Helper()
	var n int
	if err := f.svc.db.QueryRow(`SELECT COUNT(*) FROM sessions WHERE user_id = ? AND revoked_at IS NULL`, user).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestLoginRefusedWhenResetLandsAfterPasswordCheck(t *testing.T) {
	f := newRaceFixture(t)
	bea := f.addUser(t, "bea", "member")
	link, err := f.svc.CreateResetLink(f.ctx, f.owner, f.house, bea, false)
	if err != nil {
		t.Fatal(err)
	}
	f.svc.raceHook = func(step string) {
		f.svc.raceHook = nil
		if _, err := f.svc.ResetPassword(f.ctx, link.Code, "new password 2", "bearer"); err != nil {
			t.Fatal(err)
		}
	}
	_, err = f.svc.LoginAccount(f.ctx, "bea@pantry.test", "old password 1", "bearer")
	expectCode(t, err, CodeUnauthorized)
	// Only the reset's own session exists; the raced login left none.
	if n := f.liveSessions(t, bea); n != 1 {
		t.Fatalf("live sessions %d, want only the reset's", n)
	}
	if _, err := f.svc.LoginAccount(f.ctx, "bea@pantry.test", "old password 1", "bearer"); err == nil {
		t.Fatal("old password still logs in")
	}
	if _, err := f.svc.LoginAccount(f.ctx, "bea@pantry.test", "new password 2", "bearer"); err != nil {
		t.Fatalf("new password login: %v", err)
	}
}

func TestLoginRefusedWhenOperatorRecoveryLandsAfterPasswordCheck(t *testing.T) {
	f := newRaceFixture(t)
	if err := f.svc.AdminIssue(f.ctx, true); err != nil {
		t.Fatal(err)
	}
	code, err := ReadSetupCode(f.dir)
	if err != nil {
		t.Fatal(err)
	}
	f.svc.raceHook = func(step string) {
		f.svc.raceHook = nil
		if err := f.svc.RedeemSetup(f.ctx, code, "", "ada@pantry.test", "", "new password 2"); err != nil {
			t.Fatal(err)
		}
	}
	_, err = f.svc.LoginAccount(f.ctx, "ada@pantry.test", "old password 1", "bearer")
	expectCode(t, err, CodeUnauthorized)
	if n := f.liveSessions(t, f.owner); n != 0 {
		t.Fatalf("live sessions after recovery %d", n)
	}
	if _, err := f.svc.LoginAccount(f.ctx, "ada@pantry.test", "new password 2", "bearer"); err != nil {
		t.Fatalf("new password login: %v", err)
	}
}

func TestLoginWithoutRaceStillWorks(t *testing.T) {
	f := newRaceFixture(t)
	view, err := f.svc.LoginAccount(f.ctx, "ada@pantry.test", "old password 1", "bearer")
	if err != nil || view.Token == "" {
		t.Fatalf("login %v %v", view.Token, err)
	}
	if _, _, err := f.svc.LookupSession(f.ctx, view.Token); err != nil {
		t.Fatal(err)
	}
}

func TestSwitchHouseholdRefusedWhenRemovedAfterCheck(t *testing.T) {
	f := newRaceFixture(t)
	bea := f.addUser(t, "bea", "member")
	other := newID()
	mustExec(t, f.svc.db, `INSERT INTO households (id, name, created_at, channel_key, is_primary)
		VALUES (?, 'Bea Home', ?, 'cccccccccccccccccccccccccccccccc', 0)`, other, stamp(f.svc.clock()))
	mustExec(t, f.svc.db, `INSERT INTO memberships (household_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)`,
		other, bea, stamp(f.svc.clock()))
	view, err := f.svc.LoginAccount(f.ctx, "bea@pantry.test", "old password 1", "bearer")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.SwitchHousehold(f.ctx, view.Token, other); err != nil {
		t.Fatal(err)
	}
	f.svc.raceHook = func(step string) {
		f.svc.raceHook = nil
		if err := f.svc.RemoveMember(f.ctx, f.owner, f.house, bea); err != nil {
			t.Fatal(err)
		}
	}
	expectCode(t, take2(f.svc.SwitchHousehold(f.ctx, view.Token, f.house)), CodeNotFound)
	var active string
	mustExecRow(t, f.svc, view.Token, &active)
	if active != other {
		t.Fatalf("active household %q, want %q", active, other)
	}
}

func mustExecRow(t *testing.T, svc *Service, token string, active *string) {
	t.Helper()
	if err := svc.db.QueryRow(`SELECT active_household_id FROM sessions WHERE id_hash = ?`, HashOpaque(token)).Scan(active); err != nil {
		t.Fatal(err)
	}
}

func TestSwitchHouseholdWithoutRaceMoves(t *testing.T) {
	f := newRaceFixture(t)
	view, err := f.svc.LoginAccount(f.ctx, "ada@pantry.test", "old password 1", "bearer")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.SwitchHousehold(f.ctx, view.Token, f.house); err != nil {
		t.Fatal(err)
	}
}

func TestOwnerActionsRefusedWhenCallerDemotedAfterCheck(t *testing.T) {
	cases := []struct {
		name  string
		step  string
		act   func(f raceFixture, bea, cy, di string) error
		check func(t *testing.T, f raceFixture, cy, di string)
	}{
		{"owner invite", "join-invite-checked", func(f raceFixture, bea, cy, di string) error {
			_, err := f.svc.CreateJoinInvite(f.ctx, bea, f.house, "owner")
			return err
		}, func(t *testing.T, f raceFixture, cy, di string) {
			var n int
			if err := f.svc.db.QueryRow(`SELECT COUNT(*) FROM invites WHERE household_id = ? AND role = 'owner'`, f.house).Scan(&n); err != nil || n != 0 {
				t.Fatalf("owner invites %d %v", n, err)
			}
		}},
		{"remove member", "remove-member-checked", func(f raceFixture, bea, cy, di string) error {
			return f.svc.RemoveMember(f.ctx, bea, f.house, cy)
		}, func(t *testing.T, f raceFixture, cy, di string) {
			if f.role(t, cy) != "member" {
				t.Fatal("member was removed")
			}
		}},
		{"promote member", "change-role-checked", func(f raceFixture, bea, cy, di string) error {
			_, err := f.svc.ChangeRole(f.ctx, bea, f.house, di, "owner")
			return err
		}, func(t *testing.T, f raceFixture, cy, di string) {
			if f.role(t, di) != "member" {
				t.Fatal("member was promoted")
			}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newRaceFixture(t)
			bea := f.addUser(t, "bea", "owner")
			cy := f.addUser(t, "cy", "member")
			di := f.addUser(t, "di", "member")
			// Control: without the race the second owner may act.
			if tc.name == "owner invite" {
				if _, err := f.svc.CreateJoinInvite(f.ctx, bea, f.house, "owner"); err != nil {
					t.Fatalf("control: %v", err)
				}
				mustExec(t, f.svc.db, `DELETE FROM invites`)
			}
			f.svc.raceHook = func(step string) {
				if step != tc.step {
					return
				}
				f.svc.raceHook = nil
				if _, err := f.svc.ChangeRole(f.ctx, f.owner, f.house, bea, "member"); err != nil {
					t.Fatal(err)
				}
			}
			expectCode(t, tc.act(f, bea, cy, di), CodeForbiddenRole)
			tc.check(t, f, cy, di)
		})
	}
}

func TestOwnerActionsRefusedWhenCallerRemovedAfterCheck(t *testing.T) {
	f := newRaceFixture(t)
	bea := f.addUser(t, "bea", "owner")
	cy := f.addUser(t, "cy", "member")
	f.svc.raceHook = func(step string) {
		f.svc.raceHook = nil
		if err := f.svc.RemoveMember(f.ctx, f.owner, f.house, bea); err != nil {
			t.Fatal(err)
		}
	}
	expectCode(t, f.svc.RemoveMember(f.ctx, bea, f.house, cy), CodeNotFound)
	if f.role(t, cy) != "member" {
		t.Fatal("member was removed")
	}
}

func TestMemberCanStillLeaveAfterRoleCheck(t *testing.T) {
	f := newRaceFixture(t)
	cy := f.addUser(t, "cy", "member")
	if err := f.svc.RemoveMember(f.ctx, cy, f.house, cy); err != nil {
		t.Fatal(err)
	}
	if f.role(t, cy) != "" {
		t.Fatal("member did not leave")
	}
}
