// ups-sentinel-agent: a tiny daemon that runs on a client machine managed by
// UPS Sentinel. It exposes an authenticated shutdown endpoint and periodically
// reports a heartbeat to the Sentinel server.
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

const version = "0.1.0"

type config struct {
	listen      string
	token       string
	serverURL   string
	clientID    string
	shutdownCmd string
	heartbeat   time.Duration
	dryRun      bool
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func loadConfig() config {
	var c config
	flag.StringVar(&c.listen, "listen", envOr("AGENT_LISTEN", ":8765"), "address to listen on")
	flag.StringVar(&c.token, "token", envOr("AGENT_TOKEN", ""), "bearer token required for shutdown (and heartbeat auth)")
	flag.StringVar(&c.serverURL, "server", envOr("AGENT_SERVER", ""), "Sentinel server base URL, e.g. http://golem:3000")
	flag.StringVar(&c.clientID, "id", envOr("AGENT_ID", ""), "this client's id as registered in Sentinel")
	flag.StringVar(&c.shutdownCmd, "shutdown-cmd", envOr("AGENT_SHUTDOWN_CMD", "systemctl poweroff"), "command to run on shutdown")
	hb := envOr("AGENT_HEARTBEAT", "15s")
	flag.StringVar(&hb, "heartbeat", hb, "heartbeat interval (e.g. 15s)")
	flag.BoolVar(&c.dryRun, "dry-run", os.Getenv("AGENT_DRY_RUN") == "1", "log the shutdown command instead of running it")
	flag.Parse()

	d, err := time.ParseDuration(hb)
	if err != nil {
		log.Fatalf("invalid heartbeat interval %q: %v", hb, err)
	}
	c.heartbeat = d
	if c.token == "" {
		log.Fatal("an agent token is required (--token or AGENT_TOKEN)")
	}
	return c
}

func authorized(r *http.Request, token string) bool {
	h := r.Header.Get("Authorization")
	const p = "Bearer "
	if !strings.HasPrefix(h, p) {
		return false
	}
	return strings.TrimSpace(h[len(p):]) == token
}

func (c config) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !authorized(r, c.token) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	log.Printf("shutdown requested from %s", r.RemoteAddr)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "dryRun": c.dryRun})

	// Run after the response is flushed so the server gets confirmation.
	go func() {
		time.Sleep(1 * time.Second)
		parts := strings.Fields(c.shutdownCmd)
		if len(parts) == 0 {
			log.Print("empty shutdown command, nothing to do")
			return
		}
		if c.dryRun {
			log.Printf("[dry-run] would execute: %s", c.shutdownCmd)
			return
		}
		log.Printf("executing: %s", c.shutdownCmd)
		cmd := exec.Command(parts[0], parts[1:]...)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			log.Printf("shutdown command failed: %v", err)
		}
	}()
}

func handleStatus(w http.ResponseWriter, _ *http.Request) {
	host, _ := os.Hostname()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"status":   "ok",
		"version":  version,
		"hostname": host,
	})
}

func (c config) sendHeartbeat(client *http.Client) {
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
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Printf("heartbeat rejected: HTTP %d", resp.StatusCode)
	}
}

func (c config) heartbeatLoop() {
	client := &http.Client{Timeout: 5 * time.Second}
	c.sendHeartbeat(client) // immediate first beat
	ticker := time.NewTicker(c.heartbeat)
	defer ticker.Stop()
	for range ticker.C {
		c.sendHeartbeat(client)
	}
}

func main() {
	c := loadConfig()

	mux := http.NewServeMux()
	mux.HandleFunc("/shutdown", c.handleShutdown)
	mux.HandleFunc("/status", handleStatus)

	if c.serverURL != "" && c.clientID != "" {
		go c.heartbeatLoop()
		log.Printf("heartbeat -> %s every %s (id=%s)", c.serverURL, c.heartbeat, c.clientID)
	} else {
		log.Print("heartbeat disabled (set --server and --id to enable)")
	}

	srv := &http.Server{
		Addr:              c.listen,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("ups-sentinel-agent %s listening on %s (shutdown: %q)", version, c.listen, c.shutdownCmd)
	if err := srv.ListenAndServe(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
