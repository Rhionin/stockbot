package main

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	"github.com/getsentry/sentry-go"

	"github.com/Rhionin/stockbot/internal/backup"
	"github.com/Rhionin/stockbot/internal/nightly"
	"github.com/Rhionin/stockbot/internal/telemetry"
)

const nightlyMonitorSlug = "stockbot-nightly-backup"

// newNightlyJob builds the nightly backup from the environment. It returns
// nil when the age recipient or the R2 settings are missing, so a machine
// without them still starts; the reason is logged once by the caller.
func newNightlyJob(getenv func(string) string, dbPath string, status *telemetry.BackupStatus) (*nightly.Job, string) {
	recipient := strings.TrimSpace(getenv("BACKUP_AGE_RECIPIENT"))
	if recipient == "" {
		return nil, "BACKUP_AGE_RECIPIENT is not set"
	}
	cfg := backup.Config{
		AccountID:       getenv("R2_ACCOUNT_ID"),
		AccessKeyID:     getenv("R2_ACCESS_KEY_ID"),
		SecretAccessKey: getenv("R2_SECRET_ACCESS_KEY"),
		Bucket:          getenv("R2_BUCKET"),
		Endpoint:        getenv("R2_ENDPOINT"),
	}
	if cfg.Bucket == "" {
		cfg.Bucket = backup.DefaultBucket
	}
	if cfg.AccessKeyID == "" || cfg.SecretAccessKey == "" {
		return nil, "the R2 access key is not set"
	}
	endpoint, err := cfg.EndpointURL()
	if err != nil {
		return nil, "the R2 account id is not set"
	}
	hour, minute, err := parseNightlyTime(getenv("BACKUP_NIGHTLY_UTC_TIME"))
	if err != nil {
		log.Printf("nightly backup: %s; using 10:30 UTC", err.Error())
		hour, minute = 10, 30
	}
	store, err := backup.NewS3Store(endpoint, cfg.Bucket, cfg.AccessKeyID, cfg.SecretAccessKey, nil)
	if err != nil {
		return nil, "the R2 settings are not valid"
	}
	return &nightly.Job{
		DBPath:    dbPath,
		Recipient: recipient,
		Store:     store,
		Hour:      hour,
		Minute:    minute,
		Keep:      nightly.DefaultKeep,
		Monitor:   sentryMonitor{schedule: fmt.Sprintf("%d %d * * *", minute, hour)},
		Status:    status,
	}, ""
}

// startNightlyBackup runs the nightly backup until ctx ends, or logs why it
// is off.
func startNightlyBackup(ctx context.Context, getenv func(string) string, dbPath string, status *telemetry.BackupStatus) {
	job, why := newNightlyJob(getenv, dbPath, status)
	if job == nil {
		log.Printf("nightly backup: off (%s)", why)
		return
	}
	log.Printf("nightly backup: on, daily at %02d:%02d UTC", job.Hour, job.Minute)
	go job.Run(ctx)
}

func parseNightlyTime(raw string) (int, int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 10, 30, nil
	}
	h, m, ok := strings.Cut(raw, ":")
	hour, err1 := strconv.Atoi(h)
	minute, err2 := strconv.Atoi(m)
	if !ok || err1 != nil || err2 != nil || hour < 0 || hour > 23 || minute < 0 || minute > 59 {
		return 0, 0, fmt.Errorf("BACKUP_NIGHTLY_UTC_TIME must look like 10:30")
	}
	return hour, minute, nil
}

// sentryMonitor reports each run as a Sentry cron monitor check-in, so Sentry
// alerts on a missed or failed run even when the machine is down.
type sentryMonitor struct{ schedule string }

func (m sentryMonitor) Start() func(bool) {
	monitor := &sentry.MonitorConfig{
		Schedule:      sentry.CrontabSchedule(m.schedule),
		CheckInMargin: 60,
		MaxRuntime:    30,
		Timezone:      "UTC",
	}
	started := time.Now()
	id := sentry.CaptureCheckIn(&sentry.CheckIn{MonitorSlug: nightlyMonitorSlug, Status: sentry.CheckInStatusInProgress}, monitor)
	return func(ok bool) {
		status := sentry.CheckInStatusOK
		if !ok {
			status = sentry.CheckInStatusError
		}
		check := &sentry.CheckIn{MonitorSlug: nightlyMonitorSlug, Status: status, Duration: time.Since(started)}
		if id != nil {
			check.ID = *id
		}
		sentry.CaptureCheckIn(check, monitor)
	}
}
