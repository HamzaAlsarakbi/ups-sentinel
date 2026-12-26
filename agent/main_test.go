package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"sync/atomic"
	"testing"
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
	const token = "super-secret-token"

	cases := []struct {
		name   string
		header string
		want   bool
	}{
		{name: "valid bearer token", header: "Bearer " + token, want: true},
		{name: "leading and trailing whitespace", header: "Bearer   " + token + "  \t", want: true},
		{name: "missing header", header: "", want: false},
		{name: "wrong scheme basic", header: "Basic " + token, want: false},
		{name: "wrong token", header: "Bearer wrong-token", want: false},
		{name: "empty token", header: "Bearer ", want: false},
		{name: "whitespace only token", header: "Bearer    ", want: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			if got := authorized(req, token); got != tc.want {
				t.Fatalf("authorized(%q) = %v, want %v", tc.header, got, tc.want)
			}
		})
	}
}

func TestHandleStatus(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/status", nil)
	rec := httptest.NewRecorder()

	handleStatus(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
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
		t.Fatalf("invalid json response: %v", err)
	}
	if body.Status != "ok" {
		t.Fatalf("status = %q, want %q", body.Status, "ok")
	}
	if body.Version != version {
		t.Fatalf("version = %q, want %q", body.Version, version)
	}
	if body.Hostname == "" {
		t.Fatal("hostname is empty, want non-empty")
	}
}

func TestHandleShutdown(t *testing.T) {
	cfg := config{
		token:       "secret-token",
		shutdownCmd: "systemctl poweroff",
		dryRun:      true,
	}

	t.Run("GET returns 405", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/shutdown", nil)
		rec := httptest.NewRecorder()

		cfg.handleShutdown(rec, req)

		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
	})

	t.Run("POST without auth returns 401", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		rec := httptest.NewRecorder()

		cfg.handleShutdown(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})

	t.Run("POST with wrong token returns 401", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		req.Header.Set("Authorization", "Bearer nope")
		rec := httptest.NewRecorder()

		cfg.handleShutdown(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
		}
	})

	t.Run("POST with valid token and dryRun returns 200 JSON", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		req.Header.Set("Authorization", "Bearer secret-token")
		rec := httptest.NewRecorder()

		cfg.handleShutdown(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
			t.Fatalf("Content-Type = %q, want %q", ct, "application/json")
		}

		var body struct {
			OK     bool `json:"ok"`
			DryRun bool `json:"dryRun"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid json response: %v", err)
		}
		if !body.OK || !body.DryRun {
			t.Fatalf("body = %+v, want {OK:true DryRun:true}", body)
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
		cfg := config{serverURL: "", clientID: "client-1", token: "tok"}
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

		cfg := config{serverURL: srv.URL, clientID: "", token: "tok"}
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
		}))
		defer srv.Close()

		cfg := config{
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

			cfg := config{serverURL: srv.URL, clientID: "client-1", token: "tok"}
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
