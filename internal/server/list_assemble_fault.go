package server

import "sync"

var (
	listFaultMu                  sync.Mutex
	faultAfterHouseholdTripMeta  func() error
	faultAfterBatchActiveSkips   func() error
	faultOnSupplySettingsSuccess func() error
	faultOnSupplyPlanViewSuccess func() error
	faultAfterBatchOffListNames  func() error
	faultAfterConnectionRead     func() error
)

// SetFaultAfterConnectionReadForTest injects a fault after the household's provider connection is read in status mode.
func SetFaultAfterConnectionReadForTest(fn func() error) (restore func()) {
	listFaultMu.Lock()
	prev := faultAfterConnectionRead
	if fn != nil && prev != nil {
		panic("a test fault hook is already installed; restore it with t.Cleanup before installing another")
	}
	faultAfterConnectionRead = fn
	listFaultMu.Unlock()
	return func() {
		listFaultMu.Lock()
		faultAfterConnectionRead = prev
		listFaultMu.Unlock()
	}
}

// SetFaultAfterHouseholdTripMetaForTest injects a fault after trip_seq is read.
func SetFaultAfterHouseholdTripMetaForTest(fn func() error) (restore func()) {
	listFaultMu.Lock()
	prev := faultAfterHouseholdTripMeta
	if fn != nil && prev != nil {
		panic("a test fault hook is already installed; restore it with t.Cleanup before installing another")
	}
	faultAfterHouseholdTripMeta = fn
	listFaultMu.Unlock()
	return func() {
		listFaultMu.Lock()
		faultAfterHouseholdTripMeta = prev
		listFaultMu.Unlock()
	}
}

// SetFaultOnSupplySettingsSuccessForTest injects a fault after supply Settings succeeds in status mode.
func SetFaultOnSupplySettingsSuccessForTest(fn func() error) (restore func()) {
	listFaultMu.Lock()
	prev := faultOnSupplySettingsSuccess
	if fn != nil && prev != nil {
		panic("a test fault hook is already installed; restore it with t.Cleanup before installing another")
	}
	faultOnSupplySettingsSuccess = fn
	listFaultMu.Unlock()
	return func() {
		listFaultMu.Lock()
		faultOnSupplySettingsSuccess = prev
		listFaultMu.Unlock()
	}
}

// SetFaultOnSupplyPlanViewSuccessForTest injects a fault after supply PlanView succeeds.
func SetFaultOnSupplyPlanViewSuccessForTest(fn func() error) (restore func()) {
	listFaultMu.Lock()
	prev := faultOnSupplyPlanViewSuccess
	if fn != nil && prev != nil {
		panic("a test fault hook is already installed; restore it with t.Cleanup before installing another")
	}
	faultOnSupplyPlanViewSuccess = fn
	listFaultMu.Unlock()
	return func() {
		listFaultMu.Lock()
		faultOnSupplyPlanViewSuccess = prev
		listFaultMu.Unlock()
	}
}

// SetFaultAfterBatchActiveSkipsForTest injects a fault after skip batch load succeeds.
func SetFaultAfterBatchActiveSkipsForTest(fn func() error) (restore func()) {
	listFaultMu.Lock()
	prev := faultAfterBatchActiveSkips
	if fn != nil && prev != nil {
		panic("a test fault hook is already installed; restore it with t.Cleanup before installing another")
	}
	faultAfterBatchActiveSkips = fn
	listFaultMu.Unlock()
	return func() {
		listFaultMu.Lock()
		faultAfterBatchActiveSkips = prev
		listFaultMu.Unlock()
	}
}
