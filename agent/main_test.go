package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestEnvOr(t *testing.T) {
	const key = "UPS_SENTINEL_TEST_ENV_OR"

	t.Run("set", func(t *testing.T) {
		t.Setenv(key, "configured")
		if got := envOr(key, "default"); got != "configured" {
			t.Fatalf("envOr() = %q, want %q", got, "configured")
		}
	})

	t.Run("empty falls back", func(t *testing.T) {
		t.Setenv(key, "")
		if got := envOr(key, "default"); got != "default" {
			t.Fatalf("envOr() = %q, want %q", got, "default")
		}
	})

	t.Run("unset falls back", func(t *testing.T) {
		t.Setenv(key, "temp")
		if err := os.Unsetenv(key); err != nil {
			t.Fatalf("Unsetenv: %v", err)
		}
		if got := envOr(key, "default"); got != "default" {
			t.Fatalf("envOr() = %q, want %q", got, "default")
		}
	})
}

func TestAuthorized(t *testing.T) {
	tests := []struct {
		name   string
		header string
		token  string
		want   bool
	}{
		{"exact bearer", "Bearer secret-123", "secret-123", true},
		{"lowercase bearer", "bearer secret-123", "secret-123", true},
		{"mixed case trimmed", "BeArEr   secret-123  \t", "secret-123", true},
		{"wrong token", "Bearer wrong", "secret-123", false},
		{"different length", "Bearer short", "much-longer-secret", false},
		{"missing scheme", "secret-123", "secret-123", false},
		{"wrong scheme", "Basic secret-123", "secret-123", false},
		{"empty header", "", "secret-123", false},
		{"empty token", "Bearer ", "", false},
		{"whitespace only token", "Bearer    ", "secret-123", false},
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
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("Content-Type = %q, want %q", ct, "application/json")
	}
	var body struct {
		Status   string `json:"status"`
		Version  string `json:"version"`
		Hostname string `json:"hostname"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode status json: %v", err)
	}
	if body.Status != "ok" || body.Version != version || body.Hostname == "" {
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

	t.Run("GET returns 405", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c.handleShutdown(rec, httptest.NewRequest(http.MethodGet, "/shutdown", nil))
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("GET /shutdown = %d, want 405", rec.Code)
		}
	})

	t.Run("POST without auth returns 401", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c.handleShutdown(rec, httptest.NewRequest(http.MethodPost, "/shutdown", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unauthed POST /shutdown = %d, want 401", rec.Code)
		}
	})

	t.Run("POST with wrong token returns 401", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		req.Header.Set("Authorization", "Bearer nope")
		rec := httptest.NewRecorder()
		c.handleShutdown(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("wrong token POST /shutdown = %d, want 401", rec.Code)
		}
	})

	t.Run("valid dry-run and concurrent duplicate guard", func(t *testing.T) {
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
	})
}

func TestSendHeartbeat(t *testing.T) {
	t.Run("empty serverURL sends no request", func(t *testing.T) {
		var hits atomic.Int32
		client := &http.Client{
			Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
				hits.Add(1)
				return nil, http.ErrNotSupported
			}),
		}
		cfg := &config{serverURL: "", clientID: "client-1", token: "tok"}
		cfg.sendHeartbeat(client)
		if hits.Load() != 0 {
			t.Fatalf("expected 0 requests, got %d", hits.Load())
		}
	})

	t.Run("empty clientID sends no request", func(t *testing.T) {
		var hits atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		cfg := &config{serverURL: srv.URL, clientID: "", token: "tok"}
		cfg.sendHeartbeat(srv.Client())
		if hits.Load() != 0 {
			t.Fatalf("expected 0 requests, got %d", hits.Load())
		}
	})

	t.Run("posts JSON payload to heartbeat endpoint", func(t *testing.T) {
		var (
			mu      sync.Mutex
			method  string
			path    string
			ct      string
			payload map[string]string
		)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var decoded map[string]string
			_ = json.NewDecoder(r.Body).Decode(&decoded)
			mu.Lock()
			method = r.Method
			path = r.URL.Path
			ct = r.Header.Get("Content-Type")
			payload = decoded
			mu.Unlock()
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true}`))
		}))
		defer srv.Close()

		cfg := &config{
			serverURL: srv.URL + "/",
			clientID:  "client-42",
			token:     "agent-secret",
		}
		cfg.sendHeartbeat(srv.Client())

		mu.Lock()
		defer mu.Unlock()
		if method != http.MethodPost {
			t.Fatalf("method = %q, want %q", method, http.MethodPost)
		}
		if path != "/api/clients/heartbeat" {
			t.Fatalf("path = %q, want %q", path, "/api/clients/heartbeat")
		}
		if ct != "application/json" {
			t.Fatalf("Content-Type = %q, want %q", ct, "application/json")
		}
		if payload["id"] != "client-42" || payload["token"] != "agent-secret" || payload["version"] != version {
			t.Fatalf("payload = %+v, want id=client-42 token=agent-secret version=%s", payload, version)
		}
	})

	for _, status := range []int{http.StatusUnauthorized, http.StatusInternalServerError} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var hits atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				w.WriteHeader(status)
			}))
			defer srv.Close()

			cfg := &config{serverURL: srv.URL, clientID: "client-1", token: "tok"}
			cfg.sendHeartbeat(srv.Client())
			if hits.Load() != 1 {
				t.Fatalf("expected 1 request, got %d", hits.Load())
			}
		})
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}
