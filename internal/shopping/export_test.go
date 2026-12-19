package shopping

// GroupMembersSQL exposes the production group-choice query to the planner test.
func GroupMembersSQL() (string, []any) {
	return groupMembersQuery, repeatHousehold("h", groupMembersParams)
}
