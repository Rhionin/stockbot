package server

import (
	"sync"

	"github.com/Rhionin/stockbot/internal/shopping/listmodel"
)

var (
	listFaultMu                  sync.Mutex
	faultOnSupplySettingsSuccess func() error
	faultOnSupplyPlanViewSuccess func() error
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

// SetFaultAfterHouseholdTripMetaForTest injects a fault before trip_seq is read.
func SetFaultAfterHouseholdTripMetaForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultAfterHouseholdTripMetaForTest(fn)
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

// SetFaultAfterBatchActiveSkipsForTest injects a fault before the skip batch load.
func SetFaultAfterBatchActiveSkipsForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultAfterBatchActiveSkipsForTest(fn)
}
