package sentryproxy

// The SDK's own HTTP transport posts to a local httptest server.
// The DSN is fake and the host is that loopback server.

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"sync"
)

type wireItem struct {
	Header  map[string]any
	Payload map[string]any
	Raw     string
}

type wireSink struct {
	mu    sync.Mutex
	raw   []string
	items []wireItem
	paths []string
}

func (s *wireSink) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body io.Reader = r.Body
	if r.Header.Get("Content-Encoding") == "gzip" {
		zr, err := gzip.NewReader(r.Body)
		if err == nil {
			body = zr
		}
	}
	b, _ := io.ReadAll(body)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.paths = append(s.paths, r.URL.Path)
	s.raw = append(s.raw, string(b))
	lines := bytes.Split(b, []byte("\n"))
	for i := 1; i+1 < len(lines); i += 2 {
		var h, p map[string]any
		_ = json.Unmarshal(lines[i], &h)
		if err := json.Unmarshal(lines[i+1], &p); err != nil {
			continue
		}
		s.items = append(s.items, wireItem{Header: h, Payload: p, Raw: string(lines[i+1])})
	}
	w.WriteHeader(200)
	_, _ = w.Write([]byte(`{"id":"x"}`))
}
