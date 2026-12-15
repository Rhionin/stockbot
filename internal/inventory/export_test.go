package inventory

// GroupSummariesSQL exposes the production groups query to the planner test.
func GroupSummariesSQL() (string, []any) {
	return groupSummariesQuery, repeatArg("h", groupSummariesParams)
}
