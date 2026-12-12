package server

import (
	"encoding/json"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/cart"
	"github.com/stretchr/testify/require"
)

func jsonTagsFromType(t *testing.T, typ reflect.Type) []string {
	t.Helper()
	var tags []string
	for i := 0; i < typ.NumField(); i++ {
		field := typ.Field(i)
		tag := field.Tag.Get("json")
		if tag == "" || tag == "-" {
			continue
		}
		name, _, _ := strings.Cut(tag, ",")
		if name == "" {
			name = field.Name
		}
		tags = append(tags, name)
	}
	sort.Strings(tags)
	return tags
}

func TestLastSendHandlerJSONMatchesContract(t *testing.T) {
	baseFields := []string{"providerId", "quantity", "attemptedAt"}
	want := append([]string(nil), baseFields...)
	want = append(want, "itemId", "entryId", "status", "reason")
	sort.Strings(want)

	var sample shoppingListSendResultEntry
	got := jsonTagsFromType(t, reflect.TypeOf(sample))
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("handler json tags %v\nwant %v", got, want)
	}

	entryID := "e-1"
	sample = shoppingListSendResultEntry{
		ItemID:      "i-1",
		EntryID:     &entryID,
		ProviderID:  "kroger",
		Status:      cart.PublicStatusFailed,
		Reason:      cart.PublicReasonBatchRejected,
		Quantity:    2,
		AttemptedAt: "2026-11-11T14:00:00Z",
	}
	raw, err := json.Marshal(sample)
	require.NoError(t, err)
	var doc map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &doc))
	var keys []string
	for k := range doc {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if strings.Join(keys, ",") != strings.Join(want, ",") {
		t.Fatalf("marshaled keys %v\nwant %v", keys, want)
	}
}
