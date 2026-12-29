package main

import "testing"

func TestNewNightlyJobNeedsRecipientAndR2(t *testing.T) {
	full := map[string]string{
		"BACKUP_AGE_RECIPIENT": "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
		"R2_ACCESS_KEY_ID":     "id", "R2_SECRET_ACCESS_KEY": "secret", "R2_ACCOUNT_ID": "acct",
	}
	get := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

	job, why := newNightlyJob(get(full), "/data/pantry.db", nil)
	if job == nil || why != "" || job.Hour != 10 || job.Minute != 30 {
		t.Fatalf("job=%+v why=%q", job, why)
	}

	for _, drop := range []string{"BACKUP_AGE_RECIPIENT", "R2_ACCESS_KEY_ID", "R2_ACCOUNT_ID"} {
		m := map[string]string{}
		for k, v := range full {
			if k != drop {
				m[k] = v
			}
		}
		if job, why := newNightlyJob(get(m), "/data/pantry.db", nil); job != nil || why == "" {
			t.Fatalf("without %s: job=%v why=%q", drop, job, why)
		}
	}

	full["BACKUP_NIGHTLY_UTC_TIME"] = "03:05"
	if job, _ := newNightlyJob(get(full), "/x", nil); job == nil || job.Hour != 3 || job.Minute != 5 {
		t.Fatalf("time override ignored: %+v", job)
	}
	full["BACKUP_NIGHTLY_UTC_TIME"] = "nope"
	if job, _ := newNightlyJob(get(full), "/x", nil); job == nil || job.Hour != 10 {
		t.Fatalf("bad time should fall back: %+v", job)
	}
}
