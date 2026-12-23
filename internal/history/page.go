package history

import (
	"encoding/base64"
	"strconv"
	"strings"
	"time"
)

// Page selects which moves a product trail returns. The zero value is the
// newest trailLimit moves.
type Page struct {
	Limit  int
	Before string
}

const directionRank = "CASE m.direction WHEN 'out' THEN 0 WHEN 'in' THEN 1 ELSE 2 END"

type cursor struct {
	at   time.Time
	rank int
	id   string
}

func formatCursor(at time.Time, last Move) string {
	rank := 2
	switch last.Direction {
	case "out":
		rank = 0
	case "in":
		rank = 1
	}
	raw := at.UTC().Format(time.RFC3339Nano) + "|" + strconv.Itoa(rank) + "|" + last.ID
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func parseCursor(value string) (cursor, error) {
	bad := &InputError{Message: "That page of history is no longer available."}
	raw, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return cursor{}, bad
	}
	parts := strings.SplitN(string(raw), "|", 3)
	if len(parts) != 3 {
		return cursor{}, bad
	}
	at, err := time.Parse(time.RFC3339Nano, parts[0])
	if err != nil {
		return cursor{}, bad
	}
	rank, err := strconv.Atoi(parts[1])
	if err != nil || rank < 0 || rank > 2 || parts[2] == "" {
		return cursor{}, bad
	}
	return cursor{at: at, rank: rank, id: parts[2]}, nil
}
