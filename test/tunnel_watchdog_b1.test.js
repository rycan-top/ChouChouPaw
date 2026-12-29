import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_PUBLIC_PROBE_INTERVAL_MS,
  NGROK_QUOTA_EXHAUSTED_MSG,
  buildHealthLayers,
  buildNgrokUsageSummary,
  classifyNgrokError,
  evaluateTailscaleConfigState,
  inspectTailscaleServeConfig,
  mergeNgrokUsageSamples,
  resolveAutoRestoreProvider,
  resolveDesiredTailscaleMode,
  resolveFailoverTarget,
  restoreSavedTunnelIfNeeded,
  runTunnelWatchdogTick,
  stopTailscaleOnly,
} from "../src/tunnel.js";

// 1. 24-hour simulation: 2,880 ticks at 30s intervals must only hit public URL 2 times (every 12h), NOT 2,880!
{
  const wdState = {
    consecutiveFailures: 0,
    lastHealAtMs: 0,
    backoffMs: 15_000,
    healing: false,
    lastPublicProbeAtMs: 0,
    pendingPublicVerify: false,
    publicProbeCount: 0,
  };
  let publicCalls = 0;
  let localCalls = 0;
  let procCalls = 0;
  const startMs = Date.UTC(2026, 11, 26, 0, 0, 0);
  const ticks = 24 * 60 * 2; // 2880 ticks (every 30s for 24h)
  for (let i = 0; i < ticks; i += 1) {
    const res = await runTunnelWatchdogTick({
      alreadyServingMcpPort: false,
      publicProbeIntervalMs: DEFAULT_PUBLIC_PROBE_INTERVAL_MS,
      state: wdState,
      nowMs: startMs + i * 30_000,
      loadStateFn: () => ({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
      probeLocalFn: async () => { localCalls += 1; return { healthy: true }; },
      probeTunnelProcessFn: async () => { procCalls += 1; return { running: true, api_online: true }; },
      probePublicHealthFn: async () => { publicCalls += 1; return { ok: true, status: 200 }; },
      healTunnelFn: async () => ({ ok: true }),
    });
    if (i > 0 && res.publicProbeSkipped) {
      assert.equal(res.action, "healthy_local");
    }
  }
  assert.equal(localCalls, ticks, "local health should be checked on every 30s tick");
  assert.equal(procCalls, ticks, "local tunnel process should be checked on every 30s tick");
  assert.equal(publicCalls, 2, `expected exactly 2 public probes in 24h (12h interval), got ${publicCalls}`);
}

// 2. Kill tunnel process -> immediate self-heal without burning public requests, then verifies once
{
  const wdState = {
    consecutiveFailures: 0,
    lastHealAtMs: 0,
    backoffMs: 15_000,
    healing: false,
    lastPublicProbeAtMs: 1000,
    pendingPublicVerify: false,
    publicProbeCount: 1,
  };
  let procAlive = false;
  let healCalls = 0;
  let publicCalls = 0;
  const r1 = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: wdState,
    nowMs: 31_000, // Only 30s after last public probe (well under 1 hour!)
    loadStateFn: () => ({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: procAlive }),
    probePublicHealthFn: async () => { publicCalls += 1; return { ok: true, status: 200 }; },
    healTunnelFn: async () => { healCalls += 1; procAlive = true; return { ok: true }; },
  });
  assert.equal(r1.action, "healed", "dead ngrok process should trigger immediate self-heal");
  assert.equal(healCalls, 1);
  assert.equal(publicCalls, 0, "process restart should not waste a public probe beforehand");
  assert.equal(wdState.pendingPublicVerify, true);

  const r2 = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: wdState,
    nowMs: 61_000,
    loadStateFn: () => ({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: procAlive }),
    probePublicHealthFn: async () => { publicCalls += 1; return { ok: true, status: 200 }; },
    healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
  });
  assert.equal(r2.action, "healthy");
  assert.equal(publicCalls, 1, "should verify public URL once after heal");
  assert.equal(wdState.pendingPublicVerify, false);
}

// 3. ERR_NGROK_727 / ERR_NGROK_725 attribution & no restart loop
{
  const c727 = classifyNgrokError(403, "ERR_NGROK_727 bandwidth limit exceeded");
  assert.equal(c727?.code, "ngrok_quota_exhausted");
  assert.equal(c727?.ngrok_code, "ERR_NGROK_727");
  assert.equal(c727?.message, NGROK_QUOTA_EXHAUSTED_MSG);

  const c725 = classifyNgrokError(403, "ERR_NGROK_725 requests limit exceeded");
  assert.equal(c725?.code, "ngrok_quota_exhausted");
  assert.equal(c725?.ngrok_code, "ERR_NGROK_725");

  let healCalls = 0;
  let lastUpdate = null;
  const wdState = {
    consecutiveFailures: 0,
    lastHealAtMs: 0,
    backoffMs: 15_000,
    healing: false,
    lastPublicProbeAtMs: 0,
    pendingPublicVerify: false,
    publicProbeCount: 0,
  };
  const r = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: wdState,
    nowMs: 1000,
    loadStateFn: () => ({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: true }),
    probePublicHealthFn: async () => ({
      ok: false,
      status: 403,
      error: NGROK_QUOTA_EXHAUSTED_MSG,
      error_code: "ngrok_quota_exhausted",
      ngrok_error_code: "ERR_NGROK_727",
    }),
    healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
    onUpdate: (snap) => { lastUpdate = snap; },
  });
  assert.equal(r.action, "quota_exhausted");
  assert.equal(r.message, NGROK_QUOTA_EXHAUSTED_MSG);
  assert.equal(healCalls, 0, "must NOT loop-restart ngrok when monthly quota is exhausted");
  assert.equal(lastUpdate?.health_layers?.public_endpoint?.state, "quota_exhausted");
}

// 4. Local MCP down triggers ensureLocalFn + immediate public verify flag
{
  let ensureCalls = 0;
  let publicCalls = 0;
  const wdState = {
    consecutiveFailures: 0,
    lastHealAtMs: 0,
    backoffMs: 15_000,
    healing: false,
    lastPublicProbeAtMs: 1000,
    pendingPublicVerify: false,
    publicProbeCount: 1,
  };
  const r = await runTunnelWatchdogTick({
    alreadyServingMcpPort: false,
    state: wdState,
    nowMs: 31_000,
    loadStateFn: () => ({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
    probeLocalFn: async () => ({ healthy: false, error: "服务未监听" }),
    ensureLocalFn: async () => { ensureCalls += 1; return { started: true }; },
    probeTunnelProcessFn: async () => ({ running: true }),
    probePublicHealthFn: async () => { publicCalls += 1; return { ok: false, status: 502 }; },
    healTunnelFn: async () => ({ ok: true }),
  });
  assert.equal(ensureCalls, 1, "dead local :3847 should trigger ensureLocalFn");
  assert.equal(publicCalls, 1, "local anomaly should trigger public verification");
  assert.equal(r.action, "degraded_wait");
}

// 5. ngrok local usage estimator: dedup by id, estimated flag, 70%/90%/100% thresholds, zero secret leakage
{
  const nowMs = Date.UTC(2026, 11, 26, 10, 0, 0);
  const base = { month: "2026-12", requests: 13_999, outbound_bytes: 0, seen_ids: [] };
  const merged = mergeNgrokUsageSamples(
    base,
    [
      { id: "req_1", request: { headers: { Authorization: "Bearer SECRET" } }, response: { raw_length: 1024 } },
      { id: "req_1", response: { raw_length: 1024 } }, // duplicate id ignored
    ],
    nowMs,
  );
  assert.equal(merged.addedRequests, 1);
  assert.equal(merged.addedBytes, 1024);
  assert.equal(merged.summary.estimated, true);
  assert.equal(merged.summary.level, "warn", "14,000 / 20,000 = 70% should be warn");
  assert.equal(JSON.stringify(merged.store).includes("SECRET"), false, "must never persist headers or secrets");

  const crit = buildNgrokUsageSummary({ month: "2026-12", requests: 18_000, outbound_bytes: 0 }, nowMs);
  assert.equal(crit.level, "critical");

  const done = buildNgrokUsageSummary({ month: "2026-12", requests: 20_000, outbound_bytes: 0 }, nowMs);
  assert.equal(done.level, "exhausted");
  assert.equal(done.quota_exhausted, true);
}

// 6. Three-layer health attribution
{
  const layers = buildHealthLayers(
    { healthy: true, port: 3847, latency_ms: 2 },
    { running: false },
    { provider: "ngrok", label: "ngrok", state: "disconnected", probe_error: "ERR" },
  );
  assert.equal(layers.local_mcp.state, "ok");
  assert.equal(layers.tunnel_process.state, "down");
  assert.equal(layers.public_endpoint.state, "down");

  const quotaLayers = buildHealthLayers(
    { healthy: true, port: 3847, latency_ms: 2 },
    { running: true, api_online: true },
    { provider: "ngrok", label: "ngrok", state: "disconnected", error_code: "ngrok_quota_exhausted" },
  );
  assert.equal(quotaLayers.local_mcp.state, "ok");
  assert.equal(quotaLayers.tunnel_process.state, "ok");
  assert.equal(quotaLayers.public_endpoint.state, "quota_exhausted");
  assert.equal(quotaLayers.public_endpoint.detail, NGROK_QUOTA_EXHAUSTED_MSG);
}

// 7. Watchdog monitors cloudflare & tailscale locally without skipping or silently rotating Quick Tunnel URL
{
  let cfUpdate = null;
  const cfWd = { consecutiveFailures: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
  const cfDown = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: cfWd,
    nowMs: 31_000,
    loadStateFn: () => ({ active_provider: "cloudflare", public_url: "https://demo.trycloudflare.com", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: false }),
    probePublicHealthFn: async () => { throw new Error("must not hit public URL when cloudflared process is dead"); },
    onUpdate: (snap) => { cfUpdate = snap; },
  });
  assert.equal(cfDown.action, "process_down");
  assert.equal(cfUpdate?.health_layers?.tunnel_process?.state, "down");
  assert.equal(cfUpdate?.health_layers?.local_mcp?.state, "ok");

  let tsPublicCalls = 0;
  const tsWd = { consecutiveFailures: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
  const tsLocalOk = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: tsWd,
    nowMs: 31_000,
    loadStateFn: () => ({ active_provider: "tailscale", public_url: "https://mac.tail.ts.net", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: true, public_url: "https://mac.tail.ts.net" }),
    probePublicHealthFn: async () => { tsPublicCalls += 1; return { ok: true, status: 200 }; },
  });
  assert.equal(tsLocalOk.action, "healthy_local");
  assert.equal(tsPublicCalls, 0, "tailscale should also skip public probes between 12h ticks");
}

// 8. exhaustedSnap preserves local_mcp ok state
{
  let snap = null;
  const r = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: { consecutiveFailures: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 0, pendingPublicVerify: false, publicProbeCount: 0 },
    nowMs: 1000,
    loadStateFn: () => ({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: true }),
    probePublicHealthFn: async () => ({ ok: false, status: 403, error: "ERR_NGROK_727", error_code: "ngrok_quota_exhausted", ngrok_error_code: "ERR_NGROK_727" }),
    onUpdate: (s) => { snap = s; },
  });
  assert.equal(r.action, "quota_exhausted");
  assert.equal(snap?.health_layers?.local_mcp?.state, "ok");
  assert.equal(snap?.connectivity?.status, "quota_exhausted");
}

// 9. restoreSavedTunnelIfNeeded never hijacks cloudflare back to ngrok and never restarts exhausted ngrok
{
  const tmpRun = await fsp.mkdtemp(path.join(os.tmpdir(), "gc-b1-restore-"));
  const prevRunDir = process.env.MAC_MCP_RUN_DIR;
  try {
    process.env.MAC_MCP_RUN_DIR = tmpRun;
    await fsp.writeFile(
      path.join(tmpRun, "tunnel-state.json"),
      JSON.stringify({ active_provider: "cloudflare", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false }),
      "utf8",
    );
    const rCf = await restoreSavedTunnelIfNeeded({ alreadyServingMcpPort: true });
    assert.equal(rCf.restored, false);
    assert.equal(rCf.provider, "cloudflare", "must NOT override active cloudflare back to ngrok on reload");

    await fsp.writeFile(
      path.join(tmpRun, "tunnel-state.json"),
      JSON.stringify({ active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", error_code: "ngrok_quota_exhausted", user_disabled: false }),
      "utf8",
    );
    const rEx = await restoreSavedTunnelIfNeeded({ alreadyServingMcpPort: true });
    assert.equal(rEx.restored, false);
    assert.equal(rEx.reason, "ngrok_quota_exhausted", "must NOT auto-restart quota-exhausted ngrok");
  } finally {
    if (prevRunDir === undefined) delete process.env.MAC_MCP_RUN_DIR;
    else process.env.MAC_MCP_RUN_DIR = prevRunDir;
    try { fs.rmSync(tmpRun, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
}

// 10. probePublicTunnelHealth uses short failure cache TTL (<=3s) so transient startup errors don't lock UI for 60s
{
  const tunnelSrc = fs.readFileSync(path.join(process.cwd(), "src", "tunnel.js"), "utf8");
  assert.ok(
    tunnelSrc.includes("cached?.result && !cached.result.ok && cached.result.error_code !== \"ngrok_quota_exhausted\"") &&
      tunnelSrc.includes("Math.min(effectiveTtlMs, 3000)"),
    "probePublicTunnelHealth must cap non-quota failure cache TTL to 3000ms",
  );
  assert.ok(
    tunnelSrc.includes('if (provider === "tailscale")'),
    "restoreSavedTunnelIfNeeded must include a tailscale fast-restore branch",
  );
}

// 11. Smart default provider priority (never blindly default to ngrok) + failover target planner + ops.js regression guards
{
  // When active_provider is unset, prefer Tailscale over ngrok even when ngrok_domain exists
  assert.equal(
    resolveAutoRestoreProvider({
      saved: {},
      tailscaleProbe: { installed: true, running: true, dns_name: "mac.tail.ts.net" },
      ngrokDomain: "demo.ngrok-free.dev",
      ngrokInstalled: true,
      ngrokExhausted: false,
    }),
    "tailscale",
    "unset active_provider must prefer running/configured Tailscale over ngrok",
  );
  // When active_provider is unset and Tailscale is absent, prefer Custom over ngrok
  assert.equal(
    resolveAutoRestoreProvider({
      saved: {},
      tailscaleProbe: { installed: false, running: false },
      customPublicUrl: "https://mcp.example.com",
      ngrokDomain: "demo.ngrok-free.dev",
      ngrokInstalled: true,
      ngrokExhausted: false,
    }),
    "custom",
    "unset active_provider must prefer configured Custom/Cloudflare Named over ngrok",
  );
  // When active_provider is unset and ngrok quota is exhausted, do NOT pick ngrok
  assert.equal(
    resolveAutoRestoreProvider({
      saved: {},
      tailscaleProbe: { installed: false, running: false },
      ngrokDomain: "demo.ngrok-free.dev",
      ngrokInstalled: true,
      ngrokExhausted: true,
    }),
    "off",
    "unset active_provider must skip quota-exhausted ngrok",
  );
  // Explicit user selection is always preserved
  assert.equal(
    resolveAutoRestoreProvider({
      saved: { active_provider: "tailscale" },
      ngrokDomain: "demo.ngrok-free.dev",
      ngrokInstalled: true,
    }),
    "tailscale",
  );
  assert.equal(
    resolveAutoRestoreProvider({
      saved: { active_provider: "off", user_disabled: true },
      tailscaleProbe: { installed: true, running: true, dns_name: "mac.tail.ts.net" },
    }),
    "off",
  );

  // Failover planner respects auto_failover flag & secondary_option
  assert.equal(
    resolveFailoverTarget({
      failedProvider: "ngrok",
      prefs: { auto_failover: false, secondary_option: "tailscale_funnel" },
    }),
    null,
    "auto_failover=false must disable failover",
  );
  assert.deepEqual(
    resolveFailoverTarget({
      failedProvider: "ngrok",
      prefs: { auto_failover: true, secondary_option: "tailscale_funnel" },
    }),
    { optionId: "tailscale_funnel", provider: "tailscale", tailscaleMode: "funnel" },
    "auto_failover=true with secondary_option=tailscale_funnel must route failed ngrok to tailscale funnel",
  );
  assert.equal(
    resolveFailoverTarget({
      failedProvider: "tailscale",
      prefs: { auto_failover: true, secondary_option: "ngrok" },
      saved: { ngrok_domain: "demo.ngrok-free.dev" },
      ngrokExhausted: true,
    }),
    null,
    "failover must skip exhausted ngrok as secondary",
  );

  // Tailscale watchdog self-heals on consecutive public failures
  let tsHealCalls = 0;
  const tsWd = { consecutiveFailures: 1, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 0, pendingPublicVerify: true, publicProbeCount: 1 };
  const tsHealed = await runTunnelWatchdogTick({
    alreadyServingMcpPort: true,
    state: tsWd,
    nowMs: 60_000,
    loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", public_url: "https://mac.tail.ts.net", user_disabled: false }),
    probeTunnelProcessFn: async () => ({ running: true, public_url: "https://mac.tail.ts.net" }),
    probePublicHealthFn: async () => ({ ok: false, status: 502 }),
    healTunnelFn: async () => { tsHealCalls += 1; return { ok: true }; },
  });
  assert.equal(tsHealed.action, "healed", "tailscale must self-heal after consecutive public health failures");
  assert.equal(tsHealCalls, 1);

  // ops.js must not crash with pillClass TDZ on ngrok_quota_exhausted and must not hijack tailscale back to ngrok
  const opsSrc = fs.readFileSync(path.join(process.cwd(), "src", "cooperation", "hud", "ops.js"), "utf8");
  assert.equal(
    opsSrc.includes('else if ((activeProv === "ngrok" || ngrokDom)'),
    false,
    "ops.js reconnect must not hijack non-ngrok active_provider back to ngrok",
  );
  assert.equal(
    opsSrc.includes('(!tunnelState.active_provider || tunnelState.active_provider === "ngrok")'),
    false,
    "ops.js auto-apply must not force-start ngrok when active_provider is unset",
  );
  const pillDeclIdx = opsSrc.indexOf('let pillClass = "is-local-only";');
  const firstPillAssignIdx = opsSrc.indexOf('pillClass = "is-local-only";');
  assert.ok(pillDeclIdx > 0 && (firstPillAssignIdx === -1 || firstPillAssignIdx > pillDeclIdx), "ops.js must not assign pillClass before declaration (TDZ bug)");
  assert.ok(opsSrc.includes("ops-net-self-heal-note"), "ops.js must render self-heal recovery/failure notice in Networking UI");
}

// 12. Tailscale Funnel config parser, ownership boundary, stopTailscaleOnly guard & watchdog self-heal
{
  const hostKey = "macbook-pro.tail77b83c.ts.net:443";
  const healthyJson = {
    TCP: { "443": { HTTPS: true } },
    Web: { [hostKey]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3847" } } } },
    AllowFunnel: { [hostKey]: true },
  };
  const serveOnlyJson = {
    TCP: { "443": { HTTPS: true } },
    Web: { [hostKey]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3847" } } } },
  };
  const foreignPortJson = {
    TCP: { "443": { HTTPS: true } },
    Web: { [hostKey]: { Handlers: { "/": { Proxy: "http://127.0.0.1:8080" } } } },
    AllowFunnel: { [hostKey]: true },
  };
  const multiPathJson = {
    TCP: { "443": { HTTPS: true } },
    Web: {
      [hostKey]: {
        Handlers: {
          "/": { Proxy: "http://127.0.0.1:3847" },
          "/api": { Proxy: "http://127.0.0.1:9000" },
        },
      },
    },
    AllowFunnel: { [hostKey]: true },
  };
  const missingRootOtherPathJson = {
    TCP: { "443": { HTTPS: true } },
    Web: { [hostKey]: { Handlers: { "/api": { Proxy: "http://127.0.0.1:9000" } } } },
    AllowFunnel: { [hostKey]: true },
  };
  const otherPortOnlyJson = {
    TCP: { "8443": { HTTPS: true } },
    Web: { "macbook-pro.tail77b83c.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:9000" } } } },
  };

  // 12a. Config parser accuracy (JSON + text fallback)
  const cfgOk = inspectTailscaleServeConfig({ funnelJson: healthyJson, serveJson: healthyJson, expectedPort: 3847 });
  assert.equal(cfgOk.hasConfig, true);
  assert.equal(cfgOk.mode, "funnel");
  assert.equal(cfgOk.rootProxyPort, 3847);
  assert.equal(cfgOk.rootMatchesPort, true);
  assert.equal(cfgOk.hasOtherPathsOn443, false);

  const cfgEmpty = inspectTailscaleServeConfig({ funnelJson: {}, serveJson: {}, expectedPort: 3847 });
  assert.equal(cfgEmpty.hasConfig, false);
  assert.equal(cfgEmpty.mode, "off");

  const cfgOtherPort = inspectTailscaleServeConfig({ funnelJson: otherPortOnlyJson, serveJson: otherPortOnlyJson, expectedPort: 3847 });
  assert.equal(cfgOtherPort.hasConfig, false, "non-443 port must not be mistaken for active :443 Funnel config");
  assert.equal(cfgOtherPort.hasOtherPorts, true);

  const cfgText = inspectTailscaleServeConfig({
    rawText: "https://macbook-pro.tail77b83c.ts.net (Funnel on)\n|-- / proxy http://127.0.0.1:3847\n",
    expectedPort: 3847,
  });
  assert.equal(cfgText.mode, "funnel");
  assert.equal(cfgText.rootMatchesPort, true);

  // 12b. Desired mode resolution helper
  assert.equal(resolveDesiredTailscaleMode({ tailscale_mode: "serve" }, { tailscale_mode: "funnel" }), "serve");
  assert.equal(resolveDesiredTailscaleMode({}, { tailscale_mode: "serve" }), "serve");
  assert.equal(resolveDesiredTailscaleMode({}, {}), "funnel");

  // 12c. stopTailscaleOnly port-ownership & multi-route protection
  {
    const cmds = [];
    const resForeign = await stopTailscaleOnly(3847, {
      binOverride: "/mock/tailscale",
      execFn: async (_bin, args) => {
        cmds.push(args.join(" "));
        if (args[1] === "status") return { stdout: JSON.stringify(foreignPortJson) };
        return { stdout: "" };
      },
    });
    assert.equal(resForeign.stopped, false);
    assert.equal(resForeign.reason, "foreign_port");
    assert.equal(cmds.some((c) => c.includes("off") || c.includes("reset")), false, "must never turn off foreign port");
  }
  {
    const cmds = [];
    const resErr = await stopTailscaleOnly(3847, {
      binOverride: "/mock/tailscale",
      execFn: async (_bin, args) => {
        cmds.push(args.join(" "));
        throw new Error("tailscaled unavailable");
      },
    });
    assert.equal(resErr.stopped, false);
    assert.equal(resErr.reason, "status_unavailable", "must fail closed when status JSON cannot be read");
    assert.equal(cmds.some((c) => c.includes("off") || c.includes("reset")), false);
  }
  {
    const cmds = [];
    const resMulti = await stopTailscaleOnly(3847, {
      binOverride: "/mock/tailscale",
      execFn: async (_bin, args) => {
        cmds.push(args.join(" "));
        if (args[1] === "status") return { stdout: JSON.stringify(multiPathJson) };
        return { stdout: "" };
      },
    });
    assert.equal(resMulti.stopped, true);
    assert.equal(resMulti.scope, "root_path_only");
    assert.ok(cmds.includes("serve --https=443 --set-path=/ off"), "must only remove / when other paths exist on :443");
    assert.equal(cmds.some((c) => c.includes("reset")), false, "must never run tailscale funnel reset");
  }
  {
    const cmds = [];
    const resSingle = await stopTailscaleOnly(3847, {
      binOverride: "/mock/tailscale",
      execFn: async (_bin, args) => {
        cmds.push(args.join(" "));
        if (args[1] === "status") return { stdout: JSON.stringify(healthyJson) };
        return { stdout: "" };
      },
    });
    assert.equal(resSingle.stopped, true);
    assert.equal(resSingle.scope, "https_443");
    assert.ok(cmds.includes("funnel --https=443 off"));
    assert.ok(cmds.includes("serve --https=443 off"));
    assert.equal(cmds.some((c) => c.includes("reset")), false, "must never run tailscale funnel reset");
  }

  // 12d. Watchdog: config healthy -> ZERO action, ZERO heal, ZERO broadcasts
  {
    let healCalls = 0;
    const updates = [];
    const wd = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
    const r = await runTunnelWatchdogTick({
      port: 3847,
      alreadyServingMcpPort: true,
      state: wd,
      nowMs: 31_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async () => {},
      probeTunnelProcessFn: async () => ({ installed: true, running: true, mode: "funnel", funnel_active: true, public_url: "https://macbook-pro.tail77b83c.ts.net", config: cfgOk }),
      probePublicHealthFn: async () => { throw new Error("must not probe public URL between 12h intervals"); },
      healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
      onUpdate: (snap) => updates.push(snap),
    });
    assert.equal(r.action, "healthy_local");
    assert.equal(healCalls, 0);
    assert.equal(updates.length, 0);
  }

  // 12e. Watchdog: Funnel config cleared -> auto-heals with plain-language recovery message
  {
    let healCalls = 0;
    let savedPatch = null;
    let pushedSnap = null;
    const wd = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
    const r = await runTunnelWatchdogTick({
      port: 3847,
      alreadyServingMcpPort: true,
      state: wd,
      nowMs: 31_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async (s) => { savedPatch = s; },
      probeTunnelProcessFn: async () => ({ installed: true, running: false, mode: "off", funnel_active: false, config: cfgEmpty }),
      healTunnelFn: async () => {
        healCalls += 1;
        return { ok: true, active_provider: "tailscale", public_url: "https://macbook-pro.tail77b83c.ts.net", mcp_url: "https://macbook-pro.tail77b83c.ts.net/mcp" };
      },
      onUpdate: (snap) => { pushedSnap = snap; },
    });
    assert.equal(r.action, "healed");
    assert.equal(r.reason, "missing_config");
    assert.equal(healCalls, 1);
    assert.ok(r.message.includes("Funnel 配置丢失，已自动恢复"));
    assert.equal(savedPatch?.self_heal?.status, "recovered");
    assert.equal(pushedSnap?.self_heal?.status, "recovered");
    assert.equal(wd.backoffMs, 15_000, "successful heal must reset backoff");
  }

  // 12f. Watchdog: mode drift (desired funnel, actual serve only) & missing root route -> auto-heals
  {
    const cfgServeOnly = inspectTailscaleServeConfig({ funnelJson: serveOnlyJson, serveJson: serveOnlyJson, expectedPort: 3847 });
    let healCalls = 0;
    const wd = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
    const r = await runTunnelWatchdogTick({
      port: 3847,
      alreadyServingMcpPort: true,
      state: wd,
      nowMs: 31_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async () => {},
      probeTunnelProcessFn: async () => ({ installed: true, running: true, mode: "serve", serve_active: true, funnel_active: false, public_url: "https://macbook-pro.tail77b83c.ts.net", config: cfgServeOnly }),
      healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
    });
    assert.equal(r.action, "healed", "mode drift from funnel to serve must auto-heal even though running=true");
    assert.equal(r.reason, "mode_mismatch");
    assert.equal(healCalls, 1);

    const cfgNoRoot = inspectTailscaleServeConfig({ funnelJson: missingRootOtherPathJson, serveJson: missingRootOtherPathJson, expectedPort: 3847 });
    const evalNoRoot = evaluateTailscaleConfigState({ config: cfgNoRoot, desiredMode: "funnel", expectedPort: 3847, savedManagedPort: 3847 });
    assert.equal(evalNoRoot.status, "missing_root_route");
    assert.equal(evalNoRoot.shouldHeal, true);
  }

  // 12g. Watchdog: user switched away or disabled -> NEVER restores Funnel
  {
    const cases = [
      { active_provider: "off", user_disabled: true },
      { active_provider: "off", user_disabled: false },
      { active_provider: "custom", custom_public_url: "https://mcp.example.com", user_disabled: false },
      { active_provider: "cloudflare", public_url: "https://demo.trycloudflare.com", user_disabled: false },
      { active_provider: "ngrok", ngrok_domain: "demo.ngrok-free.dev", user_disabled: false },
    ];
    for (const savedCase of cases) {
      let healCalls = 0;
      const wd = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
      const r = await runTunnelWatchdogTick({
        port: 3847,
        alreadyServingMcpPort: true,
        state: wd,
        nowMs: 31_000,
        loadStateFn: () => savedCase,
        saveStateFn: async () => {},
        probeTunnelProcessFn: async (prov) => {
          assert.notEqual(prov, "tailscale", `must not probe tailscale when active_provider=${savedCase.active_provider}`);
          return { running: true, public_url: savedCase.public_url || "" };
        },
        healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
      });
      assert.equal(healCalls, 0, `must never heal Tailscale when active_provider=${savedCase.active_provider} (got action=${r.action})`);
    }
  }

  // 12h. Watchdog: wrong port on `/` -> SKIP unknown foreign port (protect user route, zero spam), HEAL own stale managed port
  {
    const cfgForeign = inspectTailscaleServeConfig({ funnelJson: foreignPortJson, serveJson: foreignPortJson, expectedPort: 3847 });
    let healCalls = 0;
    const updates = [];
    const wd = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
    const r1 = await runTunnelWatchdogTick({
      port: 3847,
      alreadyServingMcpPort: true,
      state: wd,
      nowMs: 31_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async () => {},
      probeTunnelProcessFn: async () => ({ installed: true, running: true, mode: "funnel", funnel_active: true, public_url: "https://macbook-pro.tail77b83c.ts.net", config: cfgForeign }),
      healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
      onUpdate: (snap) => updates.push(snap),
    });
    assert.equal(r1.action, "tailscale_foreign_port_skipped");
    assert.equal(healCalls, 0, "must NOT overwrite unknown foreign port 8080");
    assert.equal(updates.length, 1, "should notify UI once on first foreign port detection");
    assert.equal(updates[0]?.self_heal?.status, "foreign_port");

    // Second tick with same foreign port -> zero duplicate broadcasts/logs
    const r2 = await runTunnelWatchdogTick({
      port: 3847,
      alreadyServingMcpPort: true,
      state: wd,
      nowMs: 61_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async () => {},
      probeTunnelProcessFn: async () => ({ installed: true, running: true, mode: "funnel", funnel_active: true, public_url: "https://macbook-pro.tail77b83c.ts.net", config: cfgForeign }),
      healTunnelFn: async () => { healCalls += 1; return { ok: true }; },
      onUpdate: (snap) => updates.push(snap),
    });
    assert.equal(r2.action, "tailscale_foreign_port_skipped");
    assert.equal(updates.length, 1, "must NOT spam repeated UI updates for unchanged foreign port");

    // Own stale managed port (3847 -> 3849) -> MUST auto-heal
    const cfgOldOwn = inspectTailscaleServeConfig({ funnelJson: healthyJson, serveJson: healthyJson, expectedPort: 3849 });
    let staleHealCalls = 0;
    const wdStale = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
    const rStale = await runTunnelWatchdogTick({
      port: 3849,
      alreadyServingMcpPort: true,
      state: wdStale,
      nowMs: 31_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async () => {},
      probeTunnelProcessFn: async () => ({ installed: true, running: true, mode: "funnel", funnel_active: true, public_url: "https://macbook-pro.tail77b83c.ts.net", config: cfgOldOwn }),
      healTunnelFn: async () => { staleHealCalls += 1; return { ok: true }; },
    });
    assert.equal(rStale.action, "healed");
    assert.equal(rStale.reason, "stale_managed_port");
    assert.equal(staleHealCalls, 1);
    assert.ok(rStale.message.includes(":3849"));
  }

  // 12i. Watchdog: consecutive heal failure exponential backoff, failure cap pause, UI visibility, & cooldown recovery
  {
    let healCalls = 0;
    let shouldFail = true;
    const updates = [];
    const wd = { consecutiveFailures: 0, healFailureCount: 0, lastHealAtMs: 0, backoffMs: 15_000, healing: false, lastPublicProbeAtMs: 1000, pendingPublicVerify: false, publicProbeCount: 1 };
    const runAt = (nowMs) => runTunnelWatchdogTick({
      port: 3847,
      alreadyServingMcpPort: true,
      state: wd,
      nowMs,
      maxHealAttempts: 3,
      healCapCooldownMs: 600_000,
      loadStateFn: () => ({ active_provider: "tailscale", tailscale_mode: "funnel", managed_port: 3847, public_url: "https://macbook-pro.tail77b83c.ts.net", user_disabled: false }),
      saveStateFn: async () => {},
      probeTunnelProcessFn: async () => ({ installed: true, running: false, mode: "off", config: cfgEmpty }),
      healTunnelFn: async () => {
        healCalls += 1;
        if (shouldFail) throw new Error("tailscaled busy");
        return { ok: true, active_provider: "tailscale", public_url: "https://macbook-pro.tail77b83c.ts.net" };
      },
      onUpdate: (snap) => updates.push(snap),
    });

    // Attempt 1 fails -> backoff becomes 30s
    const f1 = await runAt(100_000);
    assert.equal(f1.action, "heal_failed");
    assert.equal(f1.consecutiveHealFailures, 1);
    assert.equal(wd.backoffMs, 30_000);
    assert.ok(f1.message.includes("自动恢复失败：tailscaled busy"));
    assert.equal(updates[updates.length - 1]?.self_heal?.status, "failed");

    // 10s later (< 30s backoff) -> backoff_wait, no heal call
    const w1 = await runAt(110_000);
    assert.equal(w1.action, "backoff_wait");
    assert.equal(healCalls, 1);

    // 31s later -> Attempt 2 fails, backoff becomes 60s
    const f2 = await runAt(131_000);
    assert.equal(f2.action, "heal_failed");
    assert.equal(f2.consecutiveHealFailures, 2);
    assert.equal(wd.backoffMs, 60_000);

    // 61s later -> Attempt 3 fails, cap reached (3/3)
    const f3 = await runAt(192_000);
    assert.equal(f3.action, "heal_failed");
    assert.equal(f3.consecutiveHealFailures, 3);
    assert.equal(f3.capReached, true);
    assert.equal(updates[updates.length - 1]?.self_heal?.status, "paused");
    assert.ok(f3.message.includes("暂缓重试"));

    // 180s later (past backoff, still within 600s cap cooldown) -> heal_cap_reached, zero retries!
    const cap1 = await runAt(372_000);
    assert.equal(cap1.action, "heal_cap_reached");
    assert.equal(healCalls, 3, "must NOT keep hammering tailscaled after hitting failure cap");

    // After 600s cooldown elapses -> allows retry & resets counters upon recovery
    shouldFail = false;
    const rec = await runAt(800_000);
    assert.equal(rec.action, "healed");
    assert.equal(healCalls, 4);
    assert.equal(wd.healFailureCount, 0);
    assert.equal(wd.backoffMs, 15_000);
    assert.equal(updates[updates.length - 1]?.self_heal?.status, "recovered");
  }
}

console.log("PASS: tunnel_watchdog_b1.test.js (24h probe cap, kill-process heal, ERR_NGROK_727/725, estimator, 3-layer health, cf/ts, Funnel self-heal & ownership guards)");
