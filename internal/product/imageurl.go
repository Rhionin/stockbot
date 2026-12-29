package product

import (
	"net/url"
	"strings"

	"github.com/Rhionin/stockbot/internal/publichost"
)

// SafeImageURL returns raw when a browser can load it as an image without
// being sent to a loopback, link-local, or private address. Anything else
// becomes an empty string so the page shows no picture instead of contacting
// that address. An empty input stays empty.
func SafeImageURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" || parsed.User != nil {
		return ""
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return ""
	}
	host := parsed.Hostname()
	if host == "" || !publichost.Name(host) {
		return ""
	}
	return raw
}
