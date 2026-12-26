package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestAuthorized(t *testing.T) {
	tests := []struct {
		name   string
		header string
		token  string
		want   bool
	}{
		{"exact bearer", "Bearer secret-123", "secret-123", true},
		{"lowercase bearer", "bearer secret-123", "secret-123", true},
		{"mixed case trimmed", "BeArEr   secret-123  ", "secret-123", true},
		{"wrong token", "Bearer wrong", "secret-123", false},
		{"different length", "Bearer short", "much-longer-secret", false},
		{"missing scheme", "secret-123", "secret-123", false},
		{"wrong scheme", "Basic secret-123", "secret-123", false},
		{"empty header", "", "secret-123", false},
		{"empty token", "Bearer ", "", false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			if got := authorized(req, tc.token); got != tc.want {
				t.Fatalf("authorized(%q, %q) = %v, want %v", tc.header, tc.token, got, tc.want)
			}
		})
	}
}

func TestParseBool(t *testing.T) {
	for _, v := range []string{"1", "true", "TRUE", "yes", "Yes", "on", "ON", " true "} {
		if !parseBool(v) {
			t.Errorf("parseBool(%q) = false, want true", v)
		}
	}
	for _, v := range []string{"", "0", "false", "no", "off", "nope", "2"} {
		if parseBool(v) {
			t.Errorf("parseBool(%q) = true, want false", v)
		}
	}
}

func TestValidateConfig(t *testing.T) {
	if err := validateConfig(&config{token: "", heartbeat: 15 * time.Second}); err == nil {
		t.Fatal("expected error for missing token")
	}
	if err := validateConfig(&config{token: "tok", heartbeat: 0}); err == nil {
		t.Fatal("expected error for zero heartbeat")
	}
	if err := validateConfig(&config{token: "tok", heartbeat: -1 * time.Second}); err == nil {
		t.Fatal("expected error for negative heartbeat")
	}
	if err := validateConfig(&config{token: "tok", heartbeat: 5 * time.Second}); err != nil {
		t.Fatalf("unexpected error for valid config: %v", err)
	}
}

func TestHandleStatus(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/status", nil)
	handleStatus(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /status = %d, want 200", rec.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode status json: %v", err)
	}
	if body["status"] != "ok" || body["version"] != version {
		t.Fatalf("unexpected status payload: %+v", body)
	}

	recHead := httptest.NewRecorder()
	handleStatus(recHead, httptest.NewRequest(http.MethodHead, "/status", nil))
	if recHead.Code != http.StatusOK {
		t.Fatalf("HEAD /status = %d, want 200", recHead.Code)
	}

	recPost := httptest.NewRecorder()
	handleStatus(recPost, httptest.NewRequest(http.MethodPost, "/status", nil))
	if recPost.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /status = %d, want 405", recPost.Code)
	}
}

func TestHandleShutdown(t *testing.T) {
	c := &config{
		token:       "secret",
		shutdownCmd: "echo bye",
		dryRun:      true,
	}

	// 405 on GET
	rec := httptest.NewRecorder()
	c.handleShutdown(rec, httptest.NewRequest(http.MethodGet, "/shutdown", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /shutdown = %d, want 405", rec.Code)
	}

	// 401 on missing/bad token
	rec = httptest.NewRecorder()
	c.handleShutdown(rec, httptest.NewRequest(http.MethodPost, "/shutdown", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthed POST /shutdown = %d, want 401", rec.Code)
	}

	// 200 on valid dry-run + concurrent duplicate guard
	req1 := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
	req1.Header.Set("Authorization", "Bearer secret")
	rec1 := httptest.NewRecorder()
	c.handleShutdown(rec1, req1)
	if rec1.Code != http.StatusOK {
		t.Fatalf("valid POST /shutdown = %d, want 200", rec1.Code)
	}
	var resp1 map[string]any
	if err := json.Unmarshal(rec1.Body.Bytes(), &resp1); err != nil {
		t.Fatalf("decode json: %v", err)
	}
	if resp1["ok"] != true || resp1["dryRun"] != true {
		t.Fatalf("unexpected response: %+v", resp1)
	}

	// Immediately trigger a second shutdown while the first is still pending its 1s delay.
	req2 := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
	req2.Header.Set("Authorization", "Bearer secret")
	rec2 := httptest.NewRecorder()
	c.handleShutdown(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("duplicate POST /shutdown = %d, want 200", rec2.Code)
	}
	var resp2 map[string]any
	if err := json.Unmarshal(rec2.Body.Bytes(), &resp2); err != nil {
		t.Fatalf("decode dup json: %v", err)
	}
	if resp2["inProgress"] != true {
		t.Fatalf("expected inProgress=true on concurrent duplicate trigger, got %+v", resp2)
	}

	// Wait for dry-run goroutine to finish and reset the guard.
	deadline := time.Now().Add(3 * time.Second)
	for c.shuttingDown.Load() && time.Now().Before(deadline) {
		time.Sleep(25 * time.Millisecond)
	}
	if c.shuttingDown.Load() {
		t.Fatal("expected dry-run shutdown guard to reset")
	}
}

func TestSendHeartbeat(t *testing.T) {
	var (
		mu       sync.Mutex
		gotPath  string
		gotBody  map[string]string
		gotCalls int
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		gotCalls++
		gotPath = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	c := &config{
		token:     "tok-abc",
		serverURL: srv.URL + "/",
		clientID:  "client-1",
	}
	c.sendHeartbeat(srv.Client())

	mu.Lock()
	defer mu.Unlock()
	if gotCalls != 1 {
		t.Fatalf("expected 1 heartbeat call, got %d", gotCalls)
	}
	if gotPath != "/api/clients/heartbeat" {
		t.Fatalf("path = %q, want /api/clients/heartbeat", gotPath)
	}
	if gotBody["id"] != "client-1" || gotBody["token"] != "tok-abc" || gotBody["version"] != version {
		t.Fatalf("unexpected heartbeat body: %+v", gotBody)
	}
}
