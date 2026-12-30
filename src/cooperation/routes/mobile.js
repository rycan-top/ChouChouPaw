// Local-only (:3848) Mobile Connection Management API routes.
// Manages the master switch, remote channel readiness check (without switching user's chosen provider),
// 5-minute single-use QR pairing code generation, paired device list, single-device revocation,
// and mobile operation audit logs.

import { getTunnelStatus } from "../../tunnel.js";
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

export async function resolveMobileRemoteChannel() {
  // 1. Check embedded Tailscale switch-download helper first if active
  try {
    const tsMgr = getEmbeddedTailscaleManager();
    const tsSt = tsMgr.getStatus();
    const tsUrl = String(tsSt?.public_url || "").trim().replace(/\/+$/, "");
    if (tsSt?.enabled && tsUrl.startsWith("https://")) {
      return {
        ready: true,
        provider: "tailscale_helper",
        provider_label: "内置 Tailscale",
        public_origin: tsUrl,
      };
    }
  } catch {}

  // 2. Check user's active tunnel / networking option (never switch it)
  try {
    const tSt = await getTunnelStatus({ probePublic: false });
    const pub = String(tSt?.public_url || "").trim().replace(/\/+$/, "");
    const prov = String(tSt?.active_provider || "off");
    if (prov !== "off" && pub.startsWith("https://")) {
      const labelMap = {
        tailscale: "Tailscale",
        ngrok: "ngrok",
        cloudflare: "Cloudflare Tunnel",
        custom: "自定义域名",
      };
      return {
        ready: true,
        provider: prov,
        provider_label: labelMap[prov] || prov,
        public_origin: pub,
      };
    }
  } catch {}

  return {
    ready: false,
    provider: "none",
    provider_label: "未开启远程通道",
    public_origin: "",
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
      const code = createPairingCode();
      const pairUrl = `${channel.public_origin}/m?pair=${encodeURIComponent(code.token)}`;
      pairing = {
        pair_url: pairUrl,
        qr_svg: renderQrSvg(pairUrl, { sizePx: 204 }),
        created_at: code.created_at,
        expires_at: code.expires_at,
        ttl_ms: code.ttl_ms,
      };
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
      const code = createPairingCode();
      const pairUrl = `${channel.public_origin}/m?pair=${encodeURIComponent(code.token)}`;
      pairing = {
        pair_url: pairUrl,
        qr_svg: renderQrSvg(pairUrl, { sizePx: 204 }),
        created_at: code.created_at,
        expires_at: code.expires_at,
        ttl_ms: code.ttl_ms,
      };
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
    const pairUrl = `${channel.public_origin}/m?pair=${encodeURIComponent(code.token)}`;
    sendJson(res, 200, {
      ok: true,
      channel,
      pairing: {
        pair_url: pairUrl,
        qr_svg: renderQrSvg(pairUrl, { sizePx: 204 }),
        created_at: code.created_at,
        expires_at: code.expires_at,
        ttl_ms: code.ttl_ms,
      },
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
