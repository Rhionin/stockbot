package telemetry

import (
	"log"
	"strconv"
	"time"
)

// Reasons the Sentry tunnel refuses a report. They are the only values
// ObserveTunnelRefusal accepts, so the snapshot's keys stay a fixed set.
const (
	TunnelContentType        = "content_type"
	TunnelTooLarge           = "too_large"
	TunnelRateLimited        = "rate_limited"
	TunnelInvalidEnvelope    = "invalid_envelope"
	TunnelDSNHost            = "dsn_host"
	TunnelProjectNotListed   = "project_not_listed"
	TunnelPublicKey          = "public_key"
	TunnelItemType           = "item_type"
	TunnelUpstreamError      = "upstream_error"
	tunnelRefusalLogInterval = time.Minute
)

var tunnelReasons = []string{
	TunnelContentType, TunnelTooLarge, TunnelRateLimited, TunnelInvalidEnvelope,
	TunnelDSNHost, TunnelProjectNotListed, TunnelPublicKey, TunnelItemType, TunnelUpstreamError,
}

// TunnelRefusal is the newest refusal. ProjectID is the envelope's project id
// when it was read; the DSN, its key and the body are never kept.
type TunnelRefusal struct {
	Reason    string `json:"reason"`
	At        string `json:"at"`
	ProjectID string `json:"projectId,omitempty"`
}

// TunnelSnapshot counts what happened to browser reports posted to the tunnel.
type TunnelSnapshot struct {
	Forwarded      int64            `json:"forwarded"`
	UpstreamStatus map[string]int64 `json:"upstreamStatus"`
	Refused        map[string]int64 `json:"refused"`
	LastRefusal    *TunnelRefusal   `json:"lastRefusal"`
}

type tunnelStats struct {
	forwarded   int64
	upstream    map[string]int64
	refused     map[string]int64
	last        *TunnelRefusal
	lastLogged  map[string]time.Time
	suppressed  map[string]int
	initialized bool
}

func (t *tunnelStats) init() {
	if t.initialized {
		return
	}
	t.initialized = true
	t.upstream = map[string]int64{}
	t.refused = map[string]int64{}
	t.lastLogged = map[string]time.Time{}
	t.suppressed = map[string]int{}
	for _, reason := range tunnelReasons {
		t.refused[reason] = 0
	}
}

// ObserveTunnelForwarded records a report the tunnel passed to Sentry and the
// status Sentry answered with. A nil registry does nothing.
func (r *Registry) ObserveTunnelForwarded(status int) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.tunnel.init()
	r.tunnel.forwarded++
	r.tunnel.upstream[strconv.Itoa(status)]++
}

// ObserveTunnelRefusal records why the tunnel did not forward a report.
// projectID is empty when the refusal came before the envelope was read.
// It logs at most one line per reason per minute.
func (r *Registry) ObserveTunnelRefusal(reason, projectID string) {
	if r == nil {
		return
	}
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	r.tunnel.init()
	r.tunnel.refused[reason]++
	r.tunnel.last = &TunnelRefusal{Reason: reason, At: now.UTC().Format(time.RFC3339), ProjectID: projectID}
	if last, ok := r.tunnel.lastLogged[reason]; ok && now.Sub(last) < tunnelRefusalLogInterval {
		r.tunnel.suppressed[reason]++
		return
	}
	suppressed := r.tunnel.suppressed[reason]
	r.tunnel.suppressed[reason] = 0
	r.tunnel.lastLogged[reason] = now
	log.Printf("telemetry component=sentry_tunnel reason=%s project_id=%q suppressed=%d", reason, projectID, suppressed)
}

func (t *tunnelStats) snapshot() TunnelSnapshot {
	t.init()
	snap := TunnelSnapshot{
		Forwarded:      t.forwarded,
		UpstreamStatus: make(map[string]int64, len(t.upstream)),
		Refused:        make(map[string]int64, len(t.refused)),
	}
	for k, v := range t.upstream {
		snap.UpstreamStatus[k] = v
	}
	for k, v := range t.refused {
		snap.Refused[k] = v
	}
	if t.last != nil {
		last := *t.last
		snap.LastRefusal = &last
	}
	return snap
}
