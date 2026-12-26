package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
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
		token:         "secret",
		shutdownCmd:   "echo bye",
		dryRun:        true,
		shutdownDelay: 150 * time.Millisecond,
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

	t.Run("whitespace-only shutdownCmd resets shuttingDown", func(t *testing.T) {
		cfg := &config{
			token:         "secret",
			shutdownCmd:   "   \t  ",
			dryRun:        false,
			shutdownDelay: 10 * time.Millisecond,
		}
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		req.Header.Set("Authorization", "Bearer secret")
		rec := httptest.NewRecorder()
		cfg.handleShutdown(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST /shutdown = %d, want 200", rec.Code)
		}
		deadline := time.Now().Add(2 * time.Second)
		for cfg.shuttingDown.Load() && time.Now().Before(deadline) {
			time.Sleep(10 * time.Millisecond)
		}
		if cfg.shuttingDown.Load() {
			t.Fatal("expected empty shutdownCmd to reset shuttingDown")
		}
	})

	t.Run("non-dry-run success executes command", func(t *testing.T) {
		cfg := &config{
			token:         "secret",
			shutdownCmd:   "true",
			dryRun:        false,
			shutdownDelay: 10 * time.Millisecond,
		}
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		req.Header.Set("Authorization", "Bearer secret")
		rec := httptest.NewRecorder()
		cfg.handleShutdown(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST /shutdown = %d, want 200", rec.Code)
		}
		// Give goroutine time to execute `true`; successful shutdown keeps guard set.
		time.Sleep(100 * time.Millisecond)
		if !cfg.shuttingDown.Load() {
			t.Fatal("expected successful non-dry-run shutdown to keep shuttingDown set")
		}
	})

	t.Run("non-dry-run failure resets shuttingDown", func(t *testing.T) {
		cfg := &config{
			token:         "secret",
			shutdownCmd:   "false",
			dryRun:        false,
			shutdownDelay: 10 * time.Millisecond,
		}
		req := httptest.NewRequest(http.MethodPost, "/shutdown", nil)
		req.Header.Set("Authorization", "Bearer secret")
		rec := httptest.NewRecorder()
		cfg.handleShutdown(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST /shutdown = %d, want 200", rec.Code)
		}
		deadline := time.Now().Add(2 * time.Second)
		for cfg.shuttingDown.Load() && time.Now().Before(deadline) {
			time.Sleep(10 * time.Millisecond)
		}
		if cfg.shuttingDown.Load() {
			t.Fatal("expected failed non-dry-run shutdown to reset shuttingDown")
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

	t.Run("transport error and malformed URL do not panic", func(t *testing.T) {
		client := &http.Client{
			Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
				return nil, errors.New("dial tcp: connection refused")
			}),
		}
		cfg := &config{serverURL: "http://127.0.0.1:9999", clientID: "c1", token: "tok"}
		cfg.sendHeartbeat(client)

		badURLCfg := &config{serverURL: "http://[::1", clientID: "c1", token: "tok"}
		badURLCfg.sendHeartbeat(client)
	})
}

func TestParseConfig(t *testing.T) {
	mapEnv := func(m map[string]string) func(string) string {
		return func(k string) string { return m[k] }
	}

	t.Run("defaults with token from env", func(t *testing.T) {
		c, err := parseConfig(nil, mapEnv(map[string]string{"AGENT_TOKEN": "env-tok"}))
		if err != nil {
			t.Fatalf("parseConfig() error = %v", err)
		}
		if c.listen != ":8765" || c.token != "env-tok" || c.shutdownCmd != "systemctl poweroff" || c.heartbeat != 15*time.Second || c.dryRun {
			t.Fatalf("unexpected defaults: %+v", c)
		}
	})

	t.Run("env fallbacks and dry-run env", func(t *testing.T) {
		c, err := parseConfig(nil, mapEnv(map[string]string{
			"AGENT_LISTEN":       "127.0.0.1:9999",
			"AGENT_TOKEN":        "env-tok",
			"AGENT_SERVER":       "http://sentinel:3000",
			"AGENT_ID":           "id-1",
			"AGENT_SHUTDOWN_CMD": "poweroff",
			"AGENT_HEARTBEAT":    "5s",
			"AGENT_DRY_RUN":      "yes",
		}))
		if err != nil {
			t.Fatalf("parseConfig() error = %v", err)
		}
		if c.listen != "127.0.0.1:9999" || c.serverURL != "http://sentinel:3000" || c.clientID != "id-1" ||
			c.shutdownCmd != "poweroff" || c.heartbeat != 5*time.Second || !c.dryRun {
			t.Fatalf("unexpected env config: %+v", c)
		}
	})

	t.Run("CLI flags override env", func(t *testing.T) {
		c, err := parseConfig(
			[]string{
				"--listen", "127.0.0.1:8888",
				"--token", "cli-tok",
				"--server", "http://cli:3000",
				"--id", "cli-id",
				"--shutdown-cmd", "halt",
				"--heartbeat", "2s",
				"--dry-run=true",
			},
			mapEnv(map[string]string{
				"AGENT_LISTEN":       ":8765",
				"AGENT_TOKEN":        "env-tok",
				"AGENT_SERVER":       "http://env:3000",
				"AGENT_ID":           "env-id",
				"AGENT_SHUTDOWN_CMD": "systemctl poweroff",
				"AGENT_HEARTBEAT":    "15s",
				"AGENT_DRY_RUN":      "false",
			}),
		)
		if err != nil {
			t.Fatalf("parseConfig() error = %v", err)
		}
		if c.listen != "127.0.0.1:8888" || c.token != "cli-tok" || c.serverURL != "http://cli:3000" ||
			c.clientID != "cli-id" || c.shutdownCmd != "halt" || c.heartbeat != 2*time.Second || !c.dryRun {
			t.Fatalf("unexpected cli override config: %+v", c)
		}
	})

	t.Run("invalid flag returns error", func(t *testing.T) {
		if _, err := parseConfig([]string{"--unknown-flag"}, mapEnv(nil)); err == nil {
			t.Fatal("expected error for unknown flag")
		}
	})

	t.Run("invalid duration returns error", func(t *testing.T) {
		_, err := parseConfig([]string{"--token", "t", "--heartbeat", "notaduration"}, mapEnv(nil))
		if err == nil || !strings.Contains(err.Error(), "invalid heartbeat") {
			t.Fatalf("expected invalid heartbeat error, got %v", err)
		}
	})

	t.Run("missing token returns error", func(t *testing.T) {
		if _, err := parseConfig(nil, mapEnv(nil)); err == nil {
			t.Fatal("expected error for missing token")
		}
	})

	t.Run("non-positive heartbeat returns error", func(t *testing.T) {
		if _, err := parseConfig([]string{"--token", "t", "--heartbeat", "0s"}, mapEnv(nil)); err == nil {
			t.Fatal("expected error for zero heartbeat")
		}
		if _, err := parseConfig([]string{"--token", "t", "--heartbeat", "-5s"}, mapEnv(nil)); err == nil {
			t.Fatal("expected error for negative heartbeat")
		}
	})
}

func TestHeartbeatLoop(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	cfg := &config{
		serverURL: srv.URL,
		clientID:  "loop-client",
		token:     "tok",
		heartbeat: 20 * time.Millisecond,
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		cfg.heartbeatLoop(ctx)
		close(done)
	}()

	deadline := time.Now().Add(2 * time.Second)
	for hits.Load() < 3 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if hits.Load() < 3 {
		cancel()
		t.Fatalf("expected at least 3 heartbeats (immediate + periodic), got %d", hits.Load())
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("heartbeatLoop did not exit after context cancellation")
	}
}

func TestRunAndHandler(t *testing.T) {
	var beats atomic.Int32
	hbSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		beats.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer hbSrv.Close()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("net.Listen: %v", err)
	}

	cfg := &config{
		listen:        ln.Addr().String(),
		token:         "run-secret",
		serverURL:     hbSrv.URL,
		clientID:      "run-id",
		shutdownCmd:   "echo shutdown",
		heartbeat:     25 * time.Millisecond,
		dryRun:        true,
		shutdownDelay: 10 * time.Millisecond,
	}

	ctx, cancel := context.WithCancel(context.Background())
	errCh := make(chan error, 1)
	go func() {
		errCh <- cfg.run(ctx, ln)
	}()

	baseURL := "http://" + ln.Addr().String()
	client := &http.Client{Timeout: 2 * time.Second}

	// GET /status
	resp, err := client.Get(baseURL + "/status")
	if err != nil {
		cancel()
		t.Fatalf("GET /status: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		cancel()
		t.Fatalf("GET /status = %d, want 200", resp.StatusCode)
	}

	// GET unknown path -> 404
	resp404, err := client.Get(baseURL + "/nope")
	if err != nil {
		cancel()
		t.Fatalf("GET /nope: %v", err)
	}
	resp404.Body.Close()
	if resp404.StatusCode != http.StatusNotFound {
		cancel()
		t.Fatalf("GET /nope = %d, want 404", resp404.StatusCode)
	}

	// POST /shutdown authorized
	req, _ := http.NewRequest(http.MethodPost, baseURL+"/shutdown", nil)
	req.Header.Set("Authorization", "Bearer run-secret")
	respShut, err := client.Do(req)
	if err != nil {
		cancel()
		t.Fatalf("POST /shutdown: %v", err)
	}
	respShut.Body.Close()
	if respShut.StatusCode != http.StatusOK {
		cancel()
		t.Fatalf("POST /shutdown = %d, want 200", respShut.StatusCode)
	}
	// Wait for the dry-run shutdown goroutine to finish before ending the test.
	shutDeadline := time.Now().Add(2 * time.Second)
	for cfg.shuttingDown.Load() && time.Now().Before(shutDeadline) {
		time.Sleep(10 * time.Millisecond)
	}

	// Heartbeat integration fired
	deadline := time.Now().Add(2 * time.Second)
	for beats.Load() < 1 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if beats.Load() < 1 {
		cancel()
		t.Fatal("expected at least 1 heartbeat during run()")
	}

	// Graceful shutdown on context cancel
	cancel()
	select {
	case runErr := <-errCh:
		if runErr != nil {
			t.Fatalf("run() returned error: %v", runErr)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("run() did not exit after context cancellation")
	}

	// Partial heartbeat config warning branch and disabled heartbeat branch
	for _, tc := range []struct {
		name      string
		serverURL string
		clientID  string
	}{
		{"only serverURL", hbSrv.URL, ""},
		{"neither set", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ln2, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatalf("net.Listen: %v", err)
			}
			c2 := &config{
				listen:    ln2.Addr().String(),
				token:     "tok",
				serverURL: tc.serverURL,
				clientID:  tc.clientID,
				heartbeat: time.Second,
			}
			ctx2, cancel2 := context.WithCancel(context.Background())
			cancel2()
			if err := c2.run(ctx2, ln2); err != nil {
				t.Fatalf("run() error = %v", err)
			}
		})
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}
