package push

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	webpush "github.com/SherClockHolmes/webpush-go"
)

func TestWebPushDoesNotFollowRedirects(t *testing.T) {
	var followed atomic.Int32
	target := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		followed.Add(1)
		w.WriteHeader(http.StatusCreated)
	}))
	defer target.Close()
	redirector := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/internal", http.StatusFound)
	}))
	defer redirector.Close()

	privateKey, publicKey, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	receiver, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	authSecret := make([]byte, 16)
	if _, err := rand.Read(authSecret); err != nil {
		t.Fatal(err)
	}
	client := *pushClient
	client.Transport = redirector.Client().Transport

	status, _ := deliverWebPush(&client, Config{PublicKey: publicKey, PrivateKey: privateKey, Subject: "mailto:pantry@localhost"}, Subscription{
		Endpoint: redirector.URL + "/push",
		P256dh:   base64.RawURLEncoding.EncodeToString(receiver.PublicKey().Bytes()),
		Auth:     base64.RawURLEncoding.EncodeToString(authSecret),
	}, []byte(`{"title":"t"}`))

	if status != http.StatusFound {
		t.Fatalf("status = %d, want the redirect itself", status)
	}
	if followed.Load() != 0 {
		t.Fatalf("redirect target received %d requests", followed.Load())
	}
}
