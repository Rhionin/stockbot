package listmodel

import "sync"

var (
	faultMu                     sync.Mutex
	faultAfterHouseholdTripMeta func() error
	faultAfterBatchActiveSkips  func() error
	faultApplyZeroForTrip       func() error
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

func currentFault(slot *func() error) func() error {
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

// SetFaultApplyZeroForTripForTest makes ApplyZeroForTrip fail, for a handler test that checks the list request fails cleanly.
func SetFaultApplyZeroForTripForTest(fn func() error) (restore func()) {
	return swapFault(&faultApplyZeroForTrip, fn, errFaultNil)
}
