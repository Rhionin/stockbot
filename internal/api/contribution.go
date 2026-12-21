package api

import (
	"github.com/Rhionin/stockbot/internal/product"
)

// ProductDetailResponse is GET /api/products/{id}: the product and every barcode on it.
type ProductDetailResponse struct {
	product.Product `json:",inline"`
	Barcodes        []string `json:"barcodes"`
}
