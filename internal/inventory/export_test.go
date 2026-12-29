package inventory

// GroupSummariesSQL exposes the production groups query to the planner test.
func GroupSummariesSQL() (string, []any) {
	return groupSummariesQuery, repeatArg("h", groupSummariesParams)
}

// SetBeforeItemWrite runs fn in GetOrCreateItem just before its write transaction opens.
func (r *Pantry) SetBeforeItemWrite(fn func()) { r.beforeItemWrite = fn }
