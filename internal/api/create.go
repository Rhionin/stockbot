package api

import (
	stdjson "encoding/json"

	"github.com/Rhionin/stockbot/internal/product"
)

// ProductWriteBody is the body of POST /api/products and PUT /api/products/{id}.
// Every field may be left out. Size, net size and pack count are only changed
// when the request names them, and null clears a net size or pack count.
type ProductWriteBody struct {
	Name          string   `json:"name"`
	Brand         string   `json:"brand,omitzero"`
	Size          string   `json:"size,omitzero"`
	Category      string   `json:"category"`
	UnitOfMeasure string   `json:"unitOfMeasure"`
	Contribute    bool     `json:"contribute,omitzero"`
	ContributeTo  string   `json:"contributeTo,omitzero" tstype:"ExternalSource"`
	Barcode       string   `json:"barcode,omitzero"`
	CreateItem    bool     `json:"createItem,omitzero"`
	NetAmount     *float64 `json:"netAmount,omitzero" tstype:"number | null,optional"`
	NetUnit       string   `json:"netUnit,omitzero" tstype:"string | null,optional"`
	PackCount     *int     `json:"packCount,omitzero" tstype:"number | null,optional"`
	// NoBarcode marks or unmarks the product as having no barcode by design,
	// for the writing household only, on create and on update.
	// Absent leaves the mark alone.
	NoBarcode    *bool `json:"noBarcode,omitzero" tstype:"boolean | null,optional"`
	NetSizeSet   bool  `json:"-"`
	PackCountSet bool  `json:"-"`
	SizeSet      bool  `json:"-"`
}

// ProductWriteResponse is the saved product, plus the new item and the share
// outcome when the request asked for them.
type ProductWriteResponse struct {
	product.Product `json:",inline"`
	ItemID          string                `json:"itemId,omitempty"`
	Contribution    *product.ShareOutcome `json:"contribution,omitempty"`
}

func (b *ProductWriteBody) UnmarshalJSON(data []byte) error {
	var raw map[string]stdjson.RawMessage
	if err := stdjson.Unmarshal(data, &raw); err != nil {
		return err
	}
	var plain struct {
		Name          string   `json:"name"`
		Brand         string   `json:"brand"`
		Size          string   `json:"size"`
		Category      string   `json:"category"`
		UnitOfMeasure string   `json:"unitOfMeasure"`
		Contribute    bool     `json:"contribute"`
		ContributeTo  string   `json:"contributeTo"`
		Barcode       string   `json:"barcode"`
		CreateItem    bool     `json:"createItem"`
		NetAmount     *float64 `json:"netAmount"`
		NetUnit       string   `json:"netUnit"`
		PackCount     *int     `json:"packCount"`
		NoBarcode     *bool    `json:"noBarcode"`
	}
	if err := stdjson.Unmarshal(data, &plain); err != nil {
		return err
	}
	*b = ProductWriteBody{
		Name:          plain.Name,
		Brand:         plain.Brand,
		Size:          plain.Size,
		Category:      plain.Category,
		UnitOfMeasure: plain.UnitOfMeasure,
		Contribute:    plain.Contribute,
		ContributeTo:  plain.ContributeTo,
		Barcode:       plain.Barcode,
		CreateItem:    plain.CreateItem,
		NetAmount:     plain.NetAmount,
		NetUnit:       plain.NetUnit,
		PackCount:     plain.PackCount,
		NoBarcode:     plain.NoBarcode,
	}
	if _, ok := raw["size"]; ok {
		b.SizeSet = true
	}
	if _, ok := raw["netAmount"]; ok {
		b.NetSizeSet = true
	}
	if _, ok := raw["netUnit"]; ok {
		b.NetSizeSet = true
	}
	if _, ok := raw["packCount"]; ok {
		b.PackCountSet = true
	}
	return nil
}
