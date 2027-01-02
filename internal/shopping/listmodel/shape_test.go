package listmodel

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Rhionin/stockbot/internal/supply"
)

func TestWirePlanBasisSendsMonthsTargetUnits(t *testing.T) {
	units := 7
	pv := supply.LinePlanView{OnHand: 2, Short: 5, Target: supply.PlanTarget{Kind: "months", Value: 2, Par: 3, Units: &units}}
	raw, err := json.Marshal(WirePlanBasis(pv))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"target":{"kind":"months","value":2,"par":3,"units":7}`) {
		t.Fatalf("planBasis %s", raw)
	}
}

func TestWirePlanBasisOmitsUnitsUntilThePaceIsKnown(t *testing.T) {
	pv := supply.LinePlanView{OnHand: 1, Short: 1, Target: supply.PlanTarget{Kind: "months", Value: 2, Par: 3}}
	raw, err := json.Marshal(WirePlanBasis(pv))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"units"`) {
		t.Fatalf("planBasis %s", raw)
	}
}
