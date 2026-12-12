package update

import (
	"strings"
	"testing"
)

// composeConfigFixture follows the layout `docker compose config` prints.
const composeConfigFixture = `name: pantry
services:
  caddy:
    image: "caddy:2.8"
    ports:
      - mode: ingress
  builder:
    build:
      context: .
      image: nested-not-a-service-image
  pantry:
    environment:
      TZ: America/Denver
    image: ghcr.io/rhionin/stockbot:latest
  tunnel:
    image: 'cloudflare/cloudflared@sha256:abc'
networks:
  default:
    name: pantry_default
  other:
    image: not-a-service
`

const composeImagesWant = "caddy\tcaddy:2.8\npantry\tghcr.io/rhionin/stockbot:latest\ntunnel\tcloudflare/cloudflared@sha256:abc\n"

func TestComposeImagesListsServiceImages(t *testing.T) {
	code, stdout, stderr := runCLIWithInput(t, composeConfigFixture, "compose-images")
	if code != ExitOK {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if stdout != composeImagesWant {
		t.Fatalf("stdout = %q, want %q", stdout, composeImagesWant)
	}
}

func TestComposeImagesWithoutServicesPrintsNothing(t *testing.T) {
	code, stdout, stderr := runCLIWithInput(t, "name: pantry\nnetworks:\n  default:\n    image: x\n", "compose-images")
	if code != ExitOK || stdout != "" {
		t.Fatalf("exit %d stdout=%q stderr=%s", code, stdout, stderr)
	}
}

func TestComposeImagesReadsLastLineWithoutNewline(t *testing.T) {
	got, err := ComposeServiceImages(strings.NewReader("services:\n  pantry:\n    image: p:1"))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0] != (ServiceImage{"pantry", "p:1"}) {
		t.Fatalf("got %v", got)
	}
}

func TestComposeImagesRefusesArguments(t *testing.T) {
	if code, _, stderr := runCLIWithInput(t, composeConfigFixture, "compose-images", "extra"); code != ExitUsage || !strings.Contains(stderr, "unexpected argument") {
		t.Fatalf("exit %d: %s", code, stderr)
	}
}
