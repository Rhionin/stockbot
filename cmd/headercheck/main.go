// Command headercheck GETs a deployed site and compares its security headers
// with the ones the server code sets. It only reads.
//
// Usage: headercheck https://example.com
package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Rhionin/stockbot/internal/server"
)

const (
	hstsHeader     = "Strict-Transport-Security"
	requestTimeout = 20 * time.Second
)

var checkedPaths = []string{"/", "/health"}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	if len(args) != 1 {
		fmt.Fprintln(stderr, "Usage: headercheck URL")
		return 2
	}
	base, err := url.Parse(args[0])
	if err != nil || base.Host == "" || (base.Scheme != "http" && base.Scheme != "https") {
		fmt.Fprintf(stderr, "Not an http or https URL: %q\n", args[0])
		return 2
	}
	client := &http.Client{Timeout: requestTimeout, CheckRedirect: stayOnSite}
	failed := false
	for _, path := range checkedPaths {
		target := strings.TrimRight(args[0], "/") + path
		problems := check(client, target, server.PublicHeaders(path))
		if len(problems) == 0 {
			fmt.Fprintf(stdout, "ok %s\n", target)
			continue
		}
		failed = true
		for _, problem := range problems {
			fmt.Fprintf(stderr, "FAIL %s: %s\n", target, problem)
		}
	}
	if failed {
		return 1
	}
	return 0
}

// stayOnSite refuses a redirect that leaves the host or drops HTTPS, so
// another site's headers are never accepted for this one.
func stayOnSite(req *http.Request, via []*http.Request) error {
	first := via[0].URL
	if req.URL.Host != first.Host {
		return fmt.Errorf("redirected to another host: %s", req.URL.Host)
	}
	if first.Scheme == "https" && req.URL.Scheme != "https" {
		return errors.New("redirected from https to http")
	}
	if len(via) >= 10 {
		return errors.New("too many redirects")
	}
	return nil
}

func check(client *http.Client, target string, want http.Header) []string {
	resp, err := client.Get(target)
	if err != nil {
		return []string{fmt.Sprintf("request failed: %v", err)}
	}
	defer resp.Body.Close()
	var problems []string
	if resp.StatusCode != http.StatusOK {
		problems = append(problems, fmt.Sprintf("status %d, want 200", resp.StatusCode))
	}
	names := make([]string, 0, len(want))
	for name := range want {
		names = append(names, name)
	}
	slices.Sort(names)
	for _, name := range names {
		if problem := compare(name, want.Get(name), resp.Header.Values(name)); problem != "" {
			problems = append(problems, problem)
		}
	}
	return problems
}

func compare(name, want string, got []string) string {
	if len(got) == 0 {
		return fmt.Sprintf("%s is missing, want %q", name, want)
	}
	actual := strings.Join(got, ", ")
	if actual == want || (name == hstsHeader && len(got) == 1 && hstsAtLeast(actual, want)) {
		return ""
	}
	return fmt.Sprintf("%s differs: want %q, got %q", name, want, actual)
}

// hstsAtLeast accepts a policy at least as strong as want: a max-age no
// shorter, and includeSubDomains whenever want has it.
func hstsAtLeast(got, want string) bool {
	gotAge, gotSubdomains, gotOK := parseHSTS(got)
	wantAge, wantSubdomains, wantOK := parseHSTS(want)
	return gotOK && wantOK && gotAge >= wantAge && (gotSubdomains || !wantSubdomains)
}

// parseHSTS reads a policy. Browsers ignore one with a repeated max-age, so
// that is not ok here either.
func parseHSTS(value string) (maxAge uint64, subdomains, ok bool) {
	ages := 0
	for _, directive := range strings.Split(value, ";") {
		key, val, _ := strings.Cut(strings.TrimSpace(directive), "=")
		switch strings.ToLower(strings.TrimSpace(key)) {
		case "max-age":
			n, err := strconv.ParseUint(strings.Trim(strings.TrimSpace(val), `"`), 10, 64)
			if err != nil {
				return 0, false, false
			}
			maxAge = n
			ages++
		case "includesubdomains":
			subdomains = true
		}
	}
	return maxAge, subdomains, ages == 1
}
