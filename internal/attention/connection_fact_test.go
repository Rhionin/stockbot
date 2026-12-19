package attention

import (
	"testing"

	"github.com/Rhionin/stockbot/internal/shopping"
	"github.com/Rhionin/stockbot/internal/supply"
)

func connectionInput(key, block string, sendable bool) EvaluateInput {
	in := baseEvaluateInput()
	in.ProviderID = "kroger"
	in.UnpurchasedStaged[key] = 1
	in.ConnectionBlock = block
	if sendable {
		in.Sendable = map[string]struct{}{key: {}}
	}
	return in
}

func evaluateLine(t *testing.T, in EvaluateInput, key string) *NeedsAttention {
	t.Helper()
	perLine, _ := Evaluate(in)
	na := perLine[key]
	if na == nil {
		t.Fatalf("no attention for %s", key)
	}
	return na
}

// A9: the emittable set is the seven values; no connection reason appears
// without a connection block, whatever the send rows and plan views say.
func TestConnectionReasonsNeedBlock(t *testing.T) {
	if got := len(EmittableReasonStrings()); got != 7 {
		t.Fatalf("emittable reasons = %d want 7", got)
	}
	if len(emittableReasons) != 7 {
		t.Fatalf("emittableReasons = %d want 7", len(emittableReasons))
	}
	if isEmittable(ReasonProbableMiss) {
		t.Fatal("probable_miss must stay reserved")
	}
	key := shopping.ItemLineKey("x")
	cases := map[string]func(*EvaluateInput){
		"plain": func(*EvaluateInput) {},
		"send_failed_reconnect": func(in *EvaluateInput) {
			in.SendByLine[key] = []SendResultRow{{ItemID: "x", Status: "failed", Reason: "reconnect_required", AttemptedAt: "2026-01-01T00:00:00Z"}}
		},
		"store_sign_in": func(in *EvaluateInput) {
			in.SendByLine[key] = []SendResultRow{{ItemID: "x", Status: "failed", Reason: "store_sign_in", AttemptedAt: "2026-01-01T00:00:00Z"}}
		},
		"not_planned": func(in *EvaluateInput) {
			in.PlanViews[key] = supply.LinePlanView{GroupID: "g", Excluded: "no_product_picked"}
		},
	}
	for name, apply := range cases {
		t.Run(name, func(t *testing.T) {
			in := connectionInput(key, "", true)
			apply(&in)
			perLine, groups := Evaluate(in)
			assertEmittableAttention(t, perLine, groups)
			if name == "plain" && (perLine[key] != nil || len(groups) != 0) {
				t.Fatalf("no block and no facts must be quiet: %#v %#v", perLine[key], groups)
			}
			if na := perLine[key]; na != nil {
				if na.Reason == ReasonNotConnected || na.Reason == ReasonReconnectRequired {
					t.Fatalf("connection reason without block: %#v", na)
				}
				for _, o := range na.Others {
					if o == ReasonNotConnected || o == ReasonReconnectRequired {
						t.Fatalf("connection other without block: %#v", na)
					}
				}
			}
			for _, g := range groups {
				if g.Reason == ReasonNotConnected || g.Reason == ReasonReconnectRequired {
					t.Fatalf("connection group without block: %#v", g)
				}
			}
		})
	}
}

func TestConnectionReasonEmittedForSendableLine(t *testing.T) {
	key := shopping.ItemLineKey("x")
	for _, block := range []string{"not_connected", "reconnect_required"} {
		t.Run(block, func(t *testing.T) {
			perLine, groups := Evaluate(connectionInput(key, block, true))
			na := perLine[key]
			if na == nil || string(na.Reason) != block || na.Detail != "" {
				t.Fatalf("got %#v", na)
			}
			if len(groups) != 1 || string(groups[0].Reason) != block || groups[0].Count != 1 {
				t.Fatalf("groups %#v", groups)
			}
			assertEmittableAttention(t, perLine, groups)
		})
	}
}

// A12: a block with a line that cannot be sent adds no connection reason, and
// the send facts still apply.
func TestConnectionBlockIgnoredForUnsendableLine(t *testing.T) {
	key := shopping.ItemLineKey("x")
	in := connectionInput(key, "not_connected", false)
	in.SendByLine[key] = []SendResultRow{{ItemID: "x", Status: "failed", Reason: "api_error", AttemptedAt: "2026-01-01T00:00:00Z"}}
	na := evaluateLine(t, in, key)
	if na.Reason != ReasonSendFailed || len(na.Others) != 0 {
		t.Fatalf("got %#v", na)
	}

	in = connectionInput(key, "not_connected", false)
	perLine, groups := Evaluate(in)
	if perLine[key] != nil || len(groups) != 0 {
		t.Fatalf("unsendable line with only a block: %#v %#v", perLine[key], groups)
	}
}

func TestConnectionReasonOutranksSendFacts(t *testing.T) {
	key := shopping.ItemLineKey("x")
	sendRow := []SendResultRow{{ItemID: "x", Status: "failed", Reason: "reconnect_required", AttemptedAt: "2026-01-01T00:00:00Z"}}

	in := connectionInput(key, "reconnect_required", true)
	in.SendByLine[key] = sendRow
	na := evaluateLine(t, in, key)
	if na.Reason != ReasonReconnectRequired || len(na.Others) != 1 || na.Others[0] != ReasonSendFailed {
		t.Fatalf("got %#v", na)
	}

	in = connectionInput(key, "", true)
	in.SendByLine[key] = sendRow
	na = evaluateLine(t, in, key)
	if na.Reason != ReasonSendFailed || na.Detail != "reconnect_required" {
		t.Fatalf("stored send row must stay send_failed: %#v", na)
	}
}

func TestConnectionFix(t *testing.T) {
	key := shopping.GroupLineKey("G")
	for _, owner := range []bool{true, false} {
		in := connectionInput(key, "not_connected", true)
		in.ViewerIsOwner = owner
		in.PlanViewEntryByKey[key] = PlanEntryIDs{EntryID: "e1", GroupID: "G"}
		fix := evaluateLine(t, in, key).Fix
		if fix.Code != "connect_store" || fix.Allowed != owner {
			t.Fatalf("owner=%v fix %#v", owner, fix)
		}
		if owner && fix.Who != nil {
			t.Fatalf("owner fix has who %#v", fix.Who)
		}
		if !owner && (fix.Who == nil || fix.Who.Role != "owner") {
			t.Fatalf("member fix who %#v", fix.Who)
		}
		if fix.Target.ProviderID == nil || *fix.Target.ProviderID != "kroger" ||
			fix.Target.GroupID == nil || *fix.Target.GroupID != "G" ||
			fix.Target.EntryID != nil || fix.Target.ProductID != nil {
			t.Fatalf("target %#v", fix.Target)
		}
	}
}

func TestConnectionBlockRespectsExemptAndShort(t *testing.T) {
	key := shopping.ItemLineKey("x")
	in := connectionInput(key, "not_connected", true)
	in.Skipped[key] = struct{}{}
	if perLine, _ := Evaluate(in); perLine[key] != nil {
		t.Fatalf("exempt line %#v", perLine[key])
	}
	in = connectionInput(key, "not_connected", true)
	in.UnpurchasedStaged[key] = 0
	in.PlanViews[key] = supply.LinePlanView{}
	if perLine, _ := Evaluate(in); perLine[key] != nil {
		t.Fatalf("not-short line %#v", perLine[key])
	}
}
