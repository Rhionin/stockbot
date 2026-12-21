package sentryproxy

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Rhionin/stockbot/internal/telemetry"
)

const (
	// TunnelPath is where the page posts failure reports.
	TunnelPath              = "/api/sentry-tunnel"
	sentryTunnelMaxBody     = 256 * 1024
	sentryTunnelPerIP       = 30
	sentryTunnelGlobal      = 120
	sentryTunnelWindow      = time.Minute
	sentryTunnelTimeout     = 5 * time.Second
	sentryEnvelopeMediaType = "application/x-sentry-envelope"
)

var projectIDPattern = regexp.MustCompile(`^[0-9]{1,20}$`)

var errInvalidEnvelope = errors.New("invalid envelope")

// errEnvelopeItemType marks an item whose type the tunnel does not forward.
var errEnvelopeItemType = errors.New("invalid envelope item type")

// TunnelConfig is the allowlist for POST /api/sentry-tunnel.
// An empty host or an empty project list leaves the route hidden.
// PublicKeys, when non-empty, must contain the envelope DSN's public key.
type TunnelConfig struct {
	IngestHost string
	ProjectIDs map[string]struct{}
	PublicKeys map[string]struct{}
	Client     *http.Client
	PerIP      int
	Global     int
	Window     time.Duration
	MaxBody    int64

	// ClientKey names the caller for rate limiting. Nil keys on the peer
	// address.
	ClientKey func(*http.Request) string
	// Registry counts refusals and forwards; nil counts nothing.
	Registry *telemetry.Registry
}

type sentryTunnel struct {
	host       string
	projects   map[string]struct{}
	publicKeys map[string]struct{}
	client     *http.Client
	limiter    *tunnelLimiter
	maxBody    int64
	reg        *telemetry.Registry
	clientKey  func(*http.Request) string
}

// writeExemptError writes a JSON error with no code. A code on a tunnel body
// is a contract change.
func writeExemptError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	body, _ := json.Marshal(map[string]string{"error": message})
	_, _ = w.Write(body)
}

// NewTunnel returns the handler for POST TunnelPath.
func NewTunnel(cfg TunnelConfig) http.Handler {
	host := strings.ToLower(strings.TrimSpace(cfg.IngestHost))
	maxBody := cfg.MaxBody
	if maxBody <= 0 {
		maxBody = sentryTunnelMaxBody
	}
	clientKey := cfg.ClientKey
	if clientKey == nil {
		clientKey = peerKey
	}
	client := cfg.Client
	if client == nil {
		client = newTunnelHTTPClient()
	}
	perIP := cfg.PerIP
	if perIP <= 0 {
		perIP = sentryTunnelPerIP
	}
	global := cfg.Global
	if global <= 0 {
		global = sentryTunnelGlobal
	}
	window := cfg.Window
	if window <= 0 {
		window = sentryTunnelWindow
	}
	return &sentryTunnel{
		host:       host,
		projects:   cfg.ProjectIDs,
		publicKeys: cfg.PublicKeys,
		client:     client,
		limiter:    newTunnelLimiter(perIP, global, window),
		maxBody:    maxBody,
		reg:        cfg.Registry,
		clientKey:  clientKey,
	}
}

func newTunnelHTTPClient() *http.Client {
	return &http.Client{
		Timeout: sentryTunnelTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func (h *sentryTunnel) configured() bool {
	return h != nil && h.host != "" && len(h.projects) > 0
}

func (h *sentryTunnel) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !h.configured() {
		writeExemptError(w, http.StatusNotFound, "Not found.")
		return
	}
	if r.Method != http.MethodPost {
		writeExemptError(w, http.StatusMethodNotAllowed, "Method not allowed.")
		return
	}
	if !tunnelContentTypeAllowed(r.Header.Get("Content-Type")) {
		h.reg.ObserveTunnelRefusal(telemetry.TunnelContentType, "")
		writeExemptError(w, http.StatusBadRequest, "The envelope is not valid.")
		return
	}
	if r.ContentLength > h.maxBody {
		h.reg.ObserveTunnelRefusal(telemetry.TunnelTooLarge, "")
		writeExemptError(w, http.StatusRequestEntityTooLarge, "Request body is too large.")
		return
	}
	if retry, ok := h.limiter.allow(time.Now(), h.clientKey(r)); !ok {
		h.reg.ObserveTunnelRefusal(telemetry.TunnelRateLimited, "")
		secs := int(retry.Seconds())
		if secs < 1 {
			secs = 1
		}
		w.Header().Set("Retry-After", itoa(secs))
		writeExemptError(w, http.StatusTooManyRequests, "Too many requests.")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, h.maxBody)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			h.reg.ObserveTunnelRefusal(telemetry.TunnelTooLarge, "")
			writeExemptError(w, http.StatusRequestEntityTooLarge, "Request body is too large.")
			return
		}
		h.reg.ObserveTunnelRefusal(telemetry.TunnelInvalidEnvelope, "")
		writeExemptError(w, http.StatusBadRequest, "The envelope is not valid.")
		return
	}
	host, project, publicKey, err := envelopeTarget(body)
	if err != nil {
		h.reg.ObserveTunnelRefusal(telemetry.TunnelInvalidEnvelope, "")
		writeExemptError(w, http.StatusBadRequest, "The envelope is not valid.")
		return
	}
	if reason := h.targetRefusal(host, project, publicKey); reason != "" {
		h.reg.ObserveTunnelRefusal(reason, project)
		writeExemptError(w, http.StatusForbidden, "This envelope is not accepted.")
		return
	}
	// Item parsing walks the body. It stays after the checks above so a
	// rejected envelope does not pay for that walk.
	if err := envelopeItems(body); err != nil {
		reason := telemetry.TunnelInvalidEnvelope
		if errors.Is(err, errEnvelopeItemType) {
			reason = telemetry.TunnelItemType
		}
		h.reg.ObserveTunnelRefusal(reason, project)
		writeExemptError(w, http.StatusBadRequest, "The envelope is not valid.")
		return
	}
	endpoint := "https://" + host + "/api/" + project + "/envelope/"
	upstream, err := http.NewRequestWithContext(r.Context(), http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		h.reg.ObserveTunnelRefusal(telemetry.TunnelInvalidEnvelope, project)
		writeExemptError(w, http.StatusBadRequest, "The envelope is not valid.")
		return
	}
	upstream.Header.Set("Content-Type", sentryEnvelopeMediaType)
	resp, err := h.client.Do(upstream)
	if err != nil {
		h.reg.ObserveTunnelRefusal(telemetry.TunnelUpstreamError, project)
		writeExemptError(w, http.StatusBadGateway, "The report could not be delivered.")
		return
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 32<<10))
	h.reg.ObserveTunnelForwarded(resp.StatusCode)
	if resp.StatusCode == http.StatusTooManyRequests {
		copyResponseHeader(w, resp, "Retry-After")
		copyResponseHeader(w, resp, "X-Sentry-Rate-Limits")
	}
	w.WriteHeader(resp.StatusCode)
}

// targetRefusal names the first allowlist check the envelope fails, or "".
func (h *sentryTunnel) targetRefusal(host, project, publicKey string) string {
	switch {
	case host != h.host:
		return telemetry.TunnelDSNHost
	case !projectAllowed(h.projects, project):
		return telemetry.TunnelProjectNotListed
	case !publicKeyAllowed(h.publicKeys, publicKey):
		return telemetry.TunnelPublicKey
	}
	return ""
}

// tunnelContentTypeAllowed accepts what Sentry's SDKs send. The browser fetch
// transport posts a string body with no content type, so fetch labels it
// text/plain;charset=UTF-8.
func tunnelContentTypeAllowed(header string) bool {
	if strings.TrimSpace(header) == "" {
		return true
	}
	media, _, err := mime.ParseMediaType(header)
	return err == nil && (media == sentryEnvelopeMediaType || media == "text/plain")
}

func copyResponseHeader(w http.ResponseWriter, resp *http.Response, name string) {
	if v := resp.Header.Get(name); v != "" {
		w.Header().Set(name, v)
	}
}

func projectAllowed(projects map[string]struct{}, project string) bool {
	_, ok := projects[project]
	return ok
}

func publicKeyAllowed(keys map[string]struct{}, publicKey string) bool {
	if len(keys) == 0 {
		return true
	}
	_, ok := keys[publicKey]
	return ok
}

func envelopeTarget(body []byte) (host, project, publicKey string, err error) {
	line, _, _ := bytes.Cut(body, []byte("\n"))
	line = bytes.TrimRight(line, "\r")
	fields, err := strictJSONObject(line, envelopeHeaderFields)
	if err != nil {
		return "", "", "", errInvalidEnvelope
	}
	raw, ok := fields["dsn"]
	if !ok {
		return "", "", "", errInvalidEnvelope
	}
	var dsn string
	if err := json.Unmarshal(raw, &dsn); err != nil || strings.TrimSpace(dsn) == "" {
		return "", "", "", errInvalidEnvelope
	}
	return dsnHostAndProject(dsn)
}

func dsnHostAndProject(raw string) (host, project, publicKey string, err error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || u.Scheme != "https" {
		return "", "", "", errInvalidEnvelope
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	project = parts[len(parts)-1]
	if !projectIDPattern.MatchString(project) {
		return "", "", "", errInvalidEnvelope
	}
	if u.User != nil {
		publicKey = u.User.Username()
	}
	if publicKey == "" {
		return "", "", "", errInvalidEnvelope
	}
	return strings.ToLower(u.Hostname()), project, publicKey, nil
}

// envelopeItemParses counts item walks. A rejected host, project, or key
// must not increment it.
var envelopeItemParses atomic.Int64

var envelopeHeaderFields = []string{"dsn", "event_id", "sent_at", "sdk", "trace"}

var envelopeItemFields = []string{"type", "length", "content_type", "filename", "attachment_type"}

func envelopeItems(body []byte) error {
	envelopeItemParses.Add(1)
	_, rest, ok := bytes.Cut(body, []byte("\n"))
	if !ok {
		return errInvalidEnvelope
	}
	var sawItem bool
	for len(rest) > 0 {
		// A blank or indented line is only the trailing padding at EOF.
		// Checking that once is linear; trimming the whole tail on every
		// blank line is not.
		if rest[0] == '\n' || rest[0] == '\r' || rest[0] == ' ' || rest[0] == '\t' {
			if !onlySpace(rest) {
				return errInvalidEnvelope
			}
			break
		}
		line, after, found := bytes.Cut(rest, []byte("\n"))
		line = bytes.TrimRight(line, "\r")
		fields, err := strictJSONObject(line, envelopeItemFields)
		if err != nil {
			return errInvalidEnvelope
		}
		rawType, ok := fields["type"]
		var typ string
		if !ok || json.Unmarshal(rawType, &typ) != nil {
			return errInvalidEnvelope
		}
		if !allowedEnvelopeItem(typ) {
			return errEnvelopeItemType
		}
		sawItem = true
		lengthRaw, hasLength := fields["length"]
		if !hasLength {
			if !found {
				return errInvalidEnvelope
			}
			_, rest, _ = bytes.Cut(after, []byte("\n"))
			continue
		}
		length, ok := jsonUnsigned(lengthRaw)
		if !ok || length > len(after) || length > sentryTunnelMaxBody {
			return errInvalidEnvelope
		}
		rest = after[length:]
		if len(rest) > 0 {
			if rest[0] != '\n' {
				return errInvalidEnvelope
			}
			rest = rest[1:]
		}
	}
	if !sawItem {
		return errInvalidEnvelope
	}
	return nil
}

func onlySpace(b []byte) bool {
	for _, c := range b {
		if c != '\n' && c != '\r' && c != ' ' && c != '\t' {
			return false
		}
	}
	return true
}

func strictJSONObject(line []byte, canonical []string) (map[string]json.RawMessage, error) {
	dec := json.NewDecoder(bytes.NewReader(line))
	tok, err := dec.Token()
	if err != nil || tok != json.Delim('{') {
		return nil, errInvalidEnvelope
	}
	exact := make(map[string]struct{}, len(canonical))
	for _, key := range canonical {
		exact[key] = struct{}{}
	}
	fields := make(map[string]json.RawMessage)
	folded := make(map[string]struct{}, len(canonical))
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, errInvalidEnvelope
		}
		key, ok := keyTok.(string)
		if !ok || key == "" {
			return nil, errInvalidEnvelope
		}
		fold := strings.ToLower(key)
		if _, seen := folded[fold]; seen {
			return nil, errInvalidEnvelope
		}
		folded[fold] = struct{}{}
		if _, known := exact[fold]; known {
			if _, spelled := exact[key]; !spelled {
				return nil, errInvalidEnvelope
			}
		}
		var raw json.RawMessage
		if err := dec.Decode(&raw); err != nil {
			return nil, errInvalidEnvelope
		}
		fields[key] = raw
	}
	tok, err = dec.Token()
	if err != nil || tok != json.Delim('}') {
		return nil, errInvalidEnvelope
	}
	var extra json.RawMessage
	if err := dec.Decode(&extra); err != io.EOF {
		return nil, errInvalidEnvelope
	}
	return fields, nil
}

func jsonUnsigned(raw json.RawMessage) (int, bool) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] == '-' || raw[0] == '"' {
		return 0, false
	}
	n := 0
	for _, c := range raw {
		if c < '0' || c > '9' {
			return 0, false
		}
		n = n*10 + int(c-'0')
		if n > sentryTunnelMaxBody {
			return 0, false
		}
	}
	return n, true
}

func allowedEnvelopeItem(typ string) bool {
	switch typ {
	case "event", "transaction", "session", "sessions", "client_report", "attachment":
		return true
	default:
		return false
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [12]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

type tunnelLimiter struct {
	mu     sync.Mutex
	perIP  int
	global int
	window time.Duration
	hits   map[string][]time.Time
}

func newTunnelLimiter(perIP, global int, window time.Duration) *tunnelLimiter {
	return &tunnelLimiter{
		perIP:  perIP,
		global: global,
		window: window,
		hits:   map[string][]time.Time{},
	}
}

func (l *tunnelLimiter) allow(now time.Time, key string) (time.Duration, bool) {
	if l == nil {
		return 0, true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sweep(now)
	if len(l.hits["global"]) >= l.global {
		return l.retry(now, "global"), false
	}
	if len(l.hits[key]) >= l.perIP {
		return l.retry(now, key), false
	}
	l.hits["global"] = append(l.hits["global"], now)
	l.hits[key] = append(l.hits[key], now)
	return 0, true
}

func (l *tunnelLimiter) sweep(now time.Time) {
	cut := now.Add(-l.window)
	for key, hits := range l.hits {
		i := 0
		for i < len(hits) && !hits[i].After(cut) {
			i++
		}
		if i == len(hits) {
			delete(l.hits, key)
			continue
		}
		if i > 0 {
			l.hits[key] = append([]time.Time(nil), hits[i:]...)
		}
	}
}

func (l *tunnelLimiter) retry(now time.Time, key string) time.Duration {
	hits := l.hits[key]
	if len(hits) == 0 {
		return time.Second
	}
	wait := hits[0].Add(l.window).Sub(now)
	if wait < time.Second {
		return time.Second
	}
	return wait
}

func peerKey(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	return "ip:" + host
}
