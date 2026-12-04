package server

import (
	"net/http"
	"net/http/httptest"
	"sync"
)

// streamRecorder records a response that a handler in another goroutine is
// still writing, such as the event stream. httptest.ResponseRecorder is not
// safe for that: a test that polls its Body or Code while the handler writes
// is a data race. Read through Body and Status while the handler runs. Once
// the handler's done channel has closed, the response is safe to read
// directly.
type streamRecorder struct {
	mu  sync.Mutex
	rec *httptest.ResponseRecorder
}

func newStreamRecorder() *streamRecorder {
	return &streamRecorder{rec: httptest.NewRecorder()}
}

func (s *streamRecorder) Header() http.Header {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rec.Header()
}

func (s *streamRecorder) WriteHeader(code int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rec.WriteHeader(code)
}

func (s *streamRecorder) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rec.Write(p)
}

func (s *streamRecorder) Flush() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rec.Flush()
}

// Body is everything written so far.
func (s *streamRecorder) Body() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rec.Body.String()
}

// Status is the status code recorded so far. Like httptest.ResponseRecorder,
// it reads 200 until the handler sets another.
func (s *streamRecorder) Status() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rec.Code
}
