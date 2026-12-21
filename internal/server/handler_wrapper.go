package server

import (
	"bytes"
	"context"
	stdjson "encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/clientmsg"
	"github.com/go-json-experiment/json"
)

// maxJSONBodyBytes caps a JSON request. Inventory and scan payloads are small;
// a larger body is rejected instead of being buffered.
const maxJSONBodyBytes = 1 << 20

var pathParamRegExp = regexp.MustCompile(`\/{(.*?)}`)

// Request wraps handler input with context, body, and path parameters.
type Request[TBody, TPathParams any] struct {
	Context    context.Context
	Body       TBody
	PathParams TPathParams
	RawRequest *http.Request
}

// Created wraps a response value to signal a 201 Created status.
type Created struct {
	Value any
}

// SeeOther redirects the browser. Location must not carry a credential.
type SeeOther struct {
	Location string
}

// NoStoreJSON is a 200 response the browser must not cache.
type NoStoreJSON struct {
	Value any
}

// NoContent is a 204 response with an empty body.
type NoContent struct{}

type errorPayload struct {
	Error       string `json:"error"`
	Code        string `json:"code,omitempty"`
	Field       string `json:"field,omitempty"`
	Provider    string `json:"provider,omitempty"`
	Members     any    `json:"members,omitempty"`
	Suggestions any    `json:"suggestions,omitempty"`
	ItemID      string `json:"itemId,omitempty"`
	OnHand      *int   `json:"onHand,omitempty"`
	CheckReason string `json:"checkReason,omitempty"`
	Blockers    any    `json:"blockers,omitempty"`
	// AmountAvailable and AmountUnit are set only on a join prompt; a null
	// unit there means no total by size is offered.
	AmountAvailable *bool   `json:"amountAvailable,omitempty"`
	AmountUnit      *string `json:"amountUnit,omitempty"`
}

// handlerFunc is a handler function that takes a parsed request and returns a response.
type handlerFunc[TBody, TPathParams, TResp any] func(req Request[TBody, TPathParams]) (TResp, error)

// HandleJSON wraps a handler function with JSON parsing and response writing.
// Success defaults to 200 OK, or 201 Created if the response type is Created.
// Errors are converted to HTTP status codes via httpStatusFromError.
// The pattern is extracted from r.Pattern at runtime (Go 1.22+).
func HandleJSON[TBody, TPathParams, TResp any](fn handlerFunc[TBody, TPathParams, TResp]) http.HandlerFunc {
	return handleJSON(fn, bodyStandard)
}

// bodyMode picks how a wrapped route treats its request body.
type bodyMode int

const (
	// bodyStandard reads an optional body and answers a bad one with
	// "invalid request body".
	bodyStandard bodyMode = iota
	// bodyAccounts is the accounts API's contract: the body must be one valid
	// JSON value within the size limit, and any failure is the plain
	// validation sentence.
	bodyAccounts
	// bodyAccountsOptional is bodyAccounts, except an empty body is allowed.
	bodyAccountsOptional
	// bodyIgnored never reads the body.
	bodyIgnored
)

func handleJSON[TBody, TPathParams, TResp any](fn handlerFunc[TBody, TPathParams, TResp], mode bodyMode) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body TBody

		switch mode {
		case bodyIgnored:
		case bodyAccountsOptional:
			r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
			raw, err := io.ReadAll(r.Body)
			if err == nil && len(raw) > 0 {
				err = stdjson.Unmarshal(raw, &body)
			}
			if err != nil {
				writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
				return
			}
		case bodyAccounts:
			r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
			if err := stdjson.NewDecoder(r.Body).Decode(&body); err != nil {
				writeAccounts(w, r, &auth.Error{Code: auth.CodeValidation, Message: auth.SentenceValidation})
				return
			}
		default:
			if !readStandardBody(w, r, &body) {
				return
			}
		}

		pattern := r.Pattern
		pathParams, err := parsePathParams[TPathParams](r, pattern)
		if err != nil {
			writeError(w, r, http.StatusBadRequest, codeValidation, fmt.Sprintf("invalid path parameters: %v", err))
			return
		}

		req := Request[TBody, TPathParams]{
			Context:    r.Context(),
			Body:       body,
			PathParams: pathParams,
			RawRequest: r,
		}

		resp, err := fn(req)
		if err != nil {
			writeStatusError(r, w, httpStatusFromError(err), err)
			return
		}
		writeResponse(w, r, any(resp))
	}
}

func readStandardBody(w http.ResponseWriter, r *http.Request, body any) bool {
	if r.ContentLength > maxJSONBodyBytes {
		writeError(w, r, http.StatusBadRequest, codePayloadTooLarge, "request body is too large")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, r, http.StatusBadRequest, codePayloadTooLarge, "request body is too large")
			return false
		}
		writeError(w, r, http.StatusBadRequest, codeValidation, fmt.Sprintf("invalid request body: %v", err))
		return false
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, body); err != nil {
			writeError(w, r, http.StatusBadRequest, codeValidation, fmt.Sprintf("invalid request body: %v", err))
			return false
		}
	}
	return true
}

func writeResponse(w http.ResponseWriter, r *http.Request, resp any) {
	if self, ok := resp.(respondFunc); ok {
		self(w, r)
		return
	}
	if redir, ok := resp.(SeeOther); ok {
		http.Redirect(w, r, redir.Location, http.StatusSeeOther)
		return
	}
	if _, ok := resp.(NoContent); ok {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	status := http.StatusOK
	respData := resp

	if ns, ok := resp.(NoStoreJSON); ok {
		w.Header().Set("Cache-Control", "no-store")
		respData = ns.Value
	}

	if created, ok := resp.(Created); ok {
		status = http.StatusCreated
		respData = created.Value
	}

	if ns, ok := respData.(interface{ NoStore() bool }); ok && ns.NoStore() {
		w.Header().Set("Cache-Control", "no-store")
	}
	writeJSON(w, status, respData)
}

// parsePathParams extracts path parameters from the request using the pattern.
func parsePathParams[Pp any](r *http.Request, pattern string) (Pp, error) {
	matches := pathParamRegExp.FindAllStringSubmatch(pattern, -1)

	rawMap := map[string]string{}
	for _, match := range matches {
		rawMap[match[1]] = r.PathValue(match[1])
	}
	var pp Pp

	d, err := json.Marshal(rawMap)
	if err != nil {
		return pp, err
	}

	if err := json.Unmarshal(d, &pp); err != nil {
		return pp, err
	}
	return pp, nil
}

// writeJSON writes a JSON response with the given status code.
func writeJSON(w http.ResponseWriter, status int, data interface{}) {
	data = scrubImageURLs(data)
	if raw, ok := data.(interface{ RawJSON() ([]byte, error) }); ok {
		body, err := raw.RawJSON()
		if err != nil {
			slog.Error("encoding JSON response failed", "error", err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		if _, err := w.Write(body); err != nil {
			slog.Error("writing JSON response failed", "error", err)
		}
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.MarshalWrite(w, data); err != nil {
		slog.Error("encoding JSON response failed", "error", err)
	}
}

// writeError writes a JSON error response with a fixed sentence and code.
func writeError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	writeStatusError(r, w, status, &HTTPError{Code: status, Message: message, ErrorCode: code})
}

// writeExemptError writes a JSON error with no code. The browser tunnel is
// the only caller. A code on that body is a contract change.
func writeExemptError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, errorPayload{Error: message})
}

// writeStatusError is the one writer for app error responses. r must not be
// nil: a 5xx is logged and reported with its route, and a request whose own
// context is done gets no body because the client has hung up.
//
// A 4xx carries the HTTPError's sentence, code and details. When the error
// did not name a sentence or code, the defaults for its status are used, so
// text from a lower layer never reaches the client.
//
// A 5xx carries only a sentence and a code, plus the provider on
// provider_unavailable. A classified busy or no-space failure keeps its own
// sentence. Every other 5xx uses the generic sentence and code internal.
// Driver text stays in the server log.
func writeStatusError(r *http.Request, w http.ResponseWriter, status int, err error) {
	// A deadline or cancel is the client hanging up only when this request's
	// own context is already done. The same error on a live request is a
	// server failure: it is logged and reported, and the client gets a 500.
	if r.Context().Err() != nil && (errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)) {
		slog.Info("request canceled", "method", r.Method, "route", requestRoute(r))
		return
	}
	var httpErr *HTTPError
	errors.As(err, &httpErr)
	var payload errorPayload
	if status >= 500 {
		reportServerError(r, err)
		logServerError(r, err, httpErr)
		payload = serverErrorPayload(err, httpErr)
	} else {
		payload = clientErrorPayload(status, httpErr)
	}
	if status == http.StatusTooManyRequests && httpErr != nil && httpErr.Retry > 0 {
		secs := int(httpErr.Retry.Seconds())
		if secs < 1 {
			secs = 1
		}
		w.Header().Set("Retry-After", strconv.Itoa(secs))
	}
	writeJSON(w, status, payload)
}

func clientErrorPayload(status int, httpErr *HTTPError) errorPayload {
	payload := errorPayload{Error: defaultClientSentence(status), Code: defaultClientCode(status)}
	if httpErr == nil {
		return payload
	}
	if httpErr.Message != "" {
		payload.Error = httpErr.Message
	}
	if httpErr.ErrorCode != "" {
		payload.Code = httpErr.ErrorCode
	}
	payload.Field = httpErr.Field
	payload.Provider = httpErr.Provider
	payload.Members = httpErr.Members
	payload.Suggestions = httpErr.Suggestions
	payload.ItemID = httpErr.ItemID
	payload.OnHand = httpErr.OnHand
	payload.CheckReason = httpErr.CheckReason
	payload.Blockers = httpErr.Blockers
	payload.AmountAvailable = httpErr.AmountAvailable
	payload.AmountUnit = httpErr.AmountUnit
	return payload
}

// serverErrorPayload builds a 5xx body from scratch, so no detail meant for a
// 4xx can ride along on a server failure.
func serverErrorPayload(err error, httpErr *HTTPError) errorPayload {
	switch {
	case previewNoSpace(httpErr):
		return errorPayload{Error: clientmsg.PreviewNoSpace, Code: codeInternal}
	case sqliteBusy(err) || sqliteNoSpace(err):
		message, code, _ := serverClientPayload(err, "")
		return errorPayload{Error: message, Code: code}
	case httpErr != nil && httpErr.Message != "" &&
		(httpErr.ErrorCode == codeProviderUnavailable || httpErr.ErrorCode == codeStoreAppUnreachable):
		return errorPayload{Error: httpErr.Message, Code: httpErr.ErrorCode, Provider: httpErr.Provider}
	default:
		return errorPayload{Error: clientmsg.Generic, Code: codeInternal}
	}
}

// previewNoSpace is a preview copy that cannot be written. It keeps its own
// sentence and is not logged as a full database.
func previewNoSpace(httpErr *HTTPError) bool {
	return httpErr != nil && httpErr.Message == clientmsg.PreviewNoSpace
}

// logServerError writes the one server line for a 5xx. A full disk has its
// own warning line, without the driver text.
func logServerError(r *http.Request, err error, httpErr *HTTPError) {
	if sqliteNoSpace(err) && !previewNoSpace(httpErr) {
		logNoSpace(r, err)
		return
	}
	if errors.Is(err, context.Canceled) {
		slog.Info("request canceled", "method", r.Method, "route", requestRoute(r))
		return
	}
	logged := ""
	if err != nil {
		logged = err.Error()
	}
	if httpErr != nil && httpErr.Err != nil {
		logged = httpErr.Err.Error()
	}
	slog.Error("request failed", "error", logged, "method", r.Method, "route", requestRoute(r))
}

// apiErrors turns a router miss on /api into JSON. A matched route, including
// a trailing-slash redirect, is passed through. /health is not wrapped, so a
// wrong method there stays the router's plain text.
func apiErrors(next *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, pattern := next.Handler(r); pattern != "" {
			next.ServeHTTP(w, r)
			return
		}
		probe := &captureResponse{header: make(http.Header)}
		next.ServeHTTP(probe, r)
		if probe.code == http.StatusMethodNotAllowed {
			if allow := probe.header.Get("Allow"); allow != "" {
				w.Header().Set("Allow", allow)
			}
			writeError(w, r, http.StatusMethodNotAllowed, codeMethodNotAllowed, "Method not allowed.")
			return
		}
		writeError(w, r, http.StatusNotFound, codeNotFound, "Not found.")
	})
}

// captureResponse records a probe of the router's own 404 or 405.
type captureResponse struct {
	header http.Header
	code   int
	body   bytes.Buffer
}

func (c *captureResponse) Header() http.Header { return c.header }

func (c *captureResponse) WriteHeader(status int) {
	if c.code == 0 {
		c.code = status
	}
}

func (c *captureResponse) Write(p []byte) (int, error) {
	if c.code == 0 {
		c.code = http.StatusOK
	}
	return c.body.Write(p)
}
