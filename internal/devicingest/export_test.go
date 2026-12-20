package devicingest

import "github.com/Rhionin/stockbot/internal/auth"

// IngestRequiresTx exposes ingestTx for tests.
func IngestRequiresTx(q auth.Queryer) error {
	_, err := ingestTx(q)
	return err
}
