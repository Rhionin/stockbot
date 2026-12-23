package server

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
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
	// changed is closed and replaced on every write, so waiters wake on the
	// handler's own output instead of polling.
	changed chan struct{}
}

func newStreamRecorder() *streamRecorder {
	return &streamRecorder{rec: httptest.NewRecorder(), changed: make(chan struct{})}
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
	s.notify()
}

func (s *streamRecorder) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.notify()
	return s.rec.Write(p)
}

func (s *streamRecorder) notify() {
	close(s.changed)
	s.changed = make(chan struct{})
}

// waitUntil blocks until ok reports true for the recorded body and status,
// waking each time the handler writes. It fails the test after timeout.
func (s *streamRecorder) waitUntil(t *testing.T, timeout time.Duration, ok func(body string, status int) bool, failure func() string) {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		s.mu.Lock()
		if ok(s.rec.Body.String(), s.rec.Code) {
			s.mu.Unlock()
			return
		}
		changed := s.changed
		s.mu.Unlock()
		select {
		case <-changed:
		case <-timer.C:
			t.Fatal(failure())
		}
	}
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
