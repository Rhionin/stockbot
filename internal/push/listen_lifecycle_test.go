package push

import (
	"context"
	"sync"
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
	var mu sync.Mutex
	sent := 0
	sender := NewSender(subs, Config{Settle: time.Millisecond, Post: func(context.Context, Subscription, []byte) (int, error) {
		mu.Lock()
		sent++
		mu.Unlock()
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
	count := func() int {
		mu.Lock()
		defer mu.Unlock()
		return sent
	}
	deadline := time.Now().Add(2 * time.Second)
	for count() == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(200 * time.Millisecond)
	if got := count(); got != 1 {
		t.Fatalf("alerts sent = %d, want only the primary household's", got)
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
	Listen(ctx, primary, b, sender, nil)
	if got := b.SubscriberCount(); got != 1 {
		t.Fatalf("subscribers while listening = %d, want 1", got)
	}
	cancel()
	deadline := time.Now().Add(2 * time.Second)
	for b.SubscriberCount() != 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if got := b.SubscriberCount(); got != 0 {
		t.Fatalf("subscribers after the context ended = %d, want 0", got)
	}
}
