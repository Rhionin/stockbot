package push

import (
	"context"
	"strings"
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
	posted := make(chan string, 8)
	sender := NewSender(subs, Config{Settle: time.Millisecond, Post: func(_ context.Context, _ Subscription, payload []byte) (int, error) {
		posted <- string(payload)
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
	var payload string
	select {
	case payload = <-posted:
	case <-time.After(10 * time.Second):
		t.Fatal("the primary household's alert was never sent")
	}
	// The listener handles events in order, so a leaked unknown-household event
	// would already be handled by now and appear in (or merge into) this notice.
	if !strings.Contains(payload, "fail-primary") {
		t.Fatalf("notice %s does not name the primary household's failure", payload)
	}
	for _, leaked := range []string{"1111111", "fail-unknown"} {
		if strings.Contains(payload, leaked) {
			t.Fatalf("notice %s includes the unknown household's failure (%s)", payload, leaked)
		}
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
