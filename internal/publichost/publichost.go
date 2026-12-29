// Package publichost decides whether a host name or address is on the public
// internet, so the server does not send requests to, or tell browsers to
// load, loopback, private or internal addresses.
package publichost

import (
	"net"
	"strings"
)

// Name reports whether host (without a port) is an address or name that
// resolves on the public internet.
func Name(host string) bool {
	if ip := net.ParseIP(host); ip != nil {
		return IP(ip)
	}
	lower := strings.ToLower(strings.TrimSuffix(host, "."))
	switch lower {
	case "localhost", "localhost.localdomain", "metadata.google.internal":
		return false
	}
	if strings.HasSuffix(lower, ".local") || strings.HasSuffix(lower, ".localhost") || strings.HasSuffix(lower, ".internal") {
		return false
	}
	// A name with no letter is a numeric address browsers may still treat as
	// an IP (127.1, or a single decimal such as 2130706433).
	if !strings.ContainsAny(lower, "abcdefghijklmnopqrstuvwxyz") {
		return false
	}
	return strings.Contains(lower, ".")
}

// IP reports whether ip is a global unicast address outside private,
// loopback, link-local and carrier-grade NAT ranges.
func IP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsMulticast() || ip.IsUnspecified() || isCGNAT(ip) {
		return false
	}
	return ip.IsGlobalUnicast()
}

func isCGNAT(ip net.IP) bool {
	ip4 := ip.To4()
	if ip4 == nil {
		return false
	}
	return ip4[0] == 100 && ip4[1]&0xc0 == 64
}
