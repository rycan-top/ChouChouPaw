// Embedded Tailscale Funnel helper for ChouChouPaw.
//
// Responsibilities:
// 1. Join the user's own Tailscale tailnet using official tsnet (no system install, no admin password).
// 2. Enable Funnel on HTTPS :443 (emitting a one-click enable URL if Funnel/HTTPS is not yet enabled).
// 3. Reverse-proxy public HTTPS requests ONLY to 127.0.0.1:<targetPort> (never 3848),
//    preserving SSE streaming (immediate flush), large POST bodies, and trusted OAuth forwarding headers.
// 4. Communicate lifecycle state to cooperation exclusively via stdout JSON lines.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"tailscale.com/tsnet"
)

const (
	helperProtocolVersion = 1
	forbiddenPanelPort    = 3848
)

// helperVersion can be overridden at build time via -ldflags="-X main.helperVersion=1.0.0"
var helperVersion = "1.0.0"

var emitMu sync.Mutex

func emitEvent(evt map[string]any) {
	emitMu.Lock()
	defer emitMu.Unlock()
	b, err := json.Marshal(evt)
	if err != nil {
		return
	}
	_, _ = os.Stdout.Write(append(b, '\n'))
}

func emitError(code, detail string) {
	// Never leak tokens or auth headers in detail
	clean := strings.TrimSpace(detail)
	if len(clean) > 300 {
		clean = clean[:300]
	}
	emitEvent(map[string]any{
		"type":   "error",
		"code":   code,
		"detail": clean,
	})
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	defaultPort, _ := strconv.Atoi(envOrDefault("GC_TARGET_PORT", "3847"))
	if defaultPort <= 0 {
		defaultPort = 3847
	}
	targetPort := flag.Int("target-port", defaultPort, "Local MCP port on 127.0.0.1 to forward (never 3848)")
	stateDir := flag.String("state-dir", envOrDefault("GC_STATE_DIR", ""), "Directory to persist tsnet node state")
	hostname := flag.String("hostname", envOrDefault("GC_HOSTNAME", "cooperation-device"), "Tailscale device hostname")
	flag.Parse()

	if *targetPort <= 0 || *targetPort > 65535 || *targetPort == forbiddenPanelPort {
		emitError("unknown_error", fmt.Sprintf("invalid or forbidden target port: %d", *targetPort))
		os.Exit(2)
	}
	if strings.TrimSpace(*stateDir) == "" {
		emitError("unknown_error", "missing required --state-dir")
		os.Exit(2)
	}

	forwardSecret := strings.TrimSpace(os.Getenv("GC_FORWARD_SECRET"))

	emitEvent(map[string]any{
		"type":     "starting",
		"version":  helperVersion,
		"protocol": helperProtocolVersion,
	})

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	srv := &tsnet.Server{
		Hostname: strings.TrimSpace(*hostname),
		Dir:      strings.TrimSpace(*stateDir),
		// Suppress verbose tsnet logs so stdout stays pure JSONL and no sensitive info leaks.
		Logf: func(string, ...any) {},
	}
	defer func() {
		_ = srv.Close()
		emitEvent(map[string]any{"type": "stopped"})
	}()

	if err := srv.Start(); err != nil {
		emitError("control_unreachable", err.Error())
		os.Exit(1)
	}

	lc, err := srv.LocalClient()
	if err != nil {
		emitError("control_unreachable", err.Error())
		os.Exit(1)
	}

	// 1. Wait until Tailscale node is logged in and Running
	lastAuthURL := ""
	loginTicker := time.NewTicker(800 * time.Millisecond)
	var fqdn, tailnetName, accountName string
	for {
		st, stErr := lc.Status(ctx)
		if stErr == nil && st != nil {
			if st.BackendState == "NeedsLogin" && st.AuthURL != "" && st.AuthURL != lastAuthURL {
				lastAuthURL = st.AuthURL
				emitEvent(map[string]any{
					"type":     "waiting_login",
					"auth_url": st.AuthURL,
				})
			}
			if st.Self != nil && st.Self.KeyExpiry != nil && !st.Self.KeyExpiry.IsZero() && time.Now().After(*st.Self.KeyExpiry) {
				emitError("key_expired", "tailscale node key expired")
				os.Exit(1)
			}
			if st.BackendState == "Running" && st.Self != nil && st.Self.DNSName != "" {
				fqdn = strings.TrimSuffix(st.Self.DNSName, ".")
				if st.CurrentTailnet != nil {
					tailnetName = st.CurrentTailnet.MagicDNSSuffix
					if tailnetName == "" {
						tailnetName = st.CurrentTailnet.Name
					}
				}
				if u, ok := st.User[st.Self.UserID]; ok {
					accountName = u.LoginName
					if accountName == "" {
						accountName = u.DisplayName
					}
				}
				break
			}
		} else if stErr != nil && !errors.Is(stErr, context.Canceled) {
			if strings.Contains(strings.ToLower(stErr.Error()), "proxy") ||
				strings.Contains(strings.ToLower(stErr.Error()), "timeout") {
				emitError("control_unreachable", stErr.Error())
			}
		}

		select {
		case <-ctx.Done():
			loginTicker.Stop()
			return
		case <-loginTicker.C:
		}
	}
	loginTicker.Stop()

	// 2. Ensure Funnel feature is enabled on the user's tailnet (one-click enable URL if missing)
	lastEnableURL := ""
	funnelTicker := time.NewTicker(2 * time.Second)
	for {
		qf, qErr := lc.QueryFeature(ctx, "funnel")
		if qErr == nil && qf != nil {
			if qf.Complete {
				break
			}
			if qf.Text != "" && qf.CompleteURL != "" && qf.CompleteURL != lastEnableURL {
				lastEnableURL = qf.CompleteURL
				emitEvent(map[string]any{
					"type":       "waiting_funnel_enable",
					"enable_url": qf.CompleteURL,
				})
			} else if qf.CompleteURL != "" && qf.CompleteURL != lastEnableURL {
				lastEnableURL = qf.CompleteURL
				emitEvent(map[string]any{
					"type":       "waiting_funnel_enable",
					"enable_url": qf.CompleteURL,
				})
			}
		} else if qErr != nil && !errors.Is(qErr, context.Canceled) {
			// Some tailnet versions allow direct ListenFunnel even if QueryFeature isn't supported
			break
		}
		select {
		case <-ctx.Done():
			funnelTicker.Stop()
			return
		case <-funnelTicker.C:
		}
	}
	funnelTicker.Stop()

	// 3. Open Funnel listener on :443
	ln, err := srv.ListenFunnel("tcp", ":443")
	if err != nil {
		emitError("control_unreachable", fmt.Sprintf("ListenFunnel failed: %v", err))
		os.Exit(1)
	}
	defer ln.Close()

	// 4. Reverse proxy to 127.0.0.1:<targetPort> with immediate SSE flush & trusted forward headers
	targetURL, _ := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", *targetPort))
	proxy := httputil.NewSingleHostReverseProxy(targetURL)
	proxy.FlushInterval = -1 // Flush immediately for SSE streaming
	proxy.Transport = &http.Transport{
		Proxy: nil, // Never route loopback 127.0.0.1 through system HTTP proxy
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 0, // Allow long-running MCP tool calls & SSE streams
		ExpectContinueTimeout: 2 * time.Second,
	}
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.Header.Set("X-Forwarded-Proto", "https")
		if fqdn != "" {
			req.Header.Set("X-Forwarded-Host", fqdn)
		}
		if forwardSecret != "" {
			req.Header.Set("X-GC-Forward-Secret", forwardSecret)
		} else {
			req.Header.Del("X-GC-Forward-Secret")
		}
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, proxyErr error) {
		if errors.Is(proxyErr, context.Canceled) {
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = io.WriteString(w, `{"ok":false,"error":"local_mcp_unreachable"}`)
	}

	httpSrv := &http.Server{
		Handler:           proxy,
		ReadHeaderTimeout: 30 * time.Second,
		// ReadTimeout and WriteTimeout intentionally 0 for long-lived SSE & MCP POST streaming
	}

	go func() {
		<-ctx.Done()
		shutCtx, shutCancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer shutCancel()
		_ = httpSrv.Shutdown(shutCtx)
	}()

	publicURL := fmt.Sprintf("https://%s", fqdn)
	shortHost := strings.Split(fqdn, ".")[0]
	emitEvent(map[string]any{
		"type":     "ready",
		"url":      publicURL,
		"hostname": shortHost,
		"tailnet":  tailnetName,
		"account":  accountName,
	})

	if err := httpSrv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		emitError("helper_crashed", err.Error())
		os.Exit(1)
	}
}
