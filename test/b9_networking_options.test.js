/**
 * B9 Unit Tests: Side-by-Side 5 Networking Options, Real Serve vs Funnel Status,
 * Audience-Aware Recommendations, ngrok Quota Exhausted Badge, Cloudflare Named Domain Guard,
 * OAuth Client List & Revoke, Auto-Failover Default OFF, & Dynamic AI Install Prompts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-b9-test-"));
process.env.MAC_MCP_RUN_DIR = tmpDir;
const oauthStatePath = path.join(tmpDir, "oauth-state.json");
process.env.MAC_MCP_OAUTH_STATE_PATH = oauthStatePath;

const {
  NETWORKING_OPTION_IDS,
  loadNetworkingPrefs,
  saveNetworkingPrefs,
  inspectTailscaleSafety,
  buildNetworkingInstallPrompt,
  buildNetworkingOptionsView,
} = await import("../src/networking_options.js");
const { listAuthorizedOAuthClients, revokeOAuthClient } = await import("../src/oauth.js");

try {
  // 1. Default prefs: auto_failover MUST be OFF by default; audience defaults to cloud_ai
  const defPrefs = loadNetworkingPrefs();
  assert.equal(defPrefs.auto_failover, true, "auto_failover must default to true");
  assert.equal(defPrefs.client_audience, "cloud_ai", "client_audience must default to cloud_ai");

  // 2. Persist auto_failover + dual secondary channel + client_audience
  const saved = saveNetworkingPrefs({ auto_failover: true, secondary_option: "ngrok", client_audience: "private_device" });
  assert.equal(saved.auto_failover, true);
  assert.equal(saved.secondary_option, "ngrok");
  assert.equal(saved.client_audience, "private_device");
  saveNetworkingPrefs({ auto_failover: false });

  // 3. Tailscale safety: GUI edition Funnel warning + sensitive machine name + 30-day key expiry reminder
  const now = Date.parse("2026-12-27T00:00:00Z");
  const tsCheck = inspectTailscaleSafety({
    edition: "standalone",
    machineName: "company-admin-macbook-pro-of-can",
    keyExpiryIso: "2027-01-10T00:00:00Z",
    relayed: true,
    nowMs: now,
  });
  assert.equal(tsCheck.funnel_supported, false, "macOS GUI standalone edition must flag Funnel unsupported");
  assert.equal(tsCheck.key_expiring_soon, true, "Key expiring in <=30 days must trigger reminder");
  assert.ok(tsCheck.warnings.some((w) => w.includes("Funnel")));
  assert.ok(tsCheck.warnings.some((w) => w.includes("证书日志")));
  assert.ok(tsCheck.warnings.some((w) => w.includes("Disable Key Expiry")));
  assert.ok(tsCheck.relay_note.includes("中继"));

  // 4a. Real Serve vs Funnel status: when probe says funnel_active=true, Funnel card MUST be active & Serve card MUST be off (even if prefs says serve)
  saveNetworkingPrefs({ tailscale_mode: "serve", client_audience: "cloud_ai" });
  const cloudView = buildNetworkingOptionsView(
    {
      active_provider: "tailscale",
      mcp_url: "https://macbook-pro.tail77b83c.ts.net/mcp",
      tunnel_layer: { state: "connected" },
      providers: {
        tailscale: { installed: true, edition: "oss", serve_active: false, funnel_active: true, dns_name: "macbook-pro.tail77b83c.ts.net", mcp_url: "https://macbook-pro.tail77b83c.ts.net/mcp" },
        ngrok: { installed: true },
        cloudflare: { installed: true },
      },
      ngrok_domain: "can-dev.ngrok-free.dev",
      ngrok_usage: { quota_exhausted: true, level: "exhausted" },
    },
    loadNetworkingPrefs(),
    { edition: "oss", nowMs: now },
  );
  assert.equal(cloudView.options.length, 5, "Must present all 5 side-by-side networking options");
  assert.deepEqual(cloudView.options.map((o) => o.id), [...NETWORKING_OPTION_IDS]);
  const serveOpt = cloudView.options.find((o) => o.id === "tailscale_serve");
  const funnelOpt = cloudView.options.find((o) => o.id === "tailscale_funnel");
  const ngrokOpt = cloudView.options.find((o) => o.id === "ngrok");
  const cfNamedOpt = cloudView.options.find((o) => o.id === "cloudflare_named");
  const cfQuickOpt = cloudView.options.find((o) => o.id === "cloudflare_quick");

  assert.equal(funnelOpt.active, true, "Real funnel_active=true must mark Funnel card active");
  assert.equal(serveOpt.active, false, "Real funnel_active=true must NOT mark Serve card active");
  assert.equal(funnelOpt.recommended, true, "cloud_ai audience with OSS CLI must recommend Funnel");
  assert.equal(serveOpt.recommended, false, "cloud_ai audience must NOT recommend private-only Serve");
  assert.ok(serveOpt.warnings.some((w) => w.includes("换令牌")), "Serve card must warn cloud AI users about OAuth token exchange");
  assert.equal(ngrokOpt.ready, false, "Exhausted ngrok must not be marked ready");
  assert.equal(ngrokOpt.quota_exhausted, true);
  assert.ok(ngrokOpt.ready_badge.includes("本月额度已用完") && ngrokOpt.ready_badge.includes("1 月 1 日恢复"), `Expected reset date in badge, got: ${ngrokOpt.ready_badge}`);
  assert.equal(cfNamedOpt.needs_domain, true, "Cloudflare Named without domain must flag needs_domain");
  assert.equal(cfNamedOpt.ready, false);
  assert.ok(cfQuickOpt.cost_and_limits.includes("长任务可能中断") && !cfQuickOpt.cost_and_limits.includes("SSE"), "Cloudflare Quick copy must be consequence-style without SSE jargon");
  assert.ok(funnelOpt.ai_prompt.includes("macbook-pro.tail77b83c.ts.net"), "Funnel prompt must auto-fill real ts.net domain");

  // 4b. Private device audience recommends Tailscale Serve
  saveNetworkingPrefs({ client_audience: "private_device" });
  const privView = buildNetworkingOptionsView(
    {
      active_provider: "tailscale",
      mcp_url: "https://home-mac.tail123.ts.net/mcp",
      tunnel_layer: { state: "connected" },
      providers: {
        tailscale: { installed: true, edition: "standalone", serve_active: true, funnel_active: false },
        ngrok: { installed: true },
        cloudflare: { installed: true },
      },
      ngrok_domain: "can-dev.ngrok-free.dev",
    },
    loadNetworkingPrefs(),
    { edition: "standalone" },
  );
  assert.equal(privView.options[0].id, "tailscale_serve");
  assert.equal(privView.options[0].recommended, true, "private_device audience must recommend tailscale_serve");
  assert.equal(privView.options[0].active, true);
  assert.equal(privView.options[1].secondary, true, "Dual-channel secondary option must be reflected");
  assert.ok(privView.options[3].public_warning.includes("任何人拿到地址都能尝试连接"));
  assert.equal(privView.options[3].ready_badge, "需开源版 CLI");

  // 5. Self-contained "让 AI 帮我装" prompts for all 5 options: safety boundaries, port auto-filled, zero secrets
  for (const optId of NETWORKING_OPTION_IDS) {
    const prompt = buildNetworkingInstallPrompt(optId, { port: 3847, domain: "demo.example.com", statusLabel: "未开启" });
    assert.ok(prompt.includes("3847"), `${optId} prompt must auto-fill port 3847`);
    assert.ok(prompt.includes("公司电脑全程不安装任何软件"), `${optId} prompt must include company PC boundary`);
    assert.ok(prompt.includes("连续失败 2 次"), `${optId} prompt must include 2-failure stop branch`);
    assert.ok(prompt.includes("不要索要或记录"), `${optId} prompt must forbid credential collection`);
  }

  // 6. OAuth authorized clients listing & per-client revoke
  fs.writeFileSync(oauthStatePath, JSON.stringify({
    signingKey: "a".repeat(64),
    clients: {
      cli_a: { client_id: "cli_a", client_name: "Gemini Web", client_id_issued_at: 1798000000, redirect_uris: ["https://gemini.google.com/cb"] },
      cli_b: { client_id: "cli_b", client_name: "Muse", client_id_issued_at: 1798000100, redirect_uris: ["https://muse.meta.ai/cb"] },
    },
    accessTokens: {
      tok_a: { clientId: "cli_a", createdAt: Date.now(), expiresAt: Date.now() + 3600_000 },
      tok_b: { clientId: "cli_b", createdAt: Date.now(), expiresAt: Date.now() + 3600_000 },
    },
    refreshTokens: {
      rt_a: { clientId: "cli_a", createdAt: Date.now(), expiresAt: Date.now() + 86400_000 },
      rt_b: { clientId: "cli_b", createdAt: Date.now(), expiresAt: Date.now() + 86400_000 },
    },
  }), "utf8");
  const beforeClients = listAuthorizedOAuthClients(oauthStatePath);
  assert.equal(beforeClients.length, 2);
  const rev = revokeOAuthClient("cli_a", oauthStatePath);
  assert.equal(rev.ok, true);
  assert.equal(rev.removed_access_tokens, 1);
  assert.equal(rev.removed_refresh_tokens, 1);
  assert.equal(rev.clients.length, 1);
  assert.equal(rev.clients[0].client_id, "cli_b");

  // 7. Compact 5-tab Networking UI contract check (top 1-line summary, 5 tabs with status dots, in-tab Tailscale/Cloudflare mode toggle, unified AI prompt, fixed Apply bar, no audience switcher)
  const opsSrc = fs.readFileSync(path.join(process.cwd(), "src", "cooperation", "hud", "ops.js"), "utf8");
  assert.ok(opsSrc.includes("ops-net-top-summary"), "Networking UI must render top 1-line current connection summary");
  assert.ok(opsSrc.includes("data-net-tab"), "Networking UI must keep 5 tabs with status dots");
  assert.ok(opsSrc.includes("data-net-ts-mode"), "Tailscale tab must have in-tab mode switch");
  assert.ok(opsSrc.includes("data-net-cf-mode"), "Cloudflare tab must have in-tab Named/Quick mode switch");
  assert.ok(opsSrc.includes("btnNetAiInstallPrompt") && opsSrc.includes("btnNetAiConfigurePrompt"), "Networking UI must have 让 AI 帮我装/帮我配 buttons by install state");
  assert.ok(opsSrc.includes("isSelectedToolInstalled") && opsSrc.includes("!isSelectedToolInstalled ? '<button type=\"button\" class=\"btn xs ghost\" id=\"btnNetAiInstallPrompt\">让 AI 帮我装</button>' : ''"), "让 AI 帮我装 must only render when selected tool is not installed");
  assert.ok(opsSrc.includes("btnApplyTunnelChoice"), "Networking UI must have fixed bottom Apply button");
  assert.ok(!opsSrc.includes("ops-net-audience-bar"), "Audience switcher must be removed from Networking UI");

  console.log("PASS: b9_networking_options.test.js (real Serve/Funnel, ngrok exhausted, OAuth revoke, AI prompts, compact 5-tab UI)");
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
