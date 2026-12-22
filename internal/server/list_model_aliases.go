package server

import "github.com/Rhionin/stockbot/internal/shopping/listmodel"

type (
	shoppingProvision       = listmodel.Provision
	shoppingListReader      = listmodel.ListReader
	pantryLister            = listmodel.PantryLister
	providerCredentialVault = listmodel.CredentialVault
)

const cartRestartAfter = listmodel.CartRestartAfter
