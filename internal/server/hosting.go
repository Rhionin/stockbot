package server

import (
	"github.com/Rhionin/stockbot/internal/sentryproxy"
	"net"
	"net/http"
	"strings"

	"github.com/Rhionin/stockbot/internal/app"
	"github.com/Rhionin/stockbot/internal/clientmsg"
)

// Hosting is how the process is deployed. On the Pi, Caddy sits in front and
// does the jobs below. On Fly there is no Caddy, so the app does them.
type Hosting struct {
	// Fly is set when the process runs on Fly.io behind the Cloudflare proxy.
	// Every request is public: client addresses come from Fly-Client-IP, and
	// CF-Connecting-IP counts only when the connection came from Cloudflare.
	Fly bool
	// ReadOnly answers every write with a 503 so a database copy stays final.
	ReadOnly bool
}

// HostingFromEnv reads PANTRY_HOST, FLY_APP_NAME and PANTRY_READ_ONLY.
// Fly's own FLY_APP_NAME turns Fly mode on, so a Fly machine cannot start
// without the hardening.
func HostingFromEnv(getenv func(string) string) Hosting {
	on := func(key string) bool {
		switch strings.ToLower(strings.TrimSpace(getenv(key))) {
		case "1", "true", "yes", "on":
			return true
		}
		return false
	}
	return Hosting{
		Fly:      strings.EqualFold(strings.TrimSpace(getenv("PANTRY_HOST")), "fly") || strings.TrimSpace(getenv("FLY_APP_NAME")) != "",
		ReadOnly: on("PANTRY_READ_ONLY"),
	}
}

// WithHosting sets the deployment mode. The zero value changes nothing.
func WithHosting(h Hosting) Option {
	return func(c *config) { c.hosting = h }
}

const (
	hstsValue       = "max-age=31536000; includeSubDomains"
	maxBodyBytes    = 1 << 20
	maxDeviceBytes  = 64 << 10
	flyClientHeader = "Fly-Client-IP"
)

// cloudflareRanges is Cloudflare's published edge list
// (https://www.cloudflare.com/ips/). Update it when Cloudflare does.
var cloudflareRanges = mustParseCIDRs(
	"173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
	"141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
	"197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
	"104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
	"2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
	"2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
)

func mustParseCIDRs(list ...string) []*net.IPNet {
	nets := make([]*net.IPNet, 0, len(list))
	for _, c := range list {
		_, n, err := net.ParseCIDR(c)
		if err != nil {
			panic(err)
		}
		nets = append(nets, n)
	}
	return nets
}

func isCloudflareIP(raw string) bool {
	ip := net.ParseIP(raw)
	if ip == nil {
		return false
	}
	for _, n := range cloudflareRanges {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// flyVisitorIP is the visitor's address. Fly-Client-IP is the connecting
// address; when that is a Cloudflare edge, the visitor is CF-Connecting-IP.
func flyVisitorIP(r *http.Request) string {
	edge := oneIP(r.Header.Get(flyClientHeader))
	if edge == "" {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		edge = oneIP(host)
	}
	if edge != "" && isCloudflareIP(edge) {
		if ip := oneIP(r.Header.Get("CF-Connecting-IP")); ip != "" {
			return ip
		}
	}
	return edge
}

// withFlyEdge replaces every client-supplied address and entry header with the
// one address Fly vouches for and marks every request public, so the rest of the app reads a single trusted
// value. It also does Caddy's other jobs: HSTS and the body caps.
func withFlyEdge(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := flyVisitorIP(r)
		r.Header.Del("CF-Connecting-IP")
		r.Header.Del("X-Forwarded-For")
		r.Header.Del(clientIPHeader)
		r.Header.Del(entryHeader)
		if ip != "" {
			r.Header.Set(clientIPHeader, ip)
		}
		w.Header().Set("Strict-Transport-Security", hstsValue)

		limit := int64(maxBodyBytes)
		if strings.HasPrefix(r.URL.Path, "/api/device/") {
			limit = maxDeviceBytes
		}
		if r.ContentLength > limit {
			writeError(w, r, http.StatusRequestEntityTooLarge, "payload_too_large", "That request is too large.")
			return
		}
		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		next.ServeHTTP(w, r.WithContext(app.WithEntry(r.Context(), app.EntryPublic)))
	})
}

// readOnlyExempt are the writes that must keep working while the database is
// frozen: the deploy hook, and the two browser reports that never touch it.
func readOnlyExempt(path string) bool {
	switch path {
	case "/api/deploy-hook", "/api/telemetry/client", sentryproxy.TunnelPath:
		return true
	}
	return false
}

func withReadOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
		default:
			if !readOnlyExempt(r.URL.Path) {
				w.Header().Set("Retry-After", "300")
				writeJSON(w, http.StatusServiceUnavailable, errorPayload{Error: clientmsg.ReadOnly, Code: "read_only"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (h Hosting) wrap(next http.Handler) http.Handler {
	if h.ReadOnly {
		next = withReadOnly(next)
	}
	if h.Fly {
		next = withFlyEdge(next)
	}
	return next
}
