package server

import "github.com/Rhionin/stockbot/internal/shopping/listmodel"

// SetFaultAfterConnectionReadForTest injects a fault after the household's provider connection is read in status mode.
func SetFaultAfterConnectionReadForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultAfterConnectionReadForTest(fn)
}

// SetFaultAfterHouseholdTripMetaForTest injects a fault before trip_seq is read.
func SetFaultAfterHouseholdTripMetaForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultAfterHouseholdTripMetaForTest(fn)
}

// SetFaultOnSupplySettingsSuccessForTest injects a fault after supply Settings succeeds in status mode.
func SetFaultOnSupplySettingsSuccessForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultOnSupplySettingsSuccessForTest(fn)
}

// SetFaultOnSupplyPlanViewSuccessForTest injects a fault after supply PlanView succeeds.
func SetFaultOnSupplyPlanViewSuccessForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultOnSupplyPlanViewSuccessForTest(fn)
}

// SetFaultAfterBatchActiveSkipsForTest injects a fault before the skip batch load.
func SetFaultAfterBatchActiveSkipsForTest(fn func() error) (restore func()) {
	return listmodel.SetFaultAfterBatchActiveSkipsForTest(fn)
}
