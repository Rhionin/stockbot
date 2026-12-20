package listmodel

import (
	"context"
	"database/sql"
	"sync"

	"github.com/Rhionin/stockbot/internal/supply"
	"github.com/Rhionin/stockbot/internal/tenant"
)

type nameLookup func(context.Context, *sql.DB, tenant.Scope, map[string]supply.LinePlanView) (map[string]string, error)

var (
	faultMu                     sync.Mutex
	faultAfterHouseholdTripMeta func() error
	faultAfterBatchActiveSkips  func() error
	productNamesHook            nameLookup
	groupNamesHook              nameLookup
)

func swapFault[T any](slot *T, fn T, isNil func(T) bool) (restore func()) {
	faultMu.Lock()
	prev := *slot
	if !isNil(fn) && !isNil(prev) {
		panic("a test fault hook is already installed; restore it with t.Cleanup before installing another")
	}
	*slot = fn
	faultMu.Unlock()
	return func() {
		faultMu.Lock()
		*slot = prev
		faultMu.Unlock()
	}
}

func errFaultNil(f func() error) bool { return f == nil }
func lookupNil(f nameLookup) bool     { return f == nil }

func currentFault(slot *func() error) func() error {
	faultMu.Lock()
	defer faultMu.Unlock()
	return *slot
}

func currentLookup(slot *nameLookup) nameLookup {
	faultMu.Lock()
	defer faultMu.Unlock()
	return *slot
}

// SetFaultAfterHouseholdTripMetaForTest injects a fault before trip_seq is read.
func SetFaultAfterHouseholdTripMetaForTest(fn func() error) (restore func()) {
	return swapFault(&faultAfterHouseholdTripMeta, fn, errFaultNil)
}

// SetFaultAfterBatchActiveSkipsForTest injects a fault before the skip batch load.
func SetFaultAfterBatchActiveSkipsForTest(fn func() error) (restore func()) {
	return swapFault(&faultAfterBatchActiveSkips, fn, errFaultNil)
}

// SetProductNamesLookupForTest replaces the off-list product name lookup.
func SetProductNamesLookupForTest(fn func(context.Context, *sql.DB, tenant.Scope, map[string]supply.LinePlanView) (map[string]string, error)) (restore func()) {
	return swapFault(&productNamesHook, nameLookup(fn), lookupNil)
}

// SetGroupNamesLookupForTest replaces the off-list group name lookup.
func SetGroupNamesLookupForTest(fn func(context.Context, *sql.DB, tenant.Scope, map[string]supply.LinePlanView) (map[string]string, error)) (restore func()) {
	return swapFault(&groupNamesHook, nameLookup(fn), lookupNil)
}
