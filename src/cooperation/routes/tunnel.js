import { ensureLocalMcpServer, getTunnelStatus, probeLocalMcp, switchTunnel } from "../../tunnel.js";
import { buildNetworkingOptionsView, loadNetworkingPrefs, saveNetworkingPrefs } from "../../networking_options.js";
import { listAuthorizedOAuthClients, revokeOAuthClient } from "../../oauth.js";
import { getEmbeddedTailscaleManager } from "../../component_manager.js";
import { readJsonBody, sendJson } from "./helpers.js";

let _boundBroadcastFn = null;
function ensureComponentSseBridge(broadcastSse) {
  if (typeof broadcastSse !== "function" || _boundBroadcastFn === broadcastSse) return;
  _boundBroadcastFn = broadcastSse;
  const mgr = getEmbeddedTailscaleManager();
  mgr.removeAllListeners("status");
  mgr.on("status", (snap) => {
    try {
      broadcastSse("component_updated", snap);
    } catch {
      // ignore SSE errors
    }
  });
}

function extractTsSafetyFromStatus(status) {
  const ts = status?.providers?.tailscale || {};
  return {
    edition: ts.edition || "unknown",
    machineName: ts.machine_name || "",
    keyExpiryIso: ts.key_expiry_iso || "",
    relayed: Boolean(ts.relayed),
  };
}

/**
 * Local-only (:3848) Tunnel One-Click Selector & OAuth Client Management API routes.
 */
export async function handleTunnelRoutes(req, res, pathname, _url, ctx) {
  if (pathname === "/api/cooperation/tunnel/options" && req.method === "GET") {
    const probePublic = _url?.searchParams?.get("probe") === "1";
    const status = await getTunnelStatus({ probePublic });
    const prefs = loadNetworkingPrefs();
    sendJson(res, 200, buildNetworkingOptionsView(status, prefs, extractTsSafetyFromStatus(status)));
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/oauth-clients" && req.method === "GET") {
    const clients = listAuthorizedOAuthClients();
    sendJson(res, 200, { ok: true, clients, count: clients.length });
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/oauth-clients/revoke" && req.method === "POST") {
    if (!ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const clientId = String(body?.client_id || "").trim();
    const result = revokeOAuthClient(clientId);
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/auto-failover" && req.method === "POST") {
    if (!ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const prefs = saveNetworkingPrefs({
      ...(body?.auto_failover !== undefined ? { auto_failover: Boolean(body.auto_failover) } : {}),
      ...(body?.secondary_option !== undefined ? { secondary_option: String(body.secondary_option || "") } : {}),
      ...(body?.tailscale_mode !== undefined ? { tailscale_mode: String(body.tailscale_mode || "serve") } : {}),
      ...(body?.cloudflare_named_url !== undefined ? { cloudflare_named_url: String(body.cloudflare_named_url || "") } : {}),
      ...(body?.client_audience !== undefined ? { client_audience: String(body.client_audience || "cloud_ai") } : {}),
    });
    const status = await getTunnelStatus({ probePublic: false });
    sendJson(res, 200, {
      ok: true,
      prefs,
      view: buildNetworkingOptionsView(status, prefs, extractTsSafetyFromStatus(status)),
    });
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/save-address" && req.method === "POST") {
    if (!ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const addr = String(body?.address || "").trim();
    const target = String(body?.target || "").trim();
    const tab = String(body?.tab || target || "").trim();
    const isCf = target === "cloudflare" || target === "cloudflare_named" || target === "cloudflare_quick" || tab === "cloudflare";
    const isCustom = target === "custom" || tab === "custom";
    const isNgrok = target === "ngrok" || tab === "ngrok";
    const prefs = saveNetworkingPrefs({
      ...(isCustom ? { custom_public_url: addr } : {}),
      ...(isNgrok ? { ngrok_domain: addr.replace(/^https?:\/\//i, "").replace(/\/mcp$/i, "").split("/")[0] } : {}),
      ...(isCf ? { cloudflare_named_url: addr } : {}),
      saved_address_target: target || tab,
      saved_address: addr,
    });
    sendJson(res, 200, { ok: true, prefs });
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/status" && req.method === "GET") {
    const probePublic = _url?.searchParams?.get("probe") === "1";
    const forceProbe = _url?.searchParams?.get("force") === "1";
    const status = await getTunnelStatus({ probePublic, forceProbe });
    sendJson(res, 200, status);
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/start-local" && req.method === "POST") {
    if (!ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const port = Number(body?.port || process.env.MAC_MCP_PORT || 3847);
    try {
      await ensureLocalMcpServer(port);
      const deadline = Date.now() + 1800;
      while (Date.now() < deadline) {
        const probed = await probeLocalMcp(port);
        if (probed.healthy) break;
        await new Promise((r) => setTimeout(r, 120));
      }
      const status = await getTunnelStatus({ port, probePublic: true, forceProbe: true });
      ctx.broadcastSse?.("tunnel_updated", status);
      sendJson(res, 200, status);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || String(err) });
    }
    return true;
  }

  if (pathname === "/api/cooperation/tunnel/switch" && req.method === "POST") {
    if (!ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    try {
      const hasNgrokDomain = Object.prototype.hasOwnProperty.call(body || {}, "ngrok_domain");
      const hasCustomPublicUrl = Object.prototype.hasOwnProperty.call(body || {}, "custom_public_url");
      const rawProvider = String(body?.provider || "").trim();
      let mappedProvider = rawProvider;
      let tailscaleMode = String(body?.tailscale_mode || "").trim().toLowerCase();
      let pendingPrefsPatch = null;
      if (rawProvider === "tailscale_serve") {
        mappedProvider = "tailscale";
        tailscaleMode = "serve";
        pendingPrefsPatch = { tailscale_mode: "serve" };
      } else if (rawProvider === "tailscale_funnel") {
        mappedProvider = "tailscale";
        tailscaleMode = "funnel";
        pendingPrefsPatch = { tailscale_mode: "funnel" };
      } else if (rawProvider === "cloudflare_quick") {
        mappedProvider = "cloudflare";
      } else if (rawProvider === "cloudflare_named") {
        mappedProvider = "custom";
        if (body?.custom_public_url) pendingPrefsPatch = { cloudflare_named_url: String(body.custom_public_url).trim() };
      }
      const status = await switchTunnel({
        provider: mappedProvider,
        port: Number(body?.port || process.env.MAC_MCP_PORT || 3847),
        ...(hasNgrokDomain ? { ngrokDomain: String(body?.ngrok_domain ?? "").trim() } : {}),
        ...(hasCustomPublicUrl ? { customPublicUrl: String(body?.custom_public_url ?? "").trim() } : {}),
        ...(tailscaleMode ? { tailscaleMode } : {}),
        verifyBeforeSwitch: body?.verify_before_switch === true,
        rollbackOnFail: body?.rollback_on_fail === true,
        forceRestart: body?.force_restart === true,
        waitForReady: body?.wait_for_ready === true,
        onUpdate: (nextStatus) => {
          ctx.broadcastSse?.("tunnel_updated", nextStatus);
        },
      });
      // Mutual exclusion: switching to another provider stops embedded Tailscale if it was enabled
      if (mappedProvider && mappedProvider !== "off") {
        const tsMgr = getEmbeddedTailscaleManager();
        if (tsMgr.getStatus().enabled) {
          ensureComponentSseBridge(ctx.broadcastSse);
          await tsMgr.turnOff().catch(() => {});
        }
      }
      if (pendingPrefsPatch) {
        saveNetworkingPrefs(pendingPrefsPatch);
      }
      ctx.broadcastSse?.("tunnel_updated", status);
      const prefs = loadNetworkingPrefs();
      sendJson(res, 200, {
        ...status,
        options_view: buildNetworkingOptionsView(status, prefs, extractTsSafetyFromStatus(status)),
      });
    } catch (err) {
      if (err?.unsupported) {
        sendJson(res, 200, {
          ok: false,
          unsupported: true,
          code: err.code || "UNSUPPORTED_PLATFORM",
          feature: err.feature || "tunnel",
          platform: process.platform,
          error: err.message,
        });
      } else {
        sendJson(res, 400, { ok: false, error: err?.message || String(err) });
      }
    }
    return true;
  }

  // --- Embedded Tailscale Helper (on-demand switch-download component) ---
  if (pathname.startsWith("/api/cooperation/components/tailscale-helper")) {
    const mgr = getEmbeddedTailscaleManager();
    ensureComponentSseBridge(ctx.broadcastSse);

    if (pathname === "/api/cooperation/components/tailscale-helper/status" && req.method === "GET") {
      sendJson(res, 200, { ok: true, component: mgr.getStatus() });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/logs" && req.method === "GET") {
      const limit = Number(_url?.searchParams?.get("limit") || 80);
      sendJson(res, 200, { ok: true, lines: mgr.readLogs(limit), log_path: mgr.logPath });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/toggle" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const enabled = Boolean(body?.enabled);
      const port = Number(body?.port || process.env.MAC_MCP_PORT || 3847);
      try {
        if (enabled) {
          // Ensure local MCP server (:3847) is up and stop any conflicting active tunnel (mutual exclusion)
          mgr.onBeforeStart = async () => {
            try {
              const curTunnel = await getTunnelStatus({ port, probePublic: false });
              if (curTunnel?.active_provider && curTunnel.active_provider !== "off") {
                await switchTunnel({ provider: "off", port }).catch(() => {});
              }
            } catch {}
            await ensureLocalMcpServer(port).catch(() => {});
          };
          // Kick off turnOn without blocking HTTP response during a 21MB download; return immediate status
          const waitSync = body?.wait === true;
          if (waitSync) {
            const st = await mgr.turnOn({ targetPort: port });
            sendJson(res, 200, { ok: true, component: st });
          } else {
            mgr.turnOn({ targetPort: port }).catch(() => {});
            // Give a short tick so synchronous state transition (downloading/starting) is reflected
            await new Promise((r) => setTimeout(r, 30));
            sendJson(res, 200, { ok: true, component: mgr.getStatus() });
          }
        } else {
          const st = await mgr.turnOff();
          sendJson(res, 200, { ok: true, component: st });
        }
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || String(err), component: mgr.getStatus() });
      }
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/cancel" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const st = mgr.cancelDownload();
      sendJson(res, 200, { ok: true, component: st });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/retry" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const port = Number(body?.port || process.env.MAC_MCP_PORT || 3847);
      mgr.turnOn({ targetPort: port }).catch(() => {});
      await new Promise((r) => setTimeout(r, 30));
      sendJson(res, 200, { ok: true, component: mgr.getStatus() });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/open-login" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const kind = body?.kind === "funnel" ? "funnel" : "login";
      const result = await mgr.openActionUrl(kind);
      sendJson(res, result.ok ? 200 : 400, { ...result, component: mgr.getStatus() });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/switch-account" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const result = await mgr.switchAccount();
      sendJson(res, 200, { ok: true, component: result });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/remove" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      if (body?.confirm !== true) {
        sendJson(res, 400, { ok: false, error: "请确认后再退出登录并删除组件（confirm: true）" });
        return true;
      }
      const st = await mgr.logoutAndRemove();
      sendJson(res, 200, { ok: true, component: st });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/check-update" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const result = await mgr.checkUpdate();
      sendJson(res, result.ok ? 200 : 400, { ...result, component: mgr.getStatus() });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/update" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const result = await mgr.applyUpdate();
      sendJson(res, result.ok ? 200 : 400, { ...result, component: mgr.getStatus() });
      return true;
    }

    if (pathname === "/api/cooperation/components/tailscale-helper/rollback" && req.method === "POST") {
      if (!ctx.verifyMutationAuth(req, res)) return true;
      const result = await mgr.rollback();
      sendJson(res, result.ok ? 200 : 400, { ...result, component: mgr.getStatus() });
      return true;
    }
  }

  return false;
}
