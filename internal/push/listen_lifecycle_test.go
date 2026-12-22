package push

import (
	"context"
	"testing"
	"time"

	"github.com/Rhionin/stockbot/internal/events"
	"github.com/Rhionin/stockbot/internal/scan"
)

func TestListenDropsEventsForAnUnknownHousehold(t *testing.T) {
	subs := newTestSubscriptions(t)
	primary := testScope(t, subs)
	if err := subs.Save(context.Background(), primary, sampleSub("https://push.example/primary")); err != nil {
		t.Fatal(err)
	}
	posted := make(chan struct{}, 8)
	sender := NewSender(subs, Config{Settle: time.Millisecond, Post: func(context.Context, Subscription, []byte) (int, error) {
		posted <- struct{}{}
		return 201, nil
	}})
	b := events.NewBroadcaster()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	Listen(ctx, primary, b, sender, nil)

	b.PublishScanProcessingFailedEvent(scan.ProcessingFailure{
		ID: "fail-unknown", HouseholdID: "not-a-household", Barcode: "1111111", Message: "try again",
	})
	// A primary-household failure sent after it proves the listener is still
	// delivering, so a missing alert for the first one is not just slowness.
	b.PublishScanProcessingFailedEvent(scan.ProcessingFailure{
		ID: "fail-primary", HouseholdID: primary.HouseholdID(), Barcode: "2222222", Message: "try again",
	})
	select {
	case <-posted:
	case <-time.After(10 * time.Second):
		t.Fatal("the primary household's alert was never sent")
	}
	// The listener handles events in order, so the unknown household's event
	// was already dropped before the primary alert went out.
	if got := len(posted); got != 0 {
		t.Fatalf("alerts sent after the primary's = %d, want only the primary household's", got)
	}
}

func TestListenStopsWhenItsContextEnds(t *testing.T) {
	subs := newTestSubscriptions(t)
	primary := testScope(t, subs)
	sender := NewSender(subs, Config{Settle: time.Millisecond, Post: func(context.Context, Subscription, []byte) (int, error) {
		return 201, nil
	}})
	b := events.NewBroadcaster()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stopped := Listen(ctx, primary, b, sender, nil)
	if got := b.SubscriberCount(); got != 1 {
		t.Fatalf("subscribers while listening = %d, want 1", got)
	}
	cancel()
	select {
	case <-stopped:
	case <-time.After(10 * time.Second):
		t.Fatal("the listener did not stop")
	}
	if got := b.SubscriberCount(); got != 0 {
		t.Fatalf("subscribers after the context ended = %d, want 0", got)
	}
}
