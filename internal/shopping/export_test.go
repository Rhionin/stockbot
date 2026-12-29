package shopping

import "time"

// GroupMembersSQL exposes the production group-choice query to the planner test.
func GroupMembersSQL() (string, []any) {
	return groupMembersQuery, repeatHousehold("h", groupMembersParams)
}

// SetClock replaces the store's time source so tests control timestamps.
func (s *Store) SetClock(now func() time.Time) { s.now = now }

// SteppingClock returns a clock that advances one millisecond per call.
func SteppingClock() func() time.Time {
	t := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	return func() time.Time {
		t = t.Add(time.Millisecond)
		return t
	}
}

// SetBeforeRemoveWrite runs fn in RemoveItem just before its write transaction opens.
func (s *Store) SetBeforeRemoveWrite(fn func()) { s.beforeRemoveWrite = fn }
