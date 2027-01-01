// Local-only (:3848) Mobile Connection Management API routes.
// Manages the master switch, remote channel readiness check (without switching user's chosen provider),
// 5-minute single-use QR pairing code generation, paired device list, single-device revocation,
// and mobile operation audit logs.

import { getTunnelStatus, switchTunnel } from "../../tunnel.js";
import { getEmbeddedTailscaleManager } from "../../component_manager.js";
import {
  createPairingCode,
  isMobileRemoteEnabled,
  listMobileAuditLogs,
  listPairedDevices,
  revokePairedDevice,
  setMobileRemoteEnabled,
} from "../mobile_auth.js";
import { renderQrSvg } from "../qr_svg.js";
import { readJsonBody, sendJson } from "./helpers.js";

function formatTunnelProviderLabel(prov, tSt) {
  if (prov === "tailscale") {
    const mode = String(tSt?.providers?.tailscale?.mode || tSt?.tailscale_mode || "funnel").toLowerCase();
    return mode === "serve" ? "Tailscale 局域网直连" : "Tailscale 公网直连";
  }
  const labelMap = {
    ngrok: "ngrok",
    cloudflare: "Cloudflare Tunnel",
    custom: "自定义域名",
    tailscale_helper: "内嵌公网直连",
  };
  return labelMap[prov] || prov;
}

export async function resolveMobileRemoteChannel() {
  let tSt = null;
  let tsSt = null;
  try {
    tSt = await getTunnelStatus({ probePublic: false });
  } catch {}
  try {
    tsSt = getEmbeddedTailscaleManager().getStatus();
  } catch {}

  const localTailscaleInstalled = Boolean(tSt?.providers?.tailscale?.installed);
  const localTailscaleRunning = Boolean(tSt?.providers?.tailscale?.running);
  const embeddedState = String(tsSt?.state || "off_not_installed");
  const embeddedError = String(tsSt?.error_message || tsSt?.last_error || "");
  const meta = {
    local_tailscale_installed: localTailscaleInstalled,
    local_tailscale_running: localTailscaleRunning,
    embedded_state: embeddedState,
    embedded_error: embeddedError,
  };

  // Priority 1: Active working user channel (Tailscale Funnel / Cloudflare / ngrok / custom)
  if (tSt) {
    const activeProv = String(tSt.active_provider || "off");
    const activePub = String(tSt.public_url || "").trim().replace(/\/+$/, "");
    if (activeProv !== "off" && activePub.startsWith("https://")) {
      return {
        ready: true,
        provider: activeProv,
        provider_label: formatTunnelProviderLabel(activeProv, tSt),
        public_origin: activePub,
        ...meta,
      };
    }
    // Fallback check across all running providers in case active_provider state lags behind live probe
    for (const prov of ["tailscale", "custom", "cloudflare", "ngrok"]) {
      const p = tSt.providers?.[prov];
      const pub = String(p?.public_url || "").trim().replace(/\/+$/, "");
      if (p?.running && pub.startsWith("https://")) {
        return {
          ready: true,
          provider: prov,
          provider_label: formatTunnelProviderLabel(prov, tSt),
          public_origin: pub,
          ...meta,
        };
      }
    }
  }

  // Priority 2: Embedded Tailscale helper (only when no active user channel is ready)
  const tsUrl = String(tsSt?.public_url || "").trim().replace(/\/+$/, "");
  if (tsSt?.enabled && tsUrl.startsWith("https://")) {
    return {
      ready: true,
      provider: "tailscale_helper",
      provider_label: "内嵌公网直连",
      public_origin: tsUrl,
      ...meta,
    };
  }

  return {
    ready: false,
    provider: "none",
    provider_label: "未开启远程通道",
    public_origin: "",
    ...meta,
  };
}

function buildPairingPayload(channel, code) {
  const pairUrl = `${channel.public_origin}/m?pair=${encodeURIComponent(code.token)}`;
  return {
    pair_url: pairUrl,
    pair_code: code.short_code,
    qr_svg: renderQrSvg(pairUrl, { sizePx: 220 }),
    created_at: code.created_at,
    expires_at: code.expires_at,
    ttl_ms: code.ttl_ms,
  };
}

export async function handleMobileAdminRoutes(req, res, pathname, _url, ctx = {}) {
  if (!pathname.startsWith("/api/cooperation/mobile")) return false;

  if (pathname === "/api/cooperation/mobile/status" && req.method === "GET") {
    const enabled = isMobileRemoteEnabled();
    const channel = await resolveMobileRemoteChannel();
    const devices = listPairedDevices({ includeRevoked: false });
    const audit = listMobileAuditLogs(30);
    let pairing = null;
    if (enabled && channel.ready && _url?.searchParams?.get("qr") === "1") {
      pairing = buildPairingPayload(channel, createPairingCode());
    }
    sendJson(res, 200, {
      ok: true,
      enabled,
      channel,
      devices,
      device_count: devices.length,
      pairing,
      audit,
    });
    return true;
  }

  if (pathname === "/api/cooperation/mobile/toggle" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const enabled = setMobileRemoteEnabled(Boolean(body?.enabled));
    const channel = await resolveMobileRemoteChannel();
    const devices = listPairedDevices({ includeRevoked: false });
    let pairing = null;
    if (enabled && channel.ready) {
      pairing = buildPairingPayload(channel, createPairingCode());
    }
    ctx.broadcastSse?.("mobile_updated", { action: "toggle", enabled, device_count: devices.length });
    sendJson(res, 200, {
      ok: true,
      enabled,
      channel,
      devices,
      device_count: devices.length,
      pairing,
    });
    return true;
  }

  if (pathname === "/api/cooperation/mobile/pairing/refresh" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    if (!isMobileRemoteEnabled()) {
      sendJson(res, 400, { ok: false, error: "请先开启「允许移动设备远程连接」开关" });
      return true;
    }
    const channel = await resolveMobileRemoteChannel();
    if (!channel.ready) {
      sendJson(res, 400, {
        ok: false,
        code: "CHANNEL_NOT_READY",
        error: "远程通道尚未就绪，请先开启远程联网方式",
        channel,
      });
      return true;
    }
    const code = createPairingCode();
    sendJson(res, 200, {
      ok: true,
      channel,
      pairing: buildPairingPayload(channel, code),
    });
    return true;
  }

  if (pathname === "/api/cooperation/mobile/channel/enable" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const mode = String(body?.mode || "auto").trim().toLowerCase();
    const port = Number(process.env.MAC_MCP_PORT || 3847);
    const before = await resolveMobileRemoteChannel();
    if (before.ready) {
      const enabled = isMobileRemoteEnabled();
      sendJson(res, 200, {
        ok: true,
        already_ready: true,
        channel: before,
        pairing: enabled ? buildPairingPayload(before, createPairingCode()) : null,
      });
      return true;
    }

    const useLocalTailscale = mode === "local_tailscale" || (mode === "auto" && before.local_tailscale_installed);
    try {
      if (useLocalTailscale) {
        await switchTunnel({
          provider: "tailscale",
          tailscaleMode: "funnel",
          port,
          waitForReady: true,
          onUpdate: (nextStatus) => {
            ctx.broadcastSse?.("tunnel_updated", nextStatus);
          },
        });
      } else {
        const tsMgr = getEmbeddedTailscaleManager();
        await tsMgr.turnOn();
      }
    } catch (err) {
      const afterErr = await resolveMobileRemoteChannel();
      sendJson(res, 200, {
        ok: false,
        error: err?.message || afterErr.embedded_error || "开启通道失败，请重试或换一种方式",
        channel: afterErr,
      });
      return true;
    }

    const after = await resolveMobileRemoteChannel();
    const enabled = isMobileRemoteEnabled();
    if (!after.ready) {
      const reason = after.embedded_error || (useLocalTailscale ? "本机 Tailscale Funnel 未就绪，请确认已登录 Tailscale 并开启 Funnel" : "内嵌通道正在初始化或需要登录授权");
      sendJson(res, 200, {
        ok: false,
        pending: !useLocalTailscale && (after.embedded_state === "waiting_login" || after.embedded_state === "downloading" || after.embedded_state === "starting" || after.embedded_state === "probing"),
        error: reason,
        channel: after,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      channel: after,
      pairing: enabled ? buildPairingPayload(after, createPairingCode()) : null,
    });
    return true;
  }

  if (pathname === "/api/cooperation/mobile/devices/revoke" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const resRevoke = revokePairedDevice(body?.device_id || body?.id || "");
    if (!resRevoke.ok) {
      sendJson(res, 400, resRevoke);
      return true;
    }
    const devices = listPairedDevices({ includeRevoked: false });
    ctx.broadcastSse?.("mobile_updated", { action: "revoked", device_id: resRevoke.device?.id, device_count: devices.length });
    sendJson(res, 200, {
      ok: true,
      revoked: resRevoke.device,
      devices,
      device_count: devices.length,
    });
    return true;
  }

  if (pathname === "/api/cooperation/mobile/audit" && req.method === "GET") {
    const limit = Number(_url?.searchParams?.get("limit") || 50);
    sendJson(res, 200, { ok: true, audit: listMobileAuditLogs(limit) });
    return true;
  }

  sendJson(res, 404, { ok: false, error: "Unknown mobile admin route" });
  return true;
}
