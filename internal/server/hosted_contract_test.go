package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/inventory"
	"github.com/Rhionin/stockbot/internal/product"
	"github.com/Rhionin/stockbot/internal/syncsnap"
)

// hostedErrorCodes is every code the hosted API can return. shared/contract.ts
// lists the same codes for the clients.
var hostedErrorCodes = []string{
	auth.CodeBusy,
	auth.CodeNoSpace,
	auth.CodeUnauthorized,
	"request_origin_rejected",
	"forbidden_role",
	"forbidden_owner",
	auth.CodeForbiddenOperator,
	"household_not_found",
	"invalid_input",
	auth.CodeNotFound,
	auth.CodeConflict,
	"invite_expired",
	auth.CodeValidation,
	inventory.CodeNotPending,
	inventory.CodeProductUnresolved,
	inventory.CodeNoneOnHand,
	inventory.CodeInstanceGone,
	inventory.CodeNoItem,
	inventory.CodeLinkTargetGone,
	inventory.CodeScanNotFound,
	inventory.CodeDirectionUnset,
	inventory.CodeUnitCountRange,
	inventory.CodeInternal,
	"last_owner",
	"household_not_empty",
	auth.CodeConfirm,
	auth.CodeRateLimited,
	auth.CodeTooLarge,
	"invite_required",
	"reset_expired",
	"account_exists",
	"device_revoked",
	"upgrade_required",
	"store_name_taken",
	"store_already_linked",
	"store_not_linked",
	"store_check_failed",
	"store_check_unavailable",
	codeKrogerNotConnected,
	codeStoreAppKeysRejected,
	codeStoreAppUnreachable,
	codeStoreDisabled,
	codeReconnectRequired,
	codeProviderUnavailable,
	codeListStale,
	"read_only",
}

// contractExtraRoutes are routes the accounts router serves that the
// contract's endpoint index does not list.
var contractExtraRoutes = map[string]bool{
	"DELETE /api/sessions/{}":                 true,
	"GET /api/operator/alerts":                true,
	"GET /api/export/{}/download":             true,
	"GET /api/export/{}/stockbot-export.json": true,
	"GET /api/export/{}/items.csv":            true,
	"GET /api/export/{}/shopping-list.csv":    true,
	"GET /api/households/{}/export":           true,
	"GET /api/household/exports/{}/download":  true,
	"POST /api/household/exports":             true,
	"GET /api/household/exports/{}":           true,
}

func contractRepoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	return filepath.Join(filepath.Dir(file), "..", "..")
}

func readContractFile(t *testing.T, parts ...string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(append([]string{contractRepoRoot(t)}, parts...)...))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func parseHostedErrorCodes(ts string) []string {
	found := regexp.MustCompile(`(?s)export type HostedErrorCode =\s*([^;]+);`).FindStringSubmatch(ts)
	if found == nil {
		return nil
	}
	var codes []string
	for _, match := range regexp.MustCompile(`'([a-z0-9_]+)'`).FindAllStringSubmatch(found[1], -1) {
		codes = append(codes, match[1])
	}
	return codes
}

var wildcardPattern = regexp.MustCompile(`\{[^}]*\}`)

func normalizeRoute(pattern string) string {
	return wildcardPattern.ReplaceAllString(pattern, "{}")
}

// parseEndpointIndex returns the routes the contract serves today. Lines
// marked "not served yet" are planned work.
func parseEndpointIndex(t *testing.T, doc string) []string {
	t.Helper()
	lines := strings.Split(doc, "\n")
	start := -1
	for i, line := range lines {
		if line == "endpoint-index" {
			start = i
			break
		}
	}
	if start < 0 {
		t.Fatal("endpoint index is missing from the contract")
	}
	var routes []string
	for _, line := range lines[start+1:] {
		if strings.HasPrefix(line, "```") {
			break
		}
		line = strings.TrimSpace(line)
		if line == "" || strings.Contains(line, "not served yet") {
			continue
		}
		routes = append(routes, normalizeRoute(line))
	}
	return routes
}

func sortedCopy(in []string) []string {
	out := append([]string(nil), in...)
	sort.Strings(out)
	return out
}

func TestHostedErrorCodesMatchSharedContract(t *testing.T) {
	tsCodes := parseHostedErrorCodes(readContractFile(t, "shared", "contract.ts"))
	if len(tsCodes) == 0 {
		t.Fatal("shared/contract.ts has no HostedErrorCode list")
	}
	got, want := strings.Join(sortedCopy(hostedErrorCodes), ","), strings.Join(sortedCopy(tsCodes), ",")
	if got != want {
		t.Fatalf("server codes and shared/contract.ts differ\nserver: %s\nts:     %s", got, want)
	}
}

func TestHostedRoutesMatchEndpointIndex(t *testing.T) {
	db := setupTestDB(t)
	apiMux, _, _ := newAPIMux(product.NewCatalog(db), nil, nil, db, nil)
	served, err := patternsServed(apiMux)
	if err != nil {
		t.Fatal(err)
	}
	live := map[string]bool{}
	for pattern := range served {
		live[normalizeRoute(pattern)] = true
	}

	// The sentry tunnel is on the root mux, not the API mux.
	live["POST /api/sentry-tunnel"] = true

	indexed := map[string]bool{}
	for _, route := range parseEndpointIndex(t, readContractFile(t, "docs", "design", "api-contract.md")) {
		indexed[route] = true
	}
	if len(indexed) == 0 {
		t.Fatal("endpoint index is empty")
	}
	for route := range indexed {
		if !live[route] {
			t.Errorf("contract route %q is not registered on the server", route)
		}
	}

	accountsMux := http.NewServeMux()
	registerAccounts(accountsMux, nil)
	hosted, err := patternsServed(accountsMux)
	if err != nil {
		t.Fatal(err)
	}
	for pattern := range hosted {
		route := normalizeRoute(pattern)
		if !indexed[route] && !contractExtraRoutes[route] {
			t.Errorf("hosted route %q is registered but not in the contract's endpoint index", route)
		}
	}
}

func TestPiSyncSnapshotFixture(t *testing.T) {
	root := contractRepoRoot(t)
	raw, err := os.ReadFile(filepath.Join(root, "frontend", "src", "api", "fixtures", "pi-sync-snapshot.json"))
	if err != nil {
		t.Fatal(err)
	}
	var snap syncsnap.Snapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		t.Fatal(err)
	}
	if len(snap.Products) == 0 || snap.Products[0].Name != "Chickpeas" || len(snap.Products[0].Barcodes) != 1 || snap.Products[0].Barcodes[0] != "000111222333" {
		t.Fatalf("fixture is not the Pi snapshot shape: %+v", snap.Products)
	}
	if len(snap.Groups) == 0 || len(snap.Instances) == 0 || len(snap.Moves) == 0 || len(snap.ShoppingList) == 0 || len(snap.Removals) == 0 {
		t.Fatal("fixture is missing a Pi snapshot collection")
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if _, ok := doc["legacyUserId"]; ok {
		t.Fatal("legacyUserId is optional and the fixture omits it")
	}
	if _, ok := doc["schemaVersion"]; ok {
		t.Fatal("a Pi snapshot has no schemaVersion")
	}
	doc["legacyUserId"] = "user-1"
	again, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	var withUser syncsnap.Snapshot
	if err := json.Unmarshal(again, &withUser); err != nil {
		t.Fatal(err)
	}
	if withUser.Products[0].Name != "Chickpeas" {
		t.Fatal("adding legacyUserId rejected the Pi snapshot")
	}
}

type pairingVector struct {
	Input      string  `json:"input"`
	Normalized *string `json:"normalized"`
	LooksLike  bool    `json:"looksLike"`
	Pairing    bool    `json:"pairing"`
	GTIN       bool    `json:"gtin"`
}

const (
	pairingPayloadAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	pairingCheckAlphabet   = pairingPayloadAlphabet + "*~$=U"
)

var (
	pairingGrammar = regexp.MustCompile(`^SBP-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z*~$=U]$`)
	productBarcode = regexp.MustCompile(`^\d{1,14}$`)
)

func trimASCIIWhitespace(s string) string {
	return strings.Trim(s, " \t\n\v\f\r")
}

func normalizePairingCode(input string) (string, bool) {
	trimmed := trimASCIIWhitespace(input)
	var b strings.Builder
	for _, r := range trimmed {
		if r > 127 {
			return "", false
		}
		if r >= 'a' && r <= 'z' {
			r -= 32
		}
		switch r {
		case 'O':
			r = '0'
		case 'I', 'L':
			r = '1'
		}
		b.WriteRune(r)
	}
	return b.String(), true
}

func pairingCheckCharacter(payload string) (byte, bool) {
	var value uint64
	for i := 0; i < len(payload); i++ {
		digit := strings.IndexByte(pairingPayloadAlphabet, payload[i])
		if digit < 0 {
			return 0, false
		}
		value = value*32 + uint64(digit)
	}
	return pairingCheckAlphabet[value%37], true
}

func looksLikePairingCode(input string) bool {
	code, ok := normalizePairingCode(input)
	return ok && pairingGrammar.MatchString(code)
}

func isPairingCode(input string) bool {
	code, ok := normalizePairingCode(input)
	if !ok || !pairingGrammar.MatchString(code) {
		return false
	}
	check, ok := pairingCheckCharacter(code[4:8] + code[9:13])
	return ok && code[14] == check
}

func isProductBarcode(input string) bool {
	return productBarcode.MatchString(trimASCIIWhitespace(input))
}

func TestPairingCodeFixture(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(contractRepoRoot(t), "testdata", "pairing-codes.json"))
	if err != nil {
		t.Fatal(err)
	}
	var vectors []pairingVector
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	if len(vectors) == 0 {
		t.Fatal("pairing fixture is empty")
	}
	for _, vector := range vectors {
		got, ok := normalizePairingCode(vector.Input)
		switch {
		case vector.Normalized == nil && ok:
			t.Fatalf("%q normalized to %q, want reject", vector.Input, got)
		case vector.Normalized != nil && (!ok || got != *vector.Normalized):
			t.Fatalf("%q normalized to %q ok=%v, want %q", vector.Input, got, ok, *vector.Normalized)
		}
		if looksLikePairingCode(vector.Input) != vector.LooksLike {
			t.Fatalf("%q looksLike %v, want %v", vector.Input, looksLikePairingCode(vector.Input), vector.LooksLike)
		}
		if isPairingCode(vector.Input) != vector.Pairing {
			t.Fatalf("%q pairing %v, want %v", vector.Input, isPairingCode(vector.Input), vector.Pairing)
		}
		if isProductBarcode(vector.Input) != vector.GTIN {
			t.Fatalf("%q gtin %v, want %v", vector.Input, isProductBarcode(vector.Input), vector.GTIN)
		}
		if (isPairingCode(vector.Input) || looksLikePairingCode(vector.Input)) && isProductBarcode(vector.Input) {
			t.Fatalf("%q is both a pairing code and a product barcode", vector.Input)
		}
	}
	sawNBSP := false
	for _, vector := range vectors {
		if !strings.ContainsRune(vector.Input, '\u00a0') {
			continue
		}
		sawNBSP = true
		got, ok := normalizePairingCode(vector.Input)
		if ok {
			t.Fatalf("U+00A0 pad %q normalized to %q", vector.Input, got)
		}
		if vector.Normalized != nil || vector.LooksLike || vector.Pairing || vector.GTIN {
			t.Fatalf("U+00A0 pad %q must be rejected", vector.Input)
		}
	}
	if !sawNBSP {
		t.Fatal("pairing fixture has no U+00A0 row")
	}
}
