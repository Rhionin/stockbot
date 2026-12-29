package server

import (
	"github.com/Rhionin/stockbot/internal/auth"
	"github.com/Rhionin/stockbot/internal/store"
)

type storeTagsBody struct {
	StoreIDs []string `json:"storeIds"`
}

type productTagsPath struct {
	ID string `json:"id"`
}

// StoreTagsHandler reads and writes where-to-buy tags on products and groups.
type StoreTagsHandler struct {
	Stores *store.Catalog
}

func (h *StoreTagsHandler) GetProduct(req Request[struct{}, productTagsPath]) (store.ProductTags, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return store.ProductTags{}, InternalError(err)
	}
	out, err := h.Stores.ProductTags(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return store.ProductTags{}, storeErr(err)
	}
	return out, nil
}

func (h *StoreTagsHandler) PutProduct(req Request[storeTagsBody, productTagsPath]) (store.ProductTags, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return store.ProductTags{}, InternalError(err)
	}
	out, err := h.Stores.SetProductStores(req.Context, scope, tagActorID(req), req.PathParams.ID, req.Body.StoreIDs)
	if err != nil {
		return store.ProductTags{}, storeErr(err)
	}
	return out, nil
}

func (h *StoreTagsHandler) GetGroup(req Request[struct{}, productTagsPath]) (store.GroupTags, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return store.GroupTags{}, InternalError(err)
	}
	out, err := h.Stores.GroupTags(req.Context, scope, req.PathParams.ID)
	if err != nil {
		return store.GroupTags{}, storeErr(err)
	}
	return out, nil
}

func (h *StoreTagsHandler) PutGroup(req Request[storeTagsBody, productTagsPath]) (store.GroupTags, error) {
	scope, err := requestScope(req.Context)
	if err != nil {
		return store.GroupTags{}, InternalError(err)
	}
	out, err := h.Stores.SetGroupStores(req.Context, scope, tagActorID(req), req.PathParams.ID, req.Body.StoreIDs)
	if err != nil {
		return store.GroupTags{}, storeErr(err)
	}
	return out, nil
}

func tagActorID[B, P any](req Request[B, P]) string {
	if p, ok := auth.PrincipalFrom(req.Context); ok {
		return p.UserID
	}
	return ""
}
