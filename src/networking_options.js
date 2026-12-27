/**
 * B9: Side-by-Side Networking Options (5 parallel options + audience-aware recommendations + AI install prompts + switch confirmation + auto-failover setting).
 * Pure, plain-language helpers with zero raw jargon leaks and zero secret exposure.
 */
import fs from "node:fs";
import path from "node:path";
import { homeDir } from "./platform.js";

export const NETWORKING_OPTION_IDS = Object.freeze([
  "tailscale_serve",
  "ngrok",
  "cloudflare_named",
  "tailscale_funnel",
  "cloudflare_quick",
]);

function getNetworkingPrefsPath() {
  const runDir = process.env.MAC_MCP_RUN_DIR?.trim() || path.join(homeDir(), ".gemini", "mac-mcp-run");
  return path.join(runDir, "networking-prefs.json");
}

function nextMonthFirstLabel(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const nextMonth = ((d.getMonth() + 1) % 12) + 1;
  return `${nextMonth} 月 1 日恢复`;
}

export function loadNetworkingPrefs() {
  try {
    const raw = JSON.parse(fs.readFileSync(getNetworkingPrefsPath(), "utf8"));
    return {
      auto_failover: raw?.auto_failover !== false, // default ON; explicit manual off preserved
      secondary_option: NETWORKING_OPTION_IDS.includes(raw?.secondary_option) ? raw.secondary_option : "",
      tailscale_mode: raw?.tailscale_mode === "funnel" ? "funnel" : "serve",
      cloudflare_named_url: String(raw?.cloudflare_named_url || "").trim(),
      client_audience: raw?.client_audience === "private_device" ? "private_device" : "cloud_ai",
      updated_at: raw?.updated_at || null,
    };
  } catch {
    return {
      auto_failover: true,
      secondary_option: "",
      tailscale_mode: "serve",
      cloudflare_named_url: "",
      client_audience: "cloud_ai",
      updated_at: null,
    };
  }
}

export function saveNetworkingPrefs(patch = {}) {
  const cur = loadNetworkingPrefs();
  const next = {
    auto_failover: patch.auto_failover !== undefined ? Boolean(patch.auto_failover) : cur.auto_failover,
    secondary_option: patch.secondary_option !== undefined
      ? (NETWORKING_OPTION_IDS.includes(patch.secondary_option) ? patch.secondary_option : "")
      : cur.secondary_option,
    tailscale_mode: patch.tailscale_mode === "funnel" ? "funnel" : (patch.tailscale_mode === "serve" ? "serve" : cur.tailscale_mode),
    cloudflare_named_url: patch.cloudflare_named_url !== undefined
      ? String(patch.cloudflare_named_url || "").trim()
      : cur.cloudflare_named_url,
    client_audience: patch.client_audience === "private_device"
      ? "private_device"
      : (patch.client_audience === "cloud_ai" ? "cloud_ai" : cur.client_audience),
    updated_at: new Date().toISOString(),
  };
  const target = getNetworkingPrefsPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, target);
  return next;
}

/**
 * Inspect Tailscale edition, machine-name privacy, and key-expiry reminder (<=30 days).
 */
export function inspectTailscaleSafety({
  edition = "unknown", // "standalone" | "appstore" | "oss" | "unknown"
  machineName = "",
  keyExpiryIso = "",
  relayed = false,
  nowMs = Date.now(),
} = {}) {
  const warnings = [];
  const funnelSupported = edition === "oss" || edition === "unknown";
  if (edition === "standalone" || edition === "appstore") {
    warnings.push("当前为 macOS 图形版 Tailscale，不支持公网直连（Funnel）；建议改用「Tailscale 私有组网」或 Cloudflare / ngrok，或改装开源命令行版。");
  }
  const cleanName = String(machineName || "").trim();
  if (cleanName && /(company|corp|work|admin|@|\d{6,}|macbook-pro-of)/i.test(cleanName)) {
    warnings.push("机器名会进入公开 HTTPS 证书日志，建议改为简单中性名称（如 home-mac）。");
  }
  let keyDaysLeft = null;
  let keyExpiringSoon = false;
  if (keyExpiryIso) {
    const expMs = Date.parse(keyExpiryIso);
    if (Number.isFinite(expMs)) {
      keyDaysLeft = Math.ceil((expMs - nowMs) / 86400_000);
      if (keyDaysLeft <= 30) {
        keyExpiringSoon = true;
        warnings.push(`节点密钥还有 ${Math.max(0, keyDaysLeft)} 天过期，建议在 Tailscale 后台关闭密钥过期（Disable Key Expiry）防止无声断开。`);
      }
    }
  }
  return {
    edition,
    funnel_supported: funnelSupported,
    relayed: Boolean(relayed),
    relay_note: relayed ? "当前经中继转发，稍慢但不影响派活。" : "",
    key_days_left: keyDaysLeft,
    key_expiring_soon: keyExpiringSoon,
    warnings,
  };
}

/**
 * Build self-contained, plain-language "让 AI 帮我装" prompt for each of the 5 networking options.
 * Auto-fills real domain and live status when known; never embeds tokens, passwords, or secrets.
 */
export function buildNetworkingInstallPrompt(
  optionId,
  { port = 3847, currentUrl = "", domain = "", statusLabel = "" } = {},
) {
  const safePort = Number(port) || 3847;
  const safeUrl = String(currentUrl || "").trim();
  const safeDomain = String(domain || "").trim();
  const safeStatus = String(statusLabel || "").trim();
  const statusLine = [
    safeUrl ? `当前地址：${safeUrl}` : (safeDomain ? `当前已知域名：${safeDomain}` : ""),
    safeStatus ? `当前检测状态：${safeStatus}` : "",
  ].filter(Boolean).join(" · ");

  const safetyBlock = [
    "【安全边界（必须遵守）】",
    "1. 不要索要或记录我的账号密码、API Key、authtoken 等凭据，也不要把凭据上传或写入日志。",
    "2. 公司电脑全程不安装任何软件，所有操作只在我本机电脑完成。",
    "3. 每条终端命令执行前先用大白话说明作用，等我确认再跑。",
    "4. 如果同一步连续失败 2 次，立刻停下并把报错原文和当前状态汇报给我，不要擅自换成其他公网方案。",
  ].join("\n");

  const reportBlock = [
    "【完成后汇报格式】",
    "- 当前使用的连接方式与完整地址（含 /mcp）",
    "- 本机 /health 与远程地址验证结果",
    "- 下一步需要在智能体侧粘贴的地址与重新授权说明",
  ].join("\n");

  switch (optionId) {
    case "tailscale_serve":
      return [
        "请帮我配置 Gemini Cooperation 的「Tailscale 私有组网」远程连接（适合 Muse 或我自己的设备）。",
        `目标：把本机 127.0.0.1:${safePort} 通过私有加密网络暴露为固定 ${safeUrl || (safeDomain ? `https://${safeDomain}/mcp` : "https://<机器名>.<网络名>.ts.net/mcp")}，仅限我的设备和加入同一 tailnet 的 AI 访问。`,
        statusLine ? `当前状态：${statusLine}` : "",
        "注意：纯私网地址无法供 Gemini 网页版等云端 AI 完成 OAuth 换令牌，如需云端 AI 访问请改用 Funnel / Cloudflare / ngrok。",
        "",
        safetyBlock,
        "",
        "【步骤】",
        "1. 检查本机 Tailscale 安装与登录状态；未装则引导我安装并登录。",
        "2. 引导我在 Tailscale 后台打开域内 HTTPS 证书开关，并关闭节点密钥过期（Disable Key Expiry）防止无声断开。",
        `3. 先关闭公网 Funnel（tailscale funnel --https=443 off），再执行 tailscale serve --bg ${safePort}，用 tailscale serve status --json 确认 AllowFunnel 未开启。`,
        `4. 验证本机 http://127.0.0.1:${safePort}/health 与私网 /health 均返回 200。`,
        "5. 给我一步步提示，把带 /mcp 的完整地址粘贴到 Muse / 我的设备侧完成一次登录授权。",
        "",
        reportBlock,
      ].filter(Boolean).join("\n");

    case "ngrok":
      return [
        "请帮我配置 Gemini Cooperation 的「ngrok 固定地址」远程连接。",
        `目标：把本机 127.0.0.1:${safePort} 映射到我的 ngrok 固定域名（${safeUrl || (safeDomain ? `https://${safeDomain}/mcp` : "https://<domain>.ngrok-free.dev/mcp")}）。`,
        statusLine ? `当前状态：${statusLine}` : "",
        "注意：公网可见、靠登录授权把关；免费版每月 2 万次请求 + 1GB 流量，用完会断到下月 1 日。",
        "",
        safetyBlock,
        "",
        "【步骤】",
        "1. 检查本机是否已安装 ngrok；未装则提示用 Homebrew 安装。",
        "2. 让我自己在终端或 Cooperation 钥匙串配置 authtoken（你不要查看或打印 token）。",
        `3. 启动 ngrok 指向 127.0.0.1:${safePort} 并绑定固定域名，读取完整 HTTPS 地址。`,
        `4. 验证 http://127.0.0.1:${safePort}/health 与公网 /health 均返回 200。`,
        "",
        reportBlock,
      ].filter(Boolean).join("\n");

    case "cloudflare_named":
      return [
        "请帮我配置 Gemini Cooperation 的「Cloudflare 自有域名隧道」远程连接。",
        `目标：把本机 127.0.0.1:${safePort} 绑定到我的 Cloudflare 自有域名（${safeUrl || (safeDomain ? `https://${safeDomain}/mcp` : "https://<子域名>/mcp")}）。`,
        statusLine ? `当前状态：${statusLine}` : "",
        "注意：免费、无月请求上限；单次回复超过 2 分钟会中断；不要在 Cloudflare 后台给该域名加登录拦截页，否则 AI 连不进来。",
        "",
        safetyBlock,
        "",
        "【步骤】",
        "1. 检查本机是否已安装 cloudflared；未装则提示安装。",
        "2. 引导我执行 cloudflared tunnel login 授权一次，创建命名隧道并配置 DNS 指向我的子域名。",
        `3. 将隧道指向 http://127.0.0.1:${safePort}（使用稳定连接模式避开代理超时）。`,
        `4. 验证 http://127.0.0.1:${safePort}/health 与自有域名 /health 均返回 200。`,
        "",
        reportBlock,
      ].filter(Boolean).join("\n");

    case "tailscale_funnel":
      return [
        "请帮我配置 Gemini Cooperation 的「Tailscale 公网直连 (Funnel)」远程连接（适合 Gemini 网页版等云端 AI）。",
        `目标：把本机 127.0.0.1:${safePort} 通过 Tailscale Funnel 暴露为固定公网地址 ${safeUrl || (safeDomain ? `https://${safeDomain}/mcp` : "https://<机器名>.<网络名>.ts.net/mcp")}。`,
        statusLine ? `当前状态：${statusLine}` : "",
        "注意：公网入口任何人拿到地址都能尝试连接，靠登录授权把关；必须使用开源命令行版 Tailscale（macOS 图形版无法跑 Funnel）。",
        "",
        safetyBlock,
        "",
        "【固化步骤】",
        "1. 检查本机 tailscale 版本与路径（确认是开源命令行版 /opt/homebrew/bin/tailscale 而非 macOS 图形版），若为图形版先提醒我选择改装或改用 Cloudflare / ngrok。",
        "2. 确认 Tailscale 后台已开启 HTTPS 与 Funnel 权限，并建议关闭节点密钥过期（Disable Key Expiry）。",
        `3. 确认本机 http://127.0.0.1:${safePort}/health 返回 200（仅暴露 3847，绝不暴露 3848 面板）。`,
        `4. 执行 tailscale funnel --bg ${safePort}，用 tailscale funnel status --json 确认 AllowFunnel 为 true。`,
        `5. 从公网验证 ${safeUrl ? safeUrl.replace(/\/mcp$/, "/health") : (safeDomain ? `https://${safeDomain}/health` : "https://<ts.net域名>/health")} 返回 200。`,
        "6. 给我完整 /mcp 地址，提醒我在云端 AI 连接器中粘贴并完成一次登录授权。",
        "",
        reportBlock,
      ].filter(Boolean).join("\n");

    case "cloudflare_quick":
    default:
      return [
        "请帮我开启 Gemini Cooperation 的「Cloudflare 临时连接」用于快速试用或临时救急。",
        `目标：把本机 127.0.0.1:${safePort} 临时映射到 *.trycloudflare.com/mcp。`,
        statusLine ? `当前状态：${statusLine}` : "",
        "注意：地址每次重启都会变化，需要到 AI 侧重新粘贴并授权；长任务可能中断，仅适合临时救急。",
        "",
        safetyBlock,
        "",
        "【步骤】",
        "1. 检查本机是否已安装 cloudflared；未装则提示安装。",
        `2. 启动临时隧道指向 http://127.0.0.1:${safePort}。`,
        "3. 提取生成的 https://*.trycloudflare.com/mcp 地址并验证 /health 返回 200。",
        "",
        reportBlock,
      ].filter(Boolean).join("\n");
  }
}

/**
 * Build the 5 side-by-side networking option cards from live tunnel status + user prefs.
 */
export function buildNetworkingOptionsView(tunnelStatus = {}, prefs = loadNetworkingPrefs(), tsSafety = {}) {
  const activeProv = String(tunnelStatus?.active_provider || "off");
  const providers = tunnelStatus?.providers || {};
  const port = Number(tunnelStatus?.local_mcp?.port || process.env.MAC_MCP_PORT || 3847);
  const tsInfo = providers.tailscale || {};
  const ngrokInfo = providers.ngrok || {};
  const cfInfo = providers.cloudflare || {};
  const mergedTsSafetyInput = {
    edition: tsSafety?.edition || tsInfo.edition || "unknown",
    machineName: tsSafety?.machineName || tsInfo.machine_name || "",
    keyExpiryIso: tsSafety?.keyExpiryIso || tsInfo.key_expiry_iso || "",
    relayed: tsSafety?.relayed !== undefined ? Boolean(tsSafety.relayed) : Boolean(tsInfo.relayed),
    ...(tsSafety?.nowMs ? { nowMs: tsSafety.nowMs } : {}),
  };
  const safety = inspectTailscaleSafety(mergedTsSafetyInput);

  // Real-state detection: prefer actual probe booleans (serve_active / funnel_active) over prefs
  const hasRealTsFlags = typeof tsInfo.funnel_active === "boolean" || typeof tsInfo.serve_active === "boolean";
  const isTsFunnelActive = hasRealTsFlags
    ? Boolean(tsInfo.funnel_active)
    : (activeProv === "tailscale" && prefs.tailscale_mode === "funnel");
  const isTsServeActive = hasRealTsFlags
    ? Boolean(tsInfo.serve_active && !tsInfo.funnel_active)
    : (activeProv === "tailscale" && prefs.tailscale_mode !== "funnel");
  const isNgrokActive = activeProv === "ngrok";
  const isCfNamedActive = activeProv === "custom" && Boolean(prefs.cloudflare_named_url);
  const isCfQuickActive = activeProv === "cloudflare";
  const isCustomOnlyActive = activeProv === "custom" && !isCfNamedActive;

  const layerState = String(tunnelStatus?.tunnel_layer?.state || "off");
  const activeUrl = String(tunnelStatus?.mcp_url || "").trim();
  const errReason = String(tunnelStatus?.tunnel_layer?.probe_error || tunnelStatus?.last_error || "").trim();
  const tsKnownDomain = String(tsInfo.dns_name || "").trim() || (String(tsInfo.public_url || "").replace(/^https?:\/\//i, "").replace(/\/+$/, ""));
  const ngrokKnownDomain = String(tunnelStatus?.ngrok_domain || "").trim();
  const cfNamedAddr = String(prefs.cloudflare_named_url || "").trim();

  const isNgrokExhausted = Boolean(
    tunnelStatus?.ngrok_usage?.quota_exhausted ||
    tunnelStatus?.tunnel_layer?.error_code === "ngrok_quota_exhausted" ||
    tunnelStatus?.connectivity?.status === "quota_exhausted",
  );
  const ngrokResetLabel = nextMonthFirstLabel(tsSafety?.nowMs || Date.now());

  const clientAudience = prefs?.client_audience === "private_device" ? "private_device" : "cloud_ai";
  const recommendFunnel = clientAudience === "cloud_ai" && safety.funnel_supported;
  const recommendCfNamed = clientAudience === "cloud_ai" && !recommendFunnel && Boolean(cfNamedAddr);
  const recommendNgrok = clientAudience === "cloud_ai" && !recommendFunnel && !recommendCfNamed && !isNgrokExhausted;
  const recommendCfQuick = clientAudience === "cloud_ai" && !recommendFunnel && !recommendCfNamed && !recommendNgrok;
  const recommendServe = clientAudience === "private_device";

  const statusFor = (isActive, isSecondary) => {
    if (isActive) {
      if (tunnelStatus?.starting) return { state: "connecting", label: "连接中…" };
      if (layerState === "connected") return { state: "connected", label: "已连接" };
      if (layerState === "disconnected") return { state: "disconnected", label: errReason ? `已断开：${errReason}` : "已断开" };
      return { state: "connected", label: "已开启" };
    }
    if (isSecondary) return { state: "connected", label: "第二通道已开启" };
    return { state: "off", label: "未开启" };
  };

  const tsServeStatus = statusFor(isTsServeActive, prefs.secondary_option === "tailscale_serve");
  const ngrokStatus = statusFor(isNgrokActive, prefs.secondary_option === "ngrok");
  const cfNamedStatus = statusFor(isCfNamedActive, prefs.secondary_option === "cloudflare_named");
  const tsFunnelStatus = statusFor(isTsFunnelActive, prefs.secondary_option === "tailscale_funnel");
  const cfQuickStatus = statusFor(isCfQuickActive, prefs.secondary_option === "cloudflare_quick");

  const tsServeWarnings = [
    ...safety.warnings.filter((w) => !w.includes("Funnel")),
    ...(clientAudience === "cloud_ai"
      ? ["仅私网可见：Gemini 网页版等云端 AI 授权换令牌时进不来会卡住；如连云端 AI 请选公网入口。"]
      : []),
  ];

  const options = [
    {
      id: "tailscale_serve",
      switch_provider: "tailscale",
      tailscale_mode: "serve",
      title: "Tailscale 私有组网",
      recommended: recommendServe,
      public_exposure: false,
      audience: "适合 Muse（已加入你的 tailnet）或你自己的设备长期私密连接",
      cost_and_limits: "免费 · 无月次数上限 · 只有你的设备和已批准的私网设备能连",
      ready: Boolean(tsInfo.installed),
      ready_badge: tsInfo.installed ? "已就绪，点开即可" : "未安装",
      active: isTsServeActive,
      secondary: prefs.secondary_option === "tailscale_serve",
      status: tsServeStatus,
      address: isTsServeActive ? (tsInfo.mcp_url || activeUrl) : (tsKnownDomain ? `https://${tsKnownDomain}/mcp` : ""),
      privacy_note: "只有你的设备和已加入你私网的 AI 能访问",
      mutually_exclusive_with: ["tailscale_funnel"],
      warnings: tsServeWarnings,
      ai_prompt: buildNetworkingInstallPrompt("tailscale_serve", {
        port,
        currentUrl: isTsServeActive ? (tsInfo.mcp_url || activeUrl) : "",
        domain: tsKnownDomain,
        statusLabel: tsServeStatus.label,
      }),
    },
    {
      id: "ngrok",
      switch_provider: "ngrok",
      title: "ngrok 固定地址",
      recommended: recommendNgrok,
      public_exposure: true,
      audience: "适合已有 ngrok 账号、需要固定公网地址给云端 AI 调用",
      cost_and_limits: "免费版每月 2 万次请求 + 1GB 流量，用完会断到下月 1 日",
      ready: Boolean(ngrokInfo.installed && ngrokKnownDomain && !isNgrokExhausted),
      quota_exhausted: isNgrokExhausted,
      ready_badge: !ngrokInfo.installed
        ? "未安装"
        : (isNgrokExhausted
            ? `本月额度已用完，${ngrokResetLabel}`
            : (ngrokKnownDomain ? "已就绪，点开即可" : "已安装，待填域名")),
      needs_domain: Boolean(ngrokInfo.installed && !ngrokKnownDomain && !isNgrokExhausted),
      active: isNgrokActive,
      secondary: prefs.secondary_option === "ngrok",
      status: ngrokStatus,
      address: isNgrokActive ? activeUrl : (ngrokKnownDomain ? `https://${ngrokKnownDomain}/mcp` : ""),
      public_warning: "公网可见，靠登录授权把关",
      usage: tunnelStatus?.ngrok_usage || null,
      warnings: isNgrokExhausted ? [`本月额度已用完，${ngrokResetLabel}，暂不可用。`] : [],
      ai_prompt: buildNetworkingInstallPrompt("ngrok", {
        port,
        currentUrl: isNgrokActive ? activeUrl : "",
        domain: ngrokKnownDomain,
        statusLabel: isNgrokExhausted ? `本月额度已用完，${ngrokResetLabel}` : ngrokStatus.label,
      }),
    },
    {
      id: "cloudflare_named",
      switch_provider: "custom",
      title: "Cloudflare 自有域名隧道",
      recommended: recommendCfNamed,
      public_exposure: true,
      audience: "适合自有域名用户，给云端 AI 提供无月次数上限的长期固定地址",
      cost_and_limits: "免费、无月次数上限 · 单次回复超过 2 分钟可能中断 · 别在后台加登录拦截页",
      ready: Boolean(cfInfo.installed && cfNamedAddr),
      needs_domain: !cfNamedAddr,
      ready_badge: !cfInfo.installed ? "未安装" : (cfNamedAddr ? "已就绪，点开即可" : "待填自有域名"),
      active: isCfNamedActive,
      secondary: prefs.secondary_option === "cloudflare_named",
      status: cfNamedStatus,
      address: cfNamedAddr || (isCfNamedActive ? activeUrl : ""),
      public_warning: "公网可见，靠登录授权把关",
      warnings: [],
      ai_prompt: buildNetworkingInstallPrompt("cloudflare_named", {
        port,
        currentUrl: cfNamedAddr,
        domain: cfNamedAddr.replace(/^https?:\/\//i, "").replace(/\/.*$/, ""),
        statusLabel: cfNamedStatus.label,
      }),
    },
    {
      id: "tailscale_funnel",
      switch_provider: "tailscale",
      tailscale_mode: "funnel",
      title: "Tailscale 公网直连 (Funnel)",
      recommended: recommendFunnel,
      public_exposure: true,
      audience: "适合 Gemini 网页版等云端 AI，免买域名、无月次数上限的固定公网地址",
      cost_and_limits: "免费 · 无月次数上限 · 需开源命令行版 Tailscale（图形版不支持）",
      ready: Boolean(tsInfo.installed && safety.funnel_supported),
      ready_badge: !tsInfo.installed ? "未安装" : (safety.funnel_supported ? "已就绪，点开即可" : "需开源版 CLI"),
      active: isTsFunnelActive,
      secondary: prefs.secondary_option === "tailscale_funnel",
      status: tsFunnelStatus,
      address: isTsFunnelActive ? (tsInfo.mcp_url || activeUrl) : (tsKnownDomain ? `https://${tsKnownDomain}/mcp` : ""),
      public_warning: "任何人拿到地址都能尝试连接，靠登录授权把关",
      mutually_exclusive_with: ["tailscale_serve"],
      warnings: safety.funnel_supported ? [] : ["macOS 图形版 Tailscale 无法跑 Funnel，建议改用 Cloudflare 自有域名、ngrok 或改装开源命令行版。"],
      ai_prompt: buildNetworkingInstallPrompt("tailscale_funnel", {
        port,
        currentUrl: isTsFunnelActive ? (tsInfo.mcp_url || activeUrl) : "",
        domain: tsKnownDomain,
        statusLabel: tsFunnelStatus.label,
      }),
    },
    {
      id: "cloudflare_quick",
      switch_provider: "cloudflare",
      title: "Cloudflare 临时连接",
      recommended: recommendCfQuick,
      public_exposure: true,
      audience: "适合零注册快速试用或临时救急（不建议常驻）",
      cost_and_limits: "免费 · 重启后地址会变需重新授权 · 长任务可能中断，适合临时救急",
      ready: Boolean(cfInfo.installed),
      ready_badge: cfInfo.installed ? "已就绪，点开即可" : "未安装",
      active: isCfQuickActive,
      secondary: prefs.secondary_option === "cloudflare_quick",
      status: cfQuickStatus,
      address: isCfQuickActive ? activeUrl : "",
      public_warning: "临时公网地址，重启会变，切换后需到智能体侧重新授权",
      warnings: [],
      ai_prompt: buildNetworkingInstallPrompt("cloudflare_quick", {
        port,
        currentUrl: isCfQuickActive ? activeUrl : "",
        statusLabel: cfQuickStatus.label,
      }),
    },
  ];

  const activeOpt = options.find((o) => o.active) || null;
  const activeOptionId = activeOpt
    ? activeOpt.id
    : (isCustomOnlyActive ? "custom" : (activeProv === "off" ? "off" : activeProv));
  const activeOptionTitle = activeOpt
    ? activeOpt.title
    : (isCustomOnlyActive ? "自定义地址" : (activeProv === "off" ? "已关闭" : activeProv));

  return {
    ok: true,
    port,
    client_audience: clientAudience,
    auto_failover: prefs.auto_failover,
    auto_failover_note: "故障时自动切换到另一套并通知我（切换后需要重新授权）",
    secondary_option: prefs.secondary_option,
    active_provider: activeProv,
    active_option_id: activeOptionId,
    active_option_title: activeOptionTitle,
    active_url: activeUrl,
    last_verified_at: tunnelStatus?.last_verified_at || tunnelStatus?.tunnel_layer?.checked_at || null,
    oauth_reauth_hint: "切换连接方式后地址会改变，旧地址令牌将被拒绝，请复制新完整 HTTPS 地址（含 /mcp）到智能体侧重新授权。",
    tailscale_safety: safety,
    options,
  };
}
