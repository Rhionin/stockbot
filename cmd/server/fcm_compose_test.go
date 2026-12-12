package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// TestComposePassesTheFirebaseKey locks that the server container receives
// FCM_SERVICE_ACCOUNT_B64 from the deployment .env. Without this line the key
// on the Pi never reaches the process and Android alerts stay off.
func TestComposePassesTheFirebaseKey(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "deploy", "docker-compose.yml"))
	if err != nil {
		t.Fatalf("read compose file: %v", err)
	}
	var compose struct {
		Services map[string]struct {
			Environment map[string]string `yaml:"environment"`
		} `yaml:"services"`
	}
	if err := yaml.Unmarshal(data, &compose); err != nil {
		t.Fatalf("parse compose file: %v", err)
	}
	pantry, ok := compose.Services["pantry"]
	if !ok {
		t.Fatal("pantry service missing")
	}
	if !strings.Contains(pantry.Environment["FCM_SERVICE_ACCOUNT_B64"], "FCM_SERVICE_ACCOUNT_B64") {
		t.Fatalf("pantry must receive FCM_SERVICE_ACCOUNT_B64 from .env, got %q", pantry.Environment["FCM_SERVICE_ACCOUNT_B64"])
	}
}
