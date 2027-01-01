package cart

import (
	"context"
	"errors"
	"fmt"
	"log"

	"github.com/Rhionin/stockbot/internal/tenant"
)

// Provision performs the complete provisioning operation for one provider.
// It claims an in-flight slot, computes quantities, resolves identities, batches requests,
// submits to the provider, records outcomes, and updates the ledger.
func (e *Engine) Provision(ctx context.Context, scope tenant.Scope, providerID ProviderID) (report ProvisionReport, err error) {
	if err := scope.Require(); err != nil {
		return ProvisionReport{}, err
	}
	release, err := e.claimInFlight(scope, providerID)
	if err != nil {
		return ProvisionReport{}, err
	}
	defer release()
	if filter, ok := ProvisionFilterFromContext(ctx); ok && filter.BeforeSend != nil {
		if err := filter.BeforeSend(ctx); err != nil {
			return ProvisionReport{}, err
		}
	}

	provider, caps, err := e.connectedProvider(ctx, scope, providerID)
	if err != nil {
		return ProvisionReport{}, err
	}

	entries, err := e.getComputedEntries(ctx, scope, providerID)
	if err != nil {
		return ProvisionReport{}, fmt.Errorf("failed to compute entries: %w", err)
	}
	resolvedItems, unresolved, err := e.resolveIdentities(ctx, scope, provider, caps, providerID, entries)
	if err != nil {
		return ProvisionReport{}, fmt.Errorf("failed to resolve identities: %w", err)
	}

	run := &provisionRun{
		engine:           e,
		ctx:              ctx,
		scope:            scope,
		providerID:       providerID,
		provider:         provider,
		caps:             caps,
		resolvedItems:    resolvedItems,
		outcomes:         unresolvedOutcomes(unresolved, len(resolvedItems)),
		refreshRemaining: 1,
	}
	defer func() {
		e.finishProvisionRecording(ctx, scope, providerID, caps.Confirmation, run.outcomes, report, err)
	}()

	if len(resolvedItems) == 0 {
		return ProvisionReport{
			Provider:  providerID,
			Confirmed: 0,
			Entries:   run.outcomes,
		}, nil
	}

	batches := e.batchRequests(providerID, resolvedItems, caps)
	pushModality := e.householdPushModality(ctx, scope, providerID)

	if err := run.acquireCredential(); err != nil {
		return ProvisionReport{}, err
	}
	return run.sendBatches(batches, pushModality)
}

// inFlightKey names one provisioning slot. Households have separate lists,
// ledgers and credentials, so only sends for the same household and provider
// are serialized.
type inFlightKey struct {
	householdID string
	providerID  ProviderID
}

// claimInFlight reserves the household's single provisioning slot for the
// provider and returns the function that frees it.
func (e *Engine) claimInFlight(scope tenant.Scope, providerID ProviderID) (release func(), err error) {
	key := inFlightKey{householdID: scope.HouseholdID(), providerID: providerID}
	e.mu.Lock()
	defer e.mu.Unlock()
	if _, exists := e.inFlight[key]; exists {
		return nil, &ProvisionConflict{
			Reason: fmt.Sprintf("provisioning operation already in progress for provider %q", providerID),
		}
	}
	e.inFlight[key] = struct{}{}
	return func() {
		e.mu.Lock()
		delete(e.inFlight, key)
		e.mu.Unlock()
	}, nil
}

// connectedProvider looks the provider up and refuses a provider the
// household has not connected.
func (e *Engine) connectedProvider(ctx context.Context, scope tenant.Scope, providerID ProviderID) (Provider, Capabilities, error) {
	provider, ok := e.registry.Get(providerID)
	if !ok {
		return nil, Capabilities{}, fmt.Errorf("provider %q not registered", providerID)
	}
	caps := provider.Capabilities()
	conn, err := e.tokenBroker.Directory.Read(ctx, scope, string(providerID))
	if err != nil {
		return nil, Capabilities{}, fmt.Errorf("failed to read connection: %w", err)
	}
	if block := ConnectionBlock(caps.Auth, conn); block != "" {
		return nil, Capabilities{}, &ProvisionConflict{
			Reason: fmt.Sprintf("provider %q is not connected", providerID),
		}
	}
	return provider, caps, nil
}

// unresolvedOutcomes turns entries without a product match into failed
// outcomes carrying a skip reason (no_upc / no_match).
func unresolvedOutcomes(unresolved []ResolvedItem, resolvedCount int) []EntryOutcome {
	outcomes := make([]EntryOutcome, 0, resolvedCount+len(unresolved))
	for _, item := range unresolved {
		reason := item.UnresolvedReason
		if reason == "" {
			reason = ReasonNoMatch
		}
		outcomes = append(outcomes, EntryOutcome{
			EntryID:  item.EntryID,
			ItemID:   item.ItemID,
			Name:     item.Name,
			Quantity: item.Quantity,
			Outcome:  OutcomeFailed,
			Reason:   reason,
		})
	}
	return outcomes
}

// provisionRun holds the state of one Provision call while its batches are
// sent. outcomes is read by the deferred recorder in Provision.
type provisionRun struct {
	engine        *Engine
	ctx           context.Context
	scope         tenant.Scope
	providerID    ProviderID
	provider      Provider
	caps          Capabilities
	cred          Credential
	resolvedItems []ResolvedItem
	outcomes      []EntryOutcome

	confirmedCount    int
	handoff           *HandoffArtifact
	reconnectRequired bool
	haltRemaining     bool
	haltReason        OutcomeReason
	haltDetail        string
	refreshRemaining  int
	// ledgerFailed makes sendBatches return the outcomes recorded so far
	// along with the ledger error.
	ledgerFailed bool
}

func (r *provisionRun) acquireCredential() error {
	switch r.caps.Auth {
	case AuthNone:
		r.cred = NoCredential{}
	case AuthOAuth2:
		token, err := r.engine.tokenBroker.AccessToken(r.ctx, r.scope, string(r.providerID), r.engine.exchangeRefresh(r.ctx, r.scope, r.provider))
		if err != nil {
			if OAuthFailureReason(err) == ReasonReconnectRequired {
				_ = r.engine.markConnectionReauthRequired(r.ctx, r.scope, r.providerID)
				return ClassifyOAuthAccessError(r.providerID, err)
			}
			r.outcomes = appendPreCartStoreSignInOutcomes(r.outcomes, r.resolvedItems)
			return &ErrStoreAuth{Provider: r.providerID, Err: err}
		}
		r.cred = NewBearerCredential(token)
	}
	return nil
}

func (r *provisionRun) sendBatches(batches []ProvisionRequest, pushModality string) (ProvisionReport, error) {
	for _, req := range batches {
		if pushModality != "" {
			req.Modality = pushModality
		}
		if r.haltRemaining {
			r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeFailed, r.haltReason, r.haltDetail)
			continue
		}
		if err := r.sendBatch(req); err != nil {
			var partial ProvisionReport
			if r.ledgerFailed {
				partial = ProvisionReport{
					Provider:  r.providerID,
					Confirmed: r.confirmedCount,
					Entries:   r.outcomes,
				}
			}
			return partial, err
		}
	}
	return ProvisionReport{
		Provider:          r.providerID,
		Confirmed:         r.confirmedCount,
		Entries:           r.outcomes,
		Handoff:           r.handoff,
		ReconnectRequired: r.reconnectRequired,
	}, nil
}

// halt stops sending: every later batch is recorded failed with this reason.
func (r *provisionRun) halt(reason OutcomeReason, detail string) {
	r.haltRemaining = true
	r.haltReason = reason
	r.haltDetail = detail
}

func (r *provisionRun) haltIncomplete() {
	r.halt(ReasonRequestIncomplete, lineNotSentDetail)
}

// sendBatch delivers one batch and records its outcomes. A nil return means
// continue with the next batch.
func (r *provisionRun) sendBatch(req ProvisionRequest) error {
	var result ProvisionResult
	var err error
	for {
		result, err = r.deliver(req)
		if err != nil && batchFailureNeedsReconnect(result, err) && r.caps.Auth == AuthOAuth2 && r.refreshRemaining > 0 && r.confirmedCount == 0 {
			r.refreshRemaining--
			newToken, refreshErr := r.engine.tokenBroker.ForceRefresh(r.ctx, r.scope, string(r.providerID), r.engine.exchangeRefresh(r.ctx, r.scope, r.provider))
			if refreshErr == nil {
				r.cred = NewBearerCredential(newToken)
				continue
			}
		}
		break
	}

	if err != nil {
		return r.recordBatchFailure(req, result, err)
	}

	switch result.Disposition {
	case DispositionIndeterminate:
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeUnknown, ReasonRequestIncomplete, requestIncompleteDetail)
		r.haltIncomplete()
		return nil
	case DispositionRejected:
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeFailed, ReasonBatchRejected, batchRejectedDetail(result.ProviderErrorCode))
		return nil
	}

	// A handoff artifact carries no per-item result. Record unknown
	// and leave the ledger alone; the owner resolves it later.
	if r.caps.Delivery == DeliveryClientHandoff {
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeUnknown, ReasonNoPerItemResult, "")
		return nil
	}

	req, acceptedCount := r.recordAccepted(req, result)
	if acceptedCount > 0 {
		if err := r.engine.updateLedgerAndAdjustments(r.ctx, r.scope, r.providerID, req); err != nil {
			r.outcomes = rewriteBatchOutcomesUnknown(r.outcomes, req)
			r.ledgerFailed = true
			return fmt.Errorf("failed to update ledger: %w", err)
		}
		r.confirmedCount += acceptedCount
	}
	return nil
}

// deliver sends one batch through the provider's delivery channel.
func (r *provisionRun) deliver(req ProvisionRequest) (result ProvisionResult, err error) {
	if r.caps.Delivery == DeliveryServerPush {
		if serverPush, ok := r.provider.(ServerPush); ok {
			return serverPush.Add(r.ctx, r.cred, req)
		}
		return result, fmt.Errorf("provider does not support server_push delivery")
	}
	if handoff, ok := r.provider.(HandoffBuilder); ok {
		artifact, buildErr := handoff.BuildHandoff(req)
		if buildErr != nil {
			return result, buildErr
		}
		if r.handoff == nil {
			r.handoff = &artifact
		}
		return ProvisionResult{Disposition: DispositionAccepted}, nil
	}
	return result, fmt.Errorf("provider does not support %s delivery", r.caps.Delivery)
}

// recordBatchFailure records a failed delivery. It returns an error only when
// the whole run must stop; nil means continue with the next batch.
func (r *provisionRun) recordBatchFailure(req ProvisionRequest, result ProvisionResult, err error) error {
	needsReconnect := batchFailureNeedsReconnect(result, err)
	if provErr := wholeRequestProvisionError(r.providerID, r.confirmedCount, result, err); provErr != nil {
		if needsReconnect {
			if markErr := r.engine.markConnectionReauthRequired(r.ctx, r.scope, r.providerID); markErr != nil {
				log.Printf("mark reauth_required before reconnect response: %v", markErr)
			}
			return provErr
		}
		var storeAuth *ErrStoreAuth
		if errors.As(provErr, &storeAuth) {
			r.outcomes = appendStoreAuthOutcomes(r.outcomes, r.resolvedItems)
		}
		return provErr
	}
	if needsReconnect {
		r.reconnectRequired = true
		if markErr := r.engine.markConnectionReauthRequired(r.ctx, r.scope, r.providerID); markErr != nil {
			log.Printf("mark reauth_required after partial send: %v", markErr)
		}
		detail := OAuthFailureDetail(ReasonReconnectRequired)
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeFailed, ReasonReconnectRequired, detail)
		r.halt(ReasonReconnectRequired, detail)
		return nil
	}
	if batchFailureIsIndeterminate(result, err) {
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeUnknown, ReasonRequestIncomplete, requestIncompleteDetail)
		r.haltIncomplete()
		return nil
	}
	if result.Disposition == DispositionRejected {
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeFailed, ReasonInvalidLine, "This line could not be sent to the store.")
		return nil
	}
	r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeUnknown, ReasonRequestIncomplete, requestIncompleteDetail)
	r.haltIncomplete()
	return nil
}

// recordAccepted records the outcomes of an accepted batch by confirmation
// mode. It returns the request narrowed to the lines the ledger should
// advance and how many entries were confirmed.
func (r *provisionRun) recordAccepted(req ProvisionRequest, result ProvisionResult) (ProvisionRequest, int) {
	var acceptedCount int
	switch r.caps.Confirmation {
	case ConfirmPerLine:
		// A line the provider did not confirm is failed and must not
		// advance the ledger. Only the confirmed lines are written.
		accepted := make([]ProvisionLine, 0, len(req.Lines))
		for _, line := range req.Lines {
			confirmed := result.PerLine[line.Identity]
			outcome := OutcomeFailed
			reason := ReasonUnavailable
			if confirmed {
				outcome = OutcomeConfirmed
				reason = ""
				accepted = append(accepted, line)
			}
			for _, item := range line.Accounts {
				r.outcomes = append(r.outcomes, EntryOutcome{
					EntryID:  item.EntryID,
					ItemID:   item.ItemID,
					Name:     item.Name,
					Quantity: item.Quantity,
					Outcome:  outcome,
					Reason:   reason,
				})
				if confirmed {
					acceptedCount++
				}
			}
		}
		req.Lines = accepted
	case ConfirmPerRequest:
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeConfirmed, "", "")
		for _, line := range req.Lines {
			acceptedCount += len(line.Accounts)
		}
	case ConfirmNone:
		r.outcomes = appendProvisionOutcomes(r.outcomes, req, OutcomeUnknown, ReasonNoPerItemResult, "")
	}
	return req, acceptedCount
}
