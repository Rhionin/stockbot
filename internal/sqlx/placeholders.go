// Package sqlx holds small SQL-building helpers shared across packages.
package sqlx

import "strings"

// Placeholders returns n comma-separated "?" markers for an IN clause, or "" when n is not positive.
func Placeholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.TrimSuffix(strings.Repeat("?,", n), ",")
}
