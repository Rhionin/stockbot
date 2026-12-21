package api

import (
	"github.com/Rhionin/stockbot/internal/group"
	"github.com/Rhionin/stockbot/internal/supply"
)

// GroupView is one group plus its pace and the household default it follows
// when it has no goal. Usage is null until there is a pace.
type GroupView struct {
	group.Group   `json:",inline"`
	Usage         *supply.Usage `json:"usage"`
	DefaultKind   string        `json:"defaultKind" tstype:"GroupDefaultKind"`
	DefaultMonths int           `json:"defaultMonths"`
}
