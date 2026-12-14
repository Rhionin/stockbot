// Package diagnostic tracks timed operations within a request.
package diagnostic

import (
	"context"
	"errors"
	"time"
)

type Operation string

const (
	HTTPHandler               Operation = "http.handler"
	GroupSuggestionsBegin     Operation = "group.suggestions.begin"
	GroupSuggestionsSeed      Operation = "group.suggestions.seed"
	GroupSuggestionsCommit    Operation = "group.suggestions.commit"
	GroupSuggestionsReconcile Operation = "group.suggestions.reconcile"
	GroupSuggestionsLoad      Operation = "group.suggestions.load"
	GroupSuggestionsMembers   Operation = "group.suggestions.members"
	ProductRefreshLoad        Operation = "product.refresh.load"
	ProductRefreshUpstream    Operation = "product.refresh.upstream"
	ProductRefreshMark        Operation = "product.refresh.mark"
	ProductRefreshSave        Operation = "product.refresh.save"
	ProductRefreshTags        Operation = "product.refresh.tags"
	ProductRefreshReload      Operation = "product.refresh.reload"
	ProductRefreshOverlay     Operation = "product.refresh.overlay"
)

func (op Operation) Valid() bool {
	switch op {
	case HTTPHandler, GroupSuggestionsBegin, GroupSuggestionsSeed, GroupSuggestionsCommit,
		GroupSuggestionsReconcile, GroupSuggestionsLoad, GroupSuggestionsMembers,
		ProductRefreshLoad, ProductRefreshUpstream, ProductRefreshMark, ProductRefreshSave,
		ProductRefreshTags, ProductRefreshReload, ProductRefreshOverlay:
		return true
	}
	return false
}

type recorderKey struct{}

type Recorder func(Operation, time.Duration, error)

func WithRecorder(ctx context.Context, record Recorder) context.Context {
	return context.WithValue(ctx, recorderKey{}, record)
}

type Step struct {
	op     Operation
	start  time.Time
	record Recorder
}

func Start(ctx context.Context, op Operation) Step {
	record, _ := ctx.Value(recorderKey{}).(Recorder)
	if record == nil {
		return Step{}
	}
	return Step{op: op, start: time.Now(), record: record}
}

func (s Step) End(err error) error {
	if s.record == nil {
		return err
	}
	s.record(s.op, time.Since(s.start), err)
	if err == nil {
		return nil
	}
	return &operationError{op: s.op, cause: err}
}

type operationError struct {
	op    Operation
	cause error
}

func (e *operationError) Error() string { return e.cause.Error() }
func (e *operationError) Unwrap() error { return e.cause }

func FailedOperation(err error) Operation {
	var failure *operationError
	if errors.As(err, &failure) {
		return failure.op
	}
	return HTTPHandler
}
