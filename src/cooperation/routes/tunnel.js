import { ensureLocalMcpServer, getTunnelStatus, probeLocalMcp, switchTunnel } from "../../tunnel.js";
import { buildNetworkingOptionsView, loadNetworkingPrefs, saveNetworkingPrefs } from "../../networking_options.js";
import { listAuthorizedOAuthClients, revokeOAuthClient } from "../../oauth.js";
import { readJsonBody, sendJson } from "./helpers.js";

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

  return false;
}
