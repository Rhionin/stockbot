package app

import (
	"strings"
	"testing"
)

func TestRunMigrations_DropsOnlyPlaceholderPushSubscriptions(t *testing.T) {
	conn, err := OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := RunMigrationsThrough(conn, placeholderPushMigration); err != nil {
		t.Fatalf("migrate before 039: %v", err)
	}
	for _, r := range []struct {
		endpoint string
		user     any
	}{{"https://push/placeholder", "user-1"}, {"https://push/member", "member-7"}, {"https://push/shared", nil}} {
		if _, err := conn.Exec(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_id) VALUES (?, 'k', 'a', ?)`, r.endpoint, r.user); err != nil {
			t.Fatalf("seed %s: %v", r.endpoint, err)
		}
	}

	withMigrationProgress(t)
	buf := captureLog(t)
	if err := RunMigrations(conn); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	if want := "push cleanup: removed 1 placeholder subscriptions"; !strings.Contains(buf.String(), want) {
		t.Errorf("log missing %q; got %q", want, buf.String())
	}
	left := func() []string {
		rows, err := conn.Query(`SELECT endpoint FROM push_subscriptions ORDER BY endpoint`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var e string
			if err := rows.Scan(&e); err != nil {
				t.Fatal(err)
			}
			out = append(out, e)
		}
		return out
	}
	if got := strings.Join(left(), ","); got != "https://push/member,https://push/shared" {
		t.Fatalf("remaining subscriptions = %q", got)
	}

	buf.Reset()
	if err := RunMigrations(conn); err != nil {
		t.Fatalf("second RunMigrations: %v", err)
	}
	if strings.Contains(buf.String(), "push cleanup") {
		t.Errorf("cleanup ran again: %q", buf.String())
	}
	if n := len(left()); n != 2 {
		t.Fatalf("second run left %d rows, want 2", n)
	}
}
