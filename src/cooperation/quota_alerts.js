// Quota low-balance alert engine (P2: 额度自动推送).
//
// Pure decision logic + injectable persistence/delivery so the whole
// "snapshot sequence -> notifications" behaviour is unit-testable without
// a database or a desktop. The HTTP layer (routes/sync.js) wires in the
// real settings store and platform.notify().
//
// Rules:
// - Two configurable tiers by default (20% / 10% remaining). Crossing a
//   tier fires once per quota window; jumping straight past both tiers
//   fires a single (most severe) notification and marks both tiers fired.
// - A per-window cooldown suppresses re-alerts, except escalation to a
//   strictly lower tier, which is always allowed through.
// - Recovery re-arms a tier only after the remaining ratio rises above
//   threshold + hysteresis, so flapping around a threshold cannot spam.
// - Disabled config never fires and never mutates fired state, so
//   re-enabling while still low alerts on the next snapshot.

export const QUOTA_ALERT_STATE_KEY = "quota_alert_state_v1";
export const DEFAULT_QUOTA_ALERT_THRESHOLD_PCT = 20;
export const DEFAULT_QUOTA_ALERT_THRESHOLDS_PCT = [20];
export const DEFAULT_QUOTA_ALERT_BALANCE = 10;
export const DEFAULT_QUOTA_ALERT_COOLDOWN_MS = 30 * 60 * 1000;
export const DEFAULT_QUOTA_ALERT_HYSTERESIS_PCT = 5;
export const DEFAULT_PACKAGE_EXPIRY_WARN_DAYS = 7;

function clampPct(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(80, Math.round(n * 10) / 10));
}

function clampBalance(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.1, Math.min(100_000, Math.round(n * 100) / 100));
}

export function normalizeBalanceThresholds(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    if (!key) continue;
    const val = clampBalance(v, NaN);
    if (Number.isFinite(val)) out[key] = val;
  }
  return out;
}

export function normalizeQuotaAlertThresholds(raw, fallback = DEFAULT_QUOTA_ALERT_THRESHOLDS_PCT) {
  const list = Array.isArray(raw) ? raw : [];
  const cleaned = [...new Set(list.map((v) => clampPct(v, NaN)).filter((v) => Number.isFinite(v)))]
    .sort((a, b) => b - a);
  return cleaned.length ? cleaned : [...fallback];
}

export function normalizePoolThresholds(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    if (!key) continue;
    const pct = clampPct(v, NaN);
    if (Number.isFinite(pct)) out[key] = pct;
  }
  return out;
}

/**
 * Normalize alert config from any stored/legacy shape.
 * Supports a single global threshold (default 20%) and optional per-pool overrides
 * via `pool_thresholds_pct`. Explicit multi-tier `thresholds_pct` arrays are still
 * honoured for backward compatibility.
 */
export const VALID_POOL_WINDOW_MODES = new Set(["5h", "daily", "weekly", "monthly", "both", "all"]);

export function normalizePoolWindowModes(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    const mode = String(v || "").trim().toLowerCase();
    if (key && VALID_POOL_WINDOW_MODES.has(mode)) {
      out[key] = mode;
    }
  }
  return out;
}

export function makePoolModeThresholdKey(poolKey, mode) {
  const k = String(poolKey || "").trim();
  const m = String(mode || "").trim().toLowerCase();
  if (!k) return "";
  if (VALID_POOL_WINDOW_MODES.has(m)) return `${k}:${m}`;
  return k;
}

export function resolvePoolThresholdPct(poolThresholds, keys, effMode = "both", readingWindow = "") {
  if (!poolThresholds || typeof poolThresholds !== "object") return undefined;
  const keyList = Array.isArray(keys) ? keys.filter(Boolean) : (keys ? [keys] : []);
  if (!keyList.length) return undefined;
  const mode = VALID_POOL_WINDOW_MODES.has(effMode) ? effMode : "both";
  const win = (readingWindow === "5h" || readingWindow === "daily" || readingWindow === "weekly" || readingWindow === "monthly")
    ? readingWindow
    : "";
  // 1. Exact tier override for the active monitoring mode (5h / daily / weekly / monthly / both / all)
  for (const k of keyList) {
    const mk = `${k}:${mode}`;
    if (Object.prototype.hasOwnProperty.call(poolThresholds, mk) && Number.isFinite(Number(poolThresholds[mk]))) {
      return Number(poolThresholds[mk]);
    }
  }
  // 2. When active mode is "both"/"all" and no explicit aggregate override exists, honor per-window overrides
  if ((mode === "both" || mode === "all") && win) {
    for (const k of keyList) {
      const wk = `${k}:${win}`;
      if (Object.prototype.hasOwnProperty.call(poolThresholds, wk) && Number.isFinite(Number(poolThresholds[wk]))) {
        return Number(poolThresholds[wk]);
      }
    }
  }
  // 3. Legacy single-value per-pool override
  for (const k of keyList) {
    if (Object.prototype.hasOwnProperty.call(poolThresholds, k) && Number.isFinite(Number(poolThresholds[k]))) {
      return Number(poolThresholds[k]);
    }
  }
  return undefined;
}

export function normalizeQuotaAlertConfig(raw = {}) {
  const cfg = raw && typeof raw === "object" ? raw : {};
  let thresholds;
  if (Array.isArray(cfg.thresholds_pct) && cfg.thresholds_pct.length) {
    thresholds = normalizeQuotaAlertThresholds(cfg.thresholds_pct);
  } else if (cfg.threshold_pct !== undefined && Number.isFinite(Number(cfg.threshold_pct))) {
    thresholds = [clampPct(cfg.threshold_pct, DEFAULT_QUOTA_ALERT_THRESHOLD_PCT)];
  } else {
    thresholds = [...DEFAULT_QUOTA_ALERT_THRESHOLDS_PCT];
  }
  const poolThresholds = normalizePoolThresholds(cfg.pool_thresholds_pct);
  const balanceThresholds = normalizeBalanceThresholds(cfg.balance_thresholds);
  const poolWindowModes = normalizePoolWindowModes(cfg.pool_window_modes);
  const cooldownRaw = Number(cfg.cooldown_ms ?? (cfg.cooldown_minutes !== undefined ? Number(cfg.cooldown_minutes) * 60_000 : NaN));
  const windowModeRaw = String(cfg.window_mode || "both").trim().toLowerCase();
  return {
    // Default ON: only an explicit false disables low-quota push.
    enabled: true, // per-model/account switches only; no master switch
    thresholds_pct: thresholds,
    threshold_pct: thresholds[0],
    pool_thresholds_pct: poolThresholds,
    balance_thresholds: balanceThresholds,
    pool_window_modes: poolWindowModes,
    cooldown_ms: Number.isFinite(cooldownRaw) && cooldownRaw >= 0
      ? Math.min(24 * 3600_000, Math.round(cooldownRaw))
      : DEFAULT_QUOTA_ALERT_COOLDOWN_MS,
    hysteresis_pct: Number.isFinite(Number(cfg.hysteresis_pct))
      ? Math.max(0, Math.min(30, Number(cfg.hysteresis_pct)))
      : DEFAULT_QUOTA_ALERT_HYSTERESIS_PCT,
    // Empty selection = monitor every pool (default-on behaviour).
    // A non-empty selection restricts alerts to those pools (legacy allowlist).
    selected_pools: [...new Set((Array.isArray(cfg.selected_pools) ? cfg.selected_pools : [])
      .map((x) => String(x || "").trim()).filter(Boolean))],
    // Per-account / per-pool opt-out list (preferred for account-scoped toggles).
    disabled_pools: [...new Set((Array.isArray(cfg.disabled_pools) ? cfg.disabled_pools : [])
      .map((x) => String(x || "").trim()).filter(Boolean))],
    window_mode: windowModeRaw === "5h" || windowModeRaw === "weekly" ? windowModeRaw : "both",
  };
}

/**
 * Extract flat remaining-% readings from a cooperation quota snapshot
 * (the shape returned by getCooperationQuota / formatQuotaSnapshot).
 */
export function extractQuotaReadings(snapshot) {
  const readings = [];
  if (!snapshot || typeof snapshot !== "object") return readings;
  const agyAcctId = String(snapshot.agy_account?.id || snapshot.account?.id || "").trim();
  const agyAcctName = String(
    snapshot.agy_account?.email || snapshot.agy_account?.label || snapshot.account?.email || snapshot.account?.label || ""
  ).trim();
  const gemAcctId = String(snapshot.gemini_app_account?.id || snapshot.account?.id || "").trim();
  const gemAcctName = String(
    snapshot.gemini_app_account?.email || snapshot.gemini_app_account?.label || snapshot.account?.email || snapshot.account?.label || ""
  ).trim();
  const withAcct = (baseTitle, acctName) => (acctName && !String(baseTitle).includes(acctName) ? `${baseTitle} (${acctName})` : baseTitle);
  const pools = Array.isArray(snapshot.agy_pools) && snapshot.agy_pools.length
    ? snapshot.agy_pools
    : (Array.isArray(snapshot.pools) ? snapshot.pools : []);
  for (const pool of pools) {
    const poolId = String(pool?.pool || "").trim();
    if (!poolId) continue;
    const basePoolTitle = withAcct(String(pool.title || poolId), agyAcctName);
    const windows = Array.isArray(pool.windows) ? pool.windows : [];
    if (windows.length) {
      for (const w of windows) {
        if (w?.pct === null || w?.pct === undefined) continue;
        const pct = Number(w.pct);
        if (!Number.isFinite(pct)) continue;
        const kind = String(w?.kind || "").trim() || "window";
        readings.push({
          id: `${poolId}:${kind}`,
          pool: poolId,
          ...(agyAcctId ? { account_id: agyAcctId } : {}),
          ...(agyAcctName ? { account_label: agyAcctName } : {}),
          window: kind,
          title: basePoolTitle,
          window_label: String(w?.label || kind),
          pct,
          reset: String(w?.reset || ""),
        });
      }
    } else if (pool.pct !== null && pool.pct !== undefined && Number.isFinite(Number(pool.pct))) {
      readings.push({
        id: `${poolId}:pool`,
        pool: poolId,
        ...(agyAcctId ? { account_id: agyAcctId } : {}),
        ...(agyAcctName ? { account_label: agyAcctName } : {}),
        window: "pool",
        title: basePoolTitle,
        window_label: "",
        pct: Number(pool.pct),
        reset: "",
      });
    }
  }
  const gem = snapshot.gemini_app;
  if (gem && gem.official_synced) {
    const gemTitle = withAcct("Gemini App", gemAcctName);
    if (gem.current_remaining_pct !== null && gem.current_remaining_pct !== undefined
      && Number.isFinite(Number(gem.current_remaining_pct))) {
      readings.push({
        id: "gemini_app:5h",
        pool: "gemini_app",
        ...(gemAcctId ? { account_id: gemAcctId } : {}),
        ...(gemAcctName ? { account_label: gemAcctName } : {}),
        window: "5h",
        title: gemTitle,
        window_label: "5h 滚动窗口",
        pct: Number(gem.current_remaining_pct),
        reset: String(gem.current_reset || ""),
      });
    }
    if (gem.weekly_remaining_pct !== null && gem.weekly_remaining_pct !== undefined
      && Number.isFinite(Number(gem.weekly_remaining_pct))) {
      readings.push({
        id: "gemini_app:weekly",
        pool: "gemini_app",
        ...(gemAcctId ? { account_id: gemAcctId } : {}),
        ...(gemAcctName ? { account_label: gemAcctName } : {}),
        window: "weekly",
        title: gemTitle,
        window_label: "每周限额",
        pct: Number(gem.weekly_remaining_pct),
        reset: String(gem.weekly_reset || ""),
      });
    }
  }
  return readings;
}

function inferProviderWindowKind(label) {
  const s = String(label || "").trim();
  if (/5\s*(h|小时)/i.test(s)) return "5h";
  if (/30\s*(d|天)|月|month|套餐基础/i.test(s)) return "monthly";
  if (/7\s*(d|天)|周|week/i.test(s)) return "weekly";
  if (/日|daily|24\s*h/i.test(s)) return "daily";
  return "pool";
}

function formatBalanceAmt(amount, currency) {
  const n = Number(amount);
  const numStr = Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : n.toFixed(2)) : String(amount ?? "");
  const cur = String(currency || "").trim().toUpperCase();
  if (cur === "CNY" || cur === "RMB") return `¥${numStr}`;
  if (cur === "USD") return `$${numStr}`;
  return cur ? `${numStr} ${cur}` : numStr;
}

/**
 * Extract alert readings directly from a canonical Chapter 2.1 unified record.
 * Iron rule: unavailable / disabled / not_installed / not_logged_in records NEVER alert.
 */
export function extractUnifiedQuotaReadings(record, {
  providerName = "",
  nowMs = Date.now(),
  packageExpiryWarnDays = DEFAULT_PACKAGE_EXPIRY_WARN_DAYS,
} = {}) {
  const readings = [];
  if (!record || typeof record !== "object" || !record.providerId) return readings;
  if (
    record.status === "unavailable" ||
    record.status === "disabled" ||
    record.status === "not_installed" ||
    record.status === "not_logged_in"
  ) {
    return readings;
  }
  const aid = String(record.accountId || `${record.providerId}-main`).trim();
  const poolId = `prov:${record.providerId}:${aid}`;
  const acctLabel = String(record.accountLabel || "").trim();
  const baseName = String(providerName || record.providerId);
  const baseTitle = acctLabel && acctLabel !== "主账号" ? `${baseName} (${acctLabel})` : baseName;

  const windows = Array.isArray(record.windows) ? record.windows : [];
  for (let i = 0; i < windows.length; i += 1) {
    const w = windows[i];
    if (!w || typeof w !== "object") continue;
    if (w.kind === "balance") {
      const amt = Number(w.remaining);
      if (Number.isFinite(amt)) {
        readings.push({
          id: `${poolId}:balance`,
          pool: poolId,
          window: "pool",
          unit: "balance",
          title: baseTitle,
          window_label: String(w.label || "账户余额"),
          amount: amt,
          currency: String(w.unit || "usd").toUpperCase(),
          reset: "",
        });
      }
      continue;
    }
    if (w.usedPercent !== null && w.usedPercent !== undefined && Number.isFinite(Number(w.usedPercent))) {
      const rem = Math.max(0, Math.min(100, Math.round((100 - Number(w.usedPercent)) * 10) / 10));
      const winKind = w.kind === "window_5h"
        ? "5h"
        : (w.kind === "daily"
          ? "daily"
          : (w.kind === "window_week"
            ? "weekly"
            : ((w.kind === "window_month" || w.kind === "credits_pool") ? "monthly" : "pool")));
      const idSuffix = winKind === "pool" ? `win${i}` : winKind;
      readings.push({
        id: `${poolId}:${idSuffix}`,
        pool: poolId,
        window: winKind,
        unit: "pct",
        title: baseTitle,
        window_label: String(w.label || "").trim(),
        pct: rem,
        reset: String(w.resetAt || "").trim(),
      });
    }
  }

  // Sub-package expiry reminders (e.g. WorkBuddy / Qoder bonus or add-on credit packs)
  const pkgs = Array.isArray(record.packages) ? record.packages : [];
  const warnWindowMs = Math.max(1, Number(packageExpiryWarnDays) || DEFAULT_PACKAGE_EXPIRY_WARN_DAYS) * 86400_000;
  for (let i = 0; i < pkgs.length; i += 1) {
    const pkg = pkgs[i];
    if (!pkg || !pkg.expiresAt || !(Number(pkg.remaining) > 0)) continue;
    const expMs = Date.parse(pkg.expiresAt);
    if (!Number.isFinite(expMs)) continue;
    const msLeft = expMs - nowMs;
    if (msLeft > 0 && msLeft <= warnWindowMs) {
      const daysLeft = Math.max(1, Math.ceil(msLeft / 86400_000));
      readings.push({
        id: `${poolId}:pkg_exp_${i}`,
        pool: poolId,
        window: "pool",
        unit: "package_expiry",
        title: baseTitle,
        window_label: String(pkg.name || "积分包"),
        days_left: daysLeft,
        remaining: Number(pkg.remaining),
        expires_at: String(pkg.expiresAt),
        pct: daysLeft, // compared against packageExpiryWarnDays threshold
        reset: String(pkg.expiresAt),
      });
    }
  }

  return readings;
}

/**
 * Extract alert readings from an external provider + account quota snapshot.
 * Prefers snapshot.unifiedRecord (B2 single source of truth) when present.
 * Returns [] if the snapshot has an error or lacks reliable window/balance data
 * so unreliable providers never trigger false alerts.
 */
export function extractProviderQuotaReadings(provider, account, snapshot) {
  const readings = [];
  if (!provider?.id || !account?.id || !snapshot || snapshot.error) return readings;
  const regionTag = provider.region === "cn" ? "国内版" : (provider.region === "intl" ? "国际版" : "");
  const rawName = String(provider.name || provider.id);
  const displayName = regionTag && !rawName.includes(regionTag) && !/Z\.ai/i.test(rawName)
    ? `${rawName}·${regionTag}`
    : rawName;
  if (snapshot.unifiedRecord && typeof snapshot.unifiedRecord === "object") {
    return extractUnifiedQuotaReadings(snapshot.unifiedRecord, {
      providerName: displayName,
    });
  }
  const poolId = `prov:${provider.id}:${account.id}`;
  const acctLabel = String(account.label || "").trim();
  const baseTitle = acctLabel && acctLabel !== "主账号"
    ? `${displayName} (${acctLabel})`
    : displayName;

  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  for (let i = 0; i < windows.length; i += 1) {
    const w = windows[i];
    if (w?.usedPercent === null || w?.usedPercent === undefined) continue;
    const used = Number(w.usedPercent);
    if (!Number.isFinite(used)) continue;
    const rem = Math.max(0, Math.min(100, Math.round((100 - used) * 10) / 10));
    const kind = inferProviderWindowKind(w.label);
    const idSuffix = kind === "pool" ? `win${i}` : kind;
    readings.push({
      id: `${poolId}:${idSuffix}`,
      pool: poolId,
      window: kind,
      unit: "pct",
      title: baseTitle,
      window_label: String(w.label || "").trim(),
      pct: rem,
      reset: String(w.resetLabel || "").trim(),
    });
  }

  if (snapshot.balance && snapshot.balance.amount !== null && snapshot.balance.amount !== undefined) {
    const amount = Number(snapshot.balance.amount);
    if (Number.isFinite(amount)) {
      readings.push({
        id: `${poolId}:balance`,
        pool: poolId,
        window: "pool",
        unit: "balance",
        title: baseTitle,
        window_label: "账户余额",
        amount,
        currency: String(snapshot.balance.currency || "").trim(),
        reset: "",
      });
    }
  }

  return readings;
}

function emptyState() {
  return { version: 1, entries: {} };
}

export function normalizeQuotaAlertState(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.entries !== "object" || !raw.entries) {
    return emptyState();
  }
  const entries = {};
  for (const [id, entry] of Object.entries(raw.entries)) {
    if (!entry || typeof entry !== "object") continue;
    const fired = {};
    if (entry.fired && typeof entry.fired === "object") {
      for (const [tier, ts] of Object.entries(entry.fired)) {
        if (Number.isFinite(Number(ts))) fired[String(tier)] = Number(ts);
      }
    }
    entries[String(id)] = {
      fired,
      last_notified_at: entry.last_notified_at !== null && entry.last_notified_at !== undefined
        && Number.isFinite(Number(entry.last_notified_at)) ? Number(entry.last_notified_at) : null,
      last_notified_threshold: entry.last_notified_threshold !== null
        && entry.last_notified_threshold !== undefined
        && Number.isFinite(Number(entry.last_notified_threshold))
        ? Number(entry.last_notified_threshold)
        : null,
      last_pct: entry.last_pct !== null && entry.last_pct !== undefined && Number.isFinite(Number(entry.last_pct))
        ? Number(entry.last_pct)
        : null,
    };
  }
  return { version: 1, entries };
}

/**
 * Pure evaluation: readings + config + prior state -> notifications + next state.
 * `active` lists every currently-below-threshold reading (for in-app UI),
 * `notifications` only the ones that should be pushed now.
 */
export function evaluateQuotaAlerts({ readings = [], config = {}, state = null, nowMs = Date.now() } = {}) {
  const cfg = normalizeQuotaAlertConfig(config);
  const next = normalizeQuotaAlertState(state);
  const notifications = [];
  const active = [];
  let changed = false;

  if (!cfg.enabled) {
    return { notifications, active, state: next, changed: false, config: cfg };
  }

  const selected = new Set(cfg.selected_pools);
  const disabled = new Set(cfg.disabled_pools);
  const poolLookupKeys = (reading) => {
    const basePool = String(reading?.pool || "").trim();
    const acctId = String(reading?.account_id || "").trim();
    if (acctId && basePool && !basePool.startsWith("prov:") && !basePool.includes("@")) {
      return [`${basePool}@${acctId}`, basePool];
    }
    return basePool ? [basePool] : [];
  };
  const lookupMapValue = (mapObj, keys) => {
    if (!mapObj || typeof mapObj !== "object") return undefined;
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(mapObj, k)) return mapObj[k];
    }
    return undefined;
  };
  const matchWindow = (keys, kind) => {
    if (kind === "pool") return true;
    const effMode = lookupMapValue(cfg.pool_window_modes, keys) || cfg.window_mode;
    return effMode === "both" || effMode === "all" || effMode === kind;
  };

  for (const reading of Array.isArray(readings) ? readings : []) {
    const isBalance = reading?.unit === "balance";
    const isPkgExpiry = reading?.unit === "package_expiry";
    const val = isBalance
      ? Number(reading?.amount)
      : (isPkgExpiry ? Number(reading?.days_left) : Number(reading?.pct));
    if (!reading?.id || !Number.isFinite(val)) continue;
    const keys = poolLookupKeys(reading);
    if (keys.some((k) => disabled.has(k))) continue;
    if (selected.size > 0 && !keys.some((k) => selected.has(k))) continue;
    if (!isBalance && !isPkgExpiry && !matchWindow(keys, reading.window)) continue;

    const stateKey = reading.account_id && !String(reading.id).includes("@") && !String(reading.pool || "").startsWith("prov:")
      ? `${reading.id}@${reading.account_id}`
      : reading.id;
    let entry = next.entries[stateKey] || next.entries[reading.id];
    if (!entry) {
      entry = { fired: {}, last_notified_at: null, last_notified_threshold: null, last_pct: null };
      next.entries[stateKey] = entry;
      changed = true;
    } else if (!next.entries[stateKey]) {
      next.entries[stateKey] = entry;
    }
    if (entry.last_pct !== val) {
      entry.last_pct = val;
      changed = true;
    }

    const effMode = lookupMapValue(cfg.pool_window_modes, keys) || cfg.window_mode;
    const balOverride = lookupMapValue(cfg.balance_thresholds, keys);
    const pctOverride = resolvePoolThresholdPct(cfg.pool_thresholds_pct, keys, effMode, reading.window);
    const readingThresholds = isPkgExpiry
      ? [DEFAULT_PACKAGE_EXPIRY_WARN_DAYS]
      : (isBalance
        ? [balOverride !== undefined ? balOverride : DEFAULT_QUOTA_ALERT_BALANCE]
        : (pctOverride !== undefined ? [pctOverride] : cfg.thresholds_pct));

    // Re-arm tiers the quota/balance has recovered past (threshold + hysteresis).
    for (const tierKey of Object.keys(entry.fired)) {
      const tierNum = Number(tierKey);
      const hyst = isBalance ? Math.max(1, Math.round(tierNum * 0.1 * 10) / 10) : cfg.hysteresis_pct;
      if (Number.isFinite(tierNum) && val > tierNum + hyst) {
        delete entry.fired[tierKey];
        changed = true;
      }
    }

    const crossed = readingThresholds.filter((tier) => val <= tier);
    if (crossed.length) {
      const activeTier = crossed[crossed.length - 1];
      active.push(isPkgExpiry
        ? {
            id: reading.id,
            pool: reading.pool,
            window: "package_expiry",
            unit: "package_expiry",
            title: `${reading.title} ${reading.window_label}即将到期`,
            body: `剩余 ${Number(reading.remaining).toLocaleString()} 积分，将在 ${val} 天内到期。`,
            days_left: val,
            remaining: reading.remaining,
            expires_at: reading.expires_at || "",
          }
        : (isBalance
          ? {
              id: reading.id,
              pool: reading.pool,
              window: "balance",
              unit: "balance",
              title: `${reading.title} 余额偏低`,
              body: `当前余额 ${formatBalanceAmt(val, reading.currency)}（已跌破 ${formatBalanceAmt(activeTier, reading.currency)} 阈值）。`,
              amount: val,
              currency: reading.currency || "",
              threshold_balance: activeTier,
            }
          : {
              id: reading.id,
              pool: reading.pool,
              window: reading.window,
              unit: "pct",
              title: `${reading.title}${reading.window_label ? ` ${reading.window_label}` : ""}偏低`,
              body: `仅剩 ${val.toFixed(1)}%（已跌破 ${activeTier}% 阈值${reading.reset ? `，${reading.reset}` : ""}）。`,
              pct: val,
              threshold_pct: activeTier,
            }));
    }

    const unfired = crossed.filter((tier) => entry.fired[String(tier)] === undefined);
    if (!unfired.length) continue;
    const tier = unfired[unfired.length - 1]; // most severe newly crossed tier

    const inCooldown = cfg.cooldown_ms > 0
      && entry.last_notified_at !== null
      && nowMs - entry.last_notified_at < cfg.cooldown_ms;
    const isEscalation = entry.last_notified_threshold !== null
      && tier < entry.last_notified_threshold;
    if (inCooldown && !isEscalation) {
      // Suppressed by cooldown; leave tiers unfired so the alert can
      // still go out once the cooldown expires if quota stays low.
      continue;
    }

    for (const t of unfired) entry.fired[String(t)] = nowMs;
    entry.last_notified_at = nowMs;
    entry.last_notified_threshold = tier;
    changed = true;
    notifications.push(isPkgExpiry
      ? {
          id: reading.id,
          pool: reading.pool,
          window: "package_expiry",
          unit: "package_expiry",
          days_left: val,
          remaining: reading.remaining,
          title: `积分分包临到期：${reading.title} ${reading.window_label}`,
          body: `剩余 ${Number(reading.remaining).toLocaleString()} 积分，将在 ${val} 天内到期，请及时使用。`,
        }
      : (isBalance
        ? {
            id: reading.id,
            pool: reading.pool,
            window: "balance",
            unit: "balance",
            threshold_balance: tier,
            amount: val,
            currency: reading.currency || "",
            title: `余额偏低：${reading.title}`,
            body: `当前余额 ${formatBalanceAmt(val, reading.currency)}（已跌破 ${formatBalanceAmt(tier, reading.currency)} 阈值），建议充值或切换账号。`,
          }
        : {
            id: reading.id,
            pool: reading.pool,
            window: reading.window,
            unit: "pct",
            threshold_pct: tier,
            pct: val,
            title: `额度偏低：${reading.title}${reading.window_label ? ` ${reading.window_label}` : ""}`,
            body: `仅剩 ${val.toFixed(1)}%（已跌破 ${tier}% 阈值${reading.reset ? `，${reading.reset}` : ""}），建议切换模型池或账号。`,
          }));
  }

  return { notifications, active, state: next, changed, config: cfg };
}

/** Load persisted alert state via an injected settings getter. */
export function loadQuotaAlertState(getSettingFn) {
  try {
    const raw = typeof getSettingFn === "function" ? getSettingFn(QUOTA_ALERT_STATE_KEY, "") : "";
    if (raw) return normalizeQuotaAlertState(JSON.parse(raw));
  } catch {
    // corrupted state must never break quota reads; start fresh
  }
  return emptyState();
}

export function saveQuotaAlertState(setSettingFn, state) {
  if (typeof setSettingFn !== "function") return;
  setSettingFn(QUOTA_ALERT_STATE_KEY, JSON.stringify(normalizeQuotaAlertState(state)));
}

/**
 * Full pipeline for one quota snapshot: evaluate, persist, deliver.
 * Delivery failures are reported, never thrown; fired state is kept so a
 * broken notification channel cannot spam on every poll (the in-app
 * low-alert list still shows the condition).
 */
export async function processQuotaAlerts(snapshot, {
  config = {},
  getSettingFn = null,
  setSettingFn = null,
  notifyFn = null,
  nowMs = Date.now(),
} = {}) {
  const readings = extractQuotaReadings(snapshot);
  const prior = loadQuotaAlertState(getSettingFn);
  const result = evaluateQuotaAlerts({ readings, config, state: prior, nowMs });
  if (result.changed) {
    try {
      saveQuotaAlertState(setSettingFn, result.state);
    } catch {
      // persistence is best-effort; in-memory result still returned
    }
  }
  const deliveries = [];
  for (const note of result.notifications) {
    let delivery = { ok: false, channel: "none" };
    if (typeof notifyFn === "function") {
      try {
        delivery = (await notifyFn(note.title, note.body)) || delivery;
      } catch (err) {
        delivery = { ok: false, channel: "log", error: err?.message || String(err) };
      }
    }
    deliveries.push({ id: note.id, threshold_pct: note.threshold_pct, ...delivery });
  }
  return {
    notifications: result.notifications,
    active: result.active,
    deliveries,
    config: result.config,
  };
}

/**
 * Full pipeline for an external provider + account snapshot: evaluate, persist, deliver.
 */
export async function processProviderQuotaAlerts(provider, account, snapshot, {
  config = {},
  getSettingFn = null,
  setSettingFn = null,
  notifyFn = null,
  nowMs = Date.now(),
} = {}) {
  const readings = extractProviderQuotaReadings(provider, account, snapshot);
  if (!readings.length) {
    return { notifications: [], active: [], deliveries: [], config: normalizeQuotaAlertConfig(config) };
  }
  const prior = loadQuotaAlertState(getSettingFn);
  const result = evaluateQuotaAlerts({ readings, config, state: prior, nowMs });
  if (result.changed) {
    try {
      saveQuotaAlertState(setSettingFn, result.state);
    } catch {
      // persistence is best-effort
    }
  }
  const deliveries = [];
  for (const note of result.notifications) {
    let delivery = { ok: false, channel: "none" };
    if (typeof notifyFn === "function") {
      try {
        delivery = (await notifyFn(note.title, note.body)) || delivery;
      } catch (err) {
        delivery = { ok: false, channel: "log", error: err?.message || String(err) };
      }
    }
    deliveries.push({ id: note.id, ...delivery });
  }
  return {
    notifications: result.notifications,
    active: result.active,
    deliveries,
    config: result.config,
  };
}
