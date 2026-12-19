//go:build ignore

// TLS in front of the bench server (see README.md). Run by docker-compose.yml.
package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
)

func main() {
	target := &url.URL{Scheme: "http", Host: "stockbot:8080"}
	proxy := httputil.NewSingleHostReverseProxy(target)
	log.Fatal(http.ListenAndServeTLS(":8443", "/certs/server.pem", "/certs/server.key", proxy))
}
