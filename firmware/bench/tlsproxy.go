//go:build ignore

// TLS in front of the bench server (see README.md). Run by docker-compose.yml.
package main

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strconv"
	"sync"
)

const scansPath = "/api/device/scans"

var scanID = regexp.MustCompile(`"id":"([^"]+)"`)

// cutter drops the server's reply after the server has accepted a scan, so the scanner cannot tell
// that it arrived. Each of the next `scans` new scans loses its reply `times` times.
type cutter struct {
	mu           sync.Mutex
	scans, times int
	left         map[string]int
	posts, cuts  int
}

func (c *cutter) shouldCut(body []byte) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.posts++
	match := scanID.FindSubmatch(body)
	if match == nil {
		return false
	}
	id := string(match[1])
	left, seen := c.left[id]
	if !seen && len(c.left) < c.scans {
		left = c.times
		c.left[id] = left
	}
	if left == 0 {
		return false
	}
	c.left[id] = left - 1
	c.cuts++
	return true
}

// control sets the fault with ?scans=N&times=N, and always answers with counts only.
func (c *cutter) control(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if r.URL.Query().Has("scans") {
		c.scans, _ = strconv.Atoi(r.URL.Query().Get("scans"))
		c.times, _ = strconv.Atoi(r.URL.Query().Get("times"))
		c.left, c.posts, c.cuts = map[string]int{}, 0, 0
	}
	fmt.Fprintf(w, "scans=%d times=%d chosen=%d posts=%d cuts=%d\n", c.scans, c.times, len(c.left), c.posts, c.cuts)
}

func main() {
	target := &url.URL{Scheme: "http", Host: "stockbot:8080"}
	proxy := httputil.NewSingleHostReverseProxy(target)
	cut := &cutter{left: map[string]int{}}

	// Reachable only from inside the container.
	go func() {
		log.Fatal(http.ListenAndServe("127.0.0.1:9000", http.HandlerFunc(cut.control)))
	}()

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != scansPath {
			proxy.ServeHTTP(w, r)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "The request could not be read.", http.StatusBadRequest)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		reply := httptest.NewRecorder()
		proxy.ServeHTTP(reply, r)
		if reply.Code < 300 && cut.shouldCut(body) {
			panic(http.ErrAbortHandler)
		}
		for name, values := range reply.Header() {
			w.Header()[name] = values
		}
		w.WriteHeader(reply.Code)
		w.Write(reply.Body.Bytes())
	})
	log.Fatal(http.ListenAndServeTLS(":8443", "/certs/server.pem", "/certs/server.key", handler))
}
