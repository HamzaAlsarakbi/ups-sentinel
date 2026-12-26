// ups-sentinel-agent: a tiny daemon that runs on a client machine managed by
// UPS Sentinel. It exposes an authenticated shutdown endpoint and periodically
// reports a heartbeat to the Sentinel server.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
)

const version = "0.1.0"

type config struct {
	listen        string
	token         string
	serverURL     string
	clientID      string
	shutdownCmd   string
	heartbeat     time.Duration
	dryRun        bool
	shutdownDelay time.Duration
	shuttingDown  atomic.Bool
}

func envOrWith(getenv func(string) string, key, fallback string) string {
	if v := getenv(key); v != "" {
		return v
	}
	return fallback
}

func envOr(key, fallback string) string {
	return envOrWith(os.Getenv, key, fallback)
}

func parseBool(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func validateConfig(c *config) error {
	if c.token == "" {
		return errors.New("an agent token is required (--token or AGENT_TOKEN)")
	}
	if c.heartbeat <= 0 {
		return fmt.Errorf("heartbeat interval must be positive (got %s)", c.heartbeat)
	}
	return nil
}

func parseConfig(args []string, getenv func(string) string) (*config, error) {
	c := &config{}
	fs := flag.NewFlagSet("ups-sentinel-agent", flag.ContinueOnError)
	fs.StringVar(&c.listen, "listen", envOrWith(getenv, "AGENT_LISTEN", ":8765"), "address to listen on")
	fs.StringVar(&c.token, "token", envOrWith(getenv, "AGENT_TOKEN", ""), "bearer token required for shutdown (and heartbeat auth)")
	fs.StringVar(&c.serverURL, "server", envOrWith(getenv, "AGENT_SERVER", ""), "Sentinel server base URL, e.g. http://golem:3000")
	fs.StringVar(&c.clientID, "id", envOrWith(getenv, "AGENT_ID", ""), "this client's id as registered in Sentinel")
	fs.StringVar(&c.shutdownCmd, "shutdown-cmd", envOrWith(getenv, "AGENT_SHUTDOWN_CMD", "systemctl poweroff"), "command to run on shutdown")
	hb := envOrWith(getenv, "AGENT_HEARTBEAT", "15s")
	fs.StringVar(&hb, "heartbeat", hb, "heartbeat interval (e.g. 15s)")
	fs.BoolVar(&c.dryRun, "dry-run", parseBool(getenv("AGENT_DRY_RUN")), "log the shutdown command instead of running it")
	if err := fs.Parse(args); err != nil {
		return nil, err
	}

	d, err := time.ParseDuration(hb)
	if err != nil {
		return nil, fmt.Errorf("invalid heartbeat interval %q: %w", hb, err)
	}
	c.heartbeat = d
	if err := validateConfig(c); err != nil {
		return nil, err
	}
	return c, nil
}

func loadConfig() *config {
	c, err := parseConfig(os.Args[1:], os.Getenv)
	if err != nil {
		log.Fatal(err)
	}
	return c
}

func authorized(r *http.Request, token string) bool {
	if token == "" {
		return false
	}
	h := r.Header.Get("Authorization")
	if len(h) < 7 || !strings.EqualFold(h[:7], "Bearer ") {
		return false
	}
	got := strings.TrimSpace(h[7:])
	if got == "" {
		return false
	}
	ha := sha256.Sum256([]byte(got))
	hb := sha256.Sum256([]byte(token))
	return subtle.ConstantTimeCompare(ha[:], hb[:]) == 1
}

func (c *config) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !authorized(r, c.token) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if !c.shuttingDown.CompareAndSwap(false, true) {
		log.Printf("duplicate shutdown request from %s ignored (already in progress)", r.RemoteAddr)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "dryRun": c.dryRun, "inProgress": true})
		return
	}

	log.Printf("shutdown requested from %s", r.RemoteAddr)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "dryRun": c.dryRun})

	// Run after the response is flushed so the server gets confirmation.
	delay := c.shutdownDelay
	if delay <= 0 {
		delay = 1 * time.Second
	}
	go func() {
		time.Sleep(delay)
		parts := strings.Fields(c.shutdownCmd)
		if len(parts) == 0 {
			log.Print("empty shutdown command, nothing to do")
			c.shuttingDown.Store(false)
			return
		}
		if c.dryRun {
			log.Printf("[dry-run] would execute: %s", c.shutdownCmd)
			c.shuttingDown.Store(false)
			return
		}
		log.Printf("executing: %s", c.shutdownCmd)
		cmd := exec.Command(parts[0], parts[1:]...)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			log.Printf("shutdown command failed: %v", err)
			c.shuttingDown.Store(false)
		}
	}()
}

func handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	host, _ := os.Hostname()
	w.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"status":   "ok",
		"version":  version,
		"hostname": host,
	})
}

func (c *config) sendHeartbeat(client *http.Client) {
	if c.serverURL == "" || c.clientID == "" {
		return // heartbeat not configured; reachability falls back to TCP probe
	}
	body, _ := json.Marshal(map[string]string{
		"id":      c.clientID,
		"token":   c.token,
		"version": version,
	})
	url := strings.TrimRight(c.serverURL, "/") + "/api/clients/heartbeat"
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		log.Printf("heartbeat failed: %v", err)
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Printf("heartbeat rejected: HTTP %d", resp.StatusCode)
	}
}

func (c *config) heartbeatLoop(ctx context.Context) {
	client := &http.Client{Timeout: 5 * time.Second}
	c.sendHeartbeat(client) // immediate first beat
	ticker := time.NewTicker(c.heartbeat)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			c.sendHeartbeat(client)
		}
	}
}

func (c *config) newHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/shutdown", c.handleShutdown)
	mux.HandleFunc("/status", handleStatus)
	return mux
}

func (c *config) run(ctx context.Context, ln net.Listener) error {
	if c.serverURL != "" && c.clientID != "" {
		go c.heartbeatLoop(ctx)
		log.Printf("heartbeat -> %s every %s (id=%s)", c.serverURL, c.heartbeat, c.clientID)
	} else if c.serverURL != "" || c.clientID != "" {
		log.Print("warning: heartbeat disabled because only one of --server / --id is set (set both AGENT_SERVER and AGENT_ID)")
	} else {
		log.Print("heartbeat disabled (set --server and --id to enable)")
	}

	srv := &http.Server{
		Addr:              c.listen,
		Handler:           c.newHandler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("ups-sentinel-agent %s listening on %s (shutdown: %q)", version, ln.Addr(), c.shutdownCmd)
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		log.Print("shutting down agent...")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("graceful shutdown error: %v", err)
			return err
		}
		return nil
	}
}

func main() {
	c := loadConfig()

	ln, err := net.Listen("tcp", c.listen)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := c.run(ctx, ln); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
