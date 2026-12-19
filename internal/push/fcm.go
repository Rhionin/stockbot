package push

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/oauth2/google"
)

const (
	fcmScope = "https://www.googleapis.com/auth/firebase.messaging"
	// FCMChannelID is the Android notification channel the app creates for
	// scan alerts. A message naming a channel the app lacks falls back to a
	// default one, so the shell and this name must stay together.
	FCMChannelID = "scan-alerts"
	fcmBaseURL   = "https://fcm.googleapis.com"
)

var fcmClient = &http.Client{Timeout: 15 * time.Second}

// FCM sends alerts to the Android app through Firebase Cloud Messaging.
type FCM struct {
	// ProjectID is the Firebase project the service account belongs to.
	ProjectID string
	// Token returns an OAuth access token for the messaging scope.
	Token func(ctx context.Context) (string, error)
	// BaseURL replaces https://fcm.googleapis.com in tests.
	BaseURL string
	// Client replaces the default HTTP client in tests.
	Client *http.Client
}

// NewFCM reads a base64 encoded service account key. An empty value is an
// error, so a caller can tell "not set" from a usable key by err alone.
func NewFCM(serviceAccountB64 string) (*FCM, error) {
	serviceAccountB64 = strings.TrimSpace(serviceAccountB64)
	if serviceAccountB64 == "" {
		return nil, errors.New("no service account")
	}
	raw, err := base64.StdEncoding.DecodeString(serviceAccountB64)
	if err != nil {
		return nil, errors.New("service account is not base64")
	}
	var account struct {
		Type        string `json:"type"`
		ProjectID   string `json:"project_id"`
		ClientEmail string `json:"client_email"`
		PrivateKey  string `json:"private_key"`
	}
	if err := json.Unmarshal(raw, &account); err != nil {
		return nil, errors.New("service account is not JSON")
	}
	if account.Type != "service_account" || account.ProjectID == "" || account.ClientEmail == "" || account.PrivateKey == "" {
		return nil, errors.New("service account is missing fields")
	}
	// The token source reads the key only when it first signs, so check it
	// now: a damaged key should turn Android alerts off at startup, not fail
	// on the first scan.
	block, _ := pem.Decode([]byte(account.PrivateKey))
	if block == nil {
		return nil, errors.New("service account key is not usable")
	}
	if _, err := x509.ParsePKCS8PrivateKey(block.Bytes); err != nil {
		return nil, errors.New("service account key is not usable")
	}
	creds, err := google.CredentialsFromJSON(context.Background(), raw, fcmScope)
	if err != nil {
		return nil, errors.New("service account key is not usable")
	}
	return &FCM{
		ProjectID: account.ProjectID,
		Token: func(context.Context) (string, error) {
			tok, err := creds.TokenSource.Token()
			if err != nil {
				return "", err
			}
			return tok.AccessToken, nil
		},
	}, nil
}

type fcmMessage struct {
	Message fcmBody `json:"message"`
}

type fcmBody struct {
	Token        string            `json:"token"`
	Notification fcmNotification   `json:"notification"`
	Data         map[string]string `json:"data"`
	Android      fcmAndroid        `json:"android"`
}

type fcmNotification struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

type fcmAndroid struct {
	Priority     string                 `json:"priority"`
	TTL          string                 `json:"ttl"`
	CollapseKey  string                 `json:"collapse_key,omitempty"`
	Notification fcmAndroidNotification `json:"notification"`
}

type fcmAndroidNotification struct {
	Tag       string `json:"tag,omitempty"`
	ChannelID string `json:"channel_id"`
}

// fcmMessageFor turns the compact web payload into an FCM message, so a
// browser and the app show the same text.
func fcmMessageFor(token string, payload []byte) ([]byte, error) {
	var wire wireNotice
	if err := json.Unmarshal(payload, &wire); err != nil {
		return nil, err
	}
	return json.Marshal(fcmMessage{Message: fcmBody{
		Token:        token,
		Notification: fcmNotification{Title: wire.Title, Body: wire.Body},
		Data:         map[string]string{"url": wire.URL},
		Android: fcmAndroid{
			Priority:     "HIGH",
			TTL:          fmt.Sprintf("%ds", pushTTL),
			CollapseKey:  wire.Tag,
			Notification: fcmAndroidNotification{Tag: wire.Tag, ChannelID: FCMChannelID},
		},
	}})
}

// send delivers payload to one device token. A token Firebase says is gone
// returns http.StatusNotFound so the caller removes the row, the same way a
// 404 or 410 from a push service does. Other failures keep their status.
func (f *FCM) send(ctx context.Context, token string, payload []byte) (int, error) {
	body, err := fcmMessageFor(token, payload)
	if err != nil {
		return 0, err
	}
	access, err := f.Token(ctx)
	if err != nil {
		return 0, errors.New("could not get a Firebase access token")
	}
	base := f.BaseURL
	if base == "" {
		base = fcmBaseURL
	}
	endpoint := base + "/v1/projects/" + url.PathEscape(f.ProjectID) + "/messages:send"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+access)
	req.Header.Set("Content-Type", "application/json")
	client := f.Client
	if client == nil {
		client = fcmClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, errors.New("could not reach Firebase")
	}
	defer resp.Body.Close()
	reply, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp.StatusCode, nil
	}
	if fcmTokenIsGone(reply) {
		return http.StatusNotFound, nil
	}
	return resp.StatusCode, fmt.Errorf("firebase returned %d", resp.StatusCode)
}

// fcmTokenIsGone reads an FCM error body. UNREGISTERED and NOT_FOUND mean
// the app was uninstalled or the token expired. INVALID_ARGUMENT counts only
// when it names the token; a bad message must not delete a good device.
func fcmTokenIsGone(reply []byte) bool {
	var e struct {
		Error struct {
			Status  string `json:"status"`
			Details []struct {
				ErrorCode      string `json:"errorCode"`
				FieldViolation []struct {
					Field string `json:"field"`
				} `json:"fieldViolations"`
			} `json:"details"`
		} `json:"error"`
	}
	if json.Unmarshal(reply, &e) != nil {
		return false
	}
	if e.Error.Status == "NOT_FOUND" {
		return true
	}
	for _, d := range e.Error.Details {
		if d.ErrorCode == "UNREGISTERED" {
			return true
		}
		if e.Error.Status == "INVALID_ARGUMENT" {
			for _, v := range d.FieldViolation {
				if v.Field == "message.token" {
					return true
				}
			}
		}
	}
	return false
}
