import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCommitStyleLine } from "./release_notes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_PATH = path.resolve(__dirname, "..", "..", "package.json");

const DEFAULT_REPO = "rycan-top/ChouChouPaw";
const DEFAULT_APPCAST_URL = `https://github.com/${DEFAULT_REPO}/releases/latest/download/appcast.xml`;

/** @returns {string} current app version without leading v */
export function getCurrentAppVersion() {
  const fromEnv = String(process.env.CHOUCHOUPAW_APP_VERSION || "").trim().replace(/^v/, "");
  if (fromEnv) return fromEnv;
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
    return String(pkg.version || "1.5.1").trim().replace(/^v/, "");
  } catch {
    return "1.5.1";
  }
}

/** @param {string} a @param {string} b @returns {number} -1, 0 or 1 */
export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || "0.0.0")
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => {
        const x = Number.parseInt(n, 10);
        return Number.isFinite(x) ? x : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

/**
 * Extract the 3-segment shell version (`X.Y.Z`) from any version string (e.g. `1.7.2.3` -> `1.7.2`).
 * @param {string} v
 * @returns {string}
 */
export function parseShellVersion3(v) {
  const raw = String(v || "").trim().replace(/^v/i, "").split("-")[0];
  if (!raw) return "";
  const parts = raw.split(".").map((n) => {
    const x = Number.parseInt(n, 10);
    return Number.isFinite(x) ? x : 0;
  });
  return `${parts[0] ?? 0}.${parts[1] ?? 0}.${parts[2] ?? 0}`;
}

/**
 * Compare ONLY the 3-segment shell version (`X.Y.Z`), ignoring any 4th-segment hot-update counter.
 * @param {string} a
 * @param {string} b
 * @returns {number} -1, 0 or 1
 */
export function compareShellVersion3(a, b) {
  return compareSemver(parseShellVersion3(a), parseShellVersion3(b));
}

export function extractBuildCommit(build) {
  const s = String(build || "").trim();
  const m = s.match(/-([0-9a-f]{6,40})$/i);
  return m ? m[1].toLowerCase() : "";
}

/**
 * Compute the next 4-segment hot-update version (`X.Y.Z.N`) layered on top of a 3-segment shell version.
 * - If `previousHotVersion` shares the same 3-segment shell prefix, increments its 4th segment (`1.7.2.1` -> `1.7.2.2`).
 * - Otherwise resets the 4th segment to `.1` for the new shell version (`1.7.2` -> `1.7.2.1`).
 * @param {string} baseShellVersion
 * @param {string} [previousHotVersion]
 * @returns {string}
 */
export function computeNextHotVersion(baseShellVersion, previousHotVersion = "") {
  const shell3 = parseShellVersion3(baseShellVersion) || "0.0.0";
  const prevRaw = String(previousHotVersion || "").trim().replace(/^v/i, "").split("-")[0];
  if (prevRaw && compareShellVersion3(prevRaw, shell3) === 0) {
    const segs = prevRaw.split(".");
    const prevCounter = segs.length >= 4 ? Number.parseInt(segs[3], 10) : 0;
    const nextCounter = Number.isFinite(prevCounter) && prevCounter >= 0 ? prevCounter + 1 : 1;
    return `${shell3}.${nextCounter}`;
  }
  return `${shell3}.1`;
}

function unescapeXml(s) {
  return String(s || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function stripHtml(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/** @param {string} xml @returns {Record<string, any> | null} */
export function parseAppcastXml(xml) {
  const text = String(xml || "");
  const itemMatch = text.match(/<item\b[^>]*>([\s\S]*?)<\/item>/i);
  if (!itemMatch) return null;
  const item = itemMatch[1];

  const shortVerMatch = item.match(/<sparkle:shortVersionString>([^<]+)<\/sparkle:shortVersionString>/i);
  const verMatch = item.match(/<sparkle:version>([^<]+)<\/sparkle:version>/i);
  const titleMatch = item.match(/<title>([^<]+)<\/title>/i);
  const linkMatch = item.match(/<link>([^<]+)<\/link>/i);
  const notesLinkMatch = item.match(/<sparkle:releaseNotesLink>([^<]+)<\/sparkle:releaseNotesLink>/i);
  const pubMatch = item.match(/<pubDate>([^<]+)<\/pubDate>/i);
  const descMatch = item.match(/<description>([\s\S]*?)<\/description>/i);
  const encMatch = item.match(/<enclosure\b([^>]*?)\/?>/i);

  const encAttrs = encMatch ? encMatch[1] : "";
  const urlAttr = encAttrs.match(/\burl="([^"]+)"/i);
  const lenAttr = encAttrs.match(/\blength="(\d+)"/i);
  const sigAttr = encAttrs.match(/sparkle:edSignature="([^"]+)"/i);

  const rawVersion =
    shortVerMatch?.[1] ||
    verMatch?.[1] ||
    (titleMatch?.[1] || "").replace(/^v/i, "").trim();
  if (!rawVersion) return null;

  return {
    source: "appcast",
    version: unescapeXml(rawVersion).replace(/^v/i, "").trim(),
    build: unescapeXml(verMatch?.[1] || rawVersion).trim(),
    download_url: unescapeXml(urlAttr?.[1] || ""),
    release_url: unescapeXml(notesLinkMatch?.[1] || linkMatch?.[1] || `https://github.com/${DEFAULT_REPO}/releases`),
    size_bytes: lenAttr ? Number(lenAttr[1]) : 0,
    ed_signature: unescapeXml(sigAttr?.[1] || ""),
    published_at: unescapeXml(pubMatch?.[1] || ""),
    notes: descMatch ? stripHtml(descMatch[1]).slice(0, 2400) : "",
  };
}

/**
 * Clean verbose GitHub release boilerplate (SHA-256 checksum tables, Gatekeeper/quarantine
 * hints, install instructions) so update cards only show concise human-readable changelog lines.
 * @param {string} raw
 * @returns {string}
 */
export function cleanReleaseNotes(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  const lines = text.split("\n");
  const kept = [];
  let skipSection = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^#{1,4}\s*(安装说明|校验|校验和|sha[- ]?256|checksum|download|安装方式|macOS\s*安全提示|macOS\s*安装包)/i.test(line)) {
      skipSection = true;
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      skipSection = false;
      const heading = line.replace(/^#{1,4}\s+/, "").trim();
      if (heading && !/^(v?\d+\.\d+\.\d+|chouchoupaw|gemini cooperation|what's changed|full changelog)/i.test(heading)) {
        kept.push(heading);
      }
      continue;
    }
    if (skipSection) continue;
    if (!line) continue;
    if (/[0-9a-f]{40,64}/i.test(line)) continue;
    if (/未验证开发者|无法验证开发者|xattr\s+-|Gatekeeper|SHA-?256|SHA256SUMS|standalone\.dmg|universal-lite\.dmg|Full Changelog:/i.test(line)) {
      continue;
    }
    if (/^```/.test(line) || /^\|[-\s|:]+\|$/.test(line)) continue;
    const cleaned = line
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/^[-*]\s+/, "• ");
    if (!cleaned || isCommitStyleLine(cleaned)) continue;
    kept.push(cleaned);
    if (kept.length >= 30) break;
  }
  return kept.join("\n").slice(0, 1800).trim();
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      cache: "no-store",
      ...opts,
      signal: ctrl.signal,
      headers: {
        "User-Agent": "ChouChouPaw-Updater",
        ...(opts.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

const _lastUpdateSnapshot = {
  app: null,
  hot: null,
  updated_at: "",
};

/** Clear in-memory cached update check snapshot (useful after apply or in tests). */
export function clearCachedUpdateStatus() {
  _lastUpdateSnapshot.app = null;
  _lastUpdateSnapshot.hot = null;
  _lastUpdateSnapshot.updated_at = "";
}

/**
 * When running inside a macOS .app bundle (`.../Contents/MacOS/node`), read live
 * `CFBundleShortVersionString` and `GCBundledBuild` from `Contents/Info.plist`.
 * This handles the case where `/Applications/ChouChouPaw.app` is replaced
 * in-place on disk while the embedded Node process has not yet restarted.
 * Never reads arbitrary system paths when running under system/Homebrew Node (e.g. unit tests).
 * @param {string} [plistPathOverride]
 * @returns {{ shellVersion: string, bundledBuild: string } | null}
 */
export function readRunningBundleInfo(plistPathOverride) {
  let plistPath = typeof plistPathOverride === "string" ? plistPathOverride : "";
  if (!plistPath) {
    // Only auto-probe the enclosing .app's Info.plist when actually running as the app's
    // embedded server (src/index.js) and not inside a test harness overriding hot-meta path.
    if (process.env.CHOUCHOUPAW_HOT_META_PATH !== undefined) return null;
    const entry = String(process.argv[1] || "");
    if (!entry.endsWith("/src/index.js") && !entry.endsWith("\\src\\index.js")) return null;
    const execPath = String(process.execPath || "");
    const m = execPath.match(/^(.+\.app)\/Contents\/MacOS\/node$/);
    if (!m) return null;
    plistPath = path.join(m[1], "Contents", "Info.plist");
  }
  if (!plistPath) return null;
  try {
    if (!fs.existsSync(plistPath)) return null;
    const xml = fs.readFileSync(plistPath, "utf8");
    const verMatch = xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/i);
    const buildMatch = xml.match(/<key>GCBundledBuild<\/key>\s*<string>([^<]+)<\/string>/i);
    const shellVersion = verMatch ? verMatch[1].trim().replace(/^v/i, "") : "";
    const bundledBuild = buildMatch ? buildMatch[1].trim() : "";
    if (!shellVersion && !bundledBuild) return null;
    return { shellVersion, bundledBuild };
  } catch {
    return null;
  }
}

/**
 * Return cached update status from the latest shell/hot check (re-evaluated against live runtime/disk meta
 * so applied updates clear stale flags immediately without waiting for another network fetch).
 * @param {{ hotMetaPath?: string, bundleInfoPlistPath?: string }} [options]
 * @returns {Record<string, any>}
 */
export function getCachedUpdateStatus({ hotMetaPath, bundleInfoPlistPath } = {}) {
  const runtime = getHotUpdateRuntimeInfo({ hotMetaPath, bundleInfoPlistPath });
  const app = _lastUpdateSnapshot.app;
  const hot = _lastUpdateSnapshot.hot;

  const latestShellVer = String(app?.latest_version || "").replace(/^v/i, "").trim();
  const effectiveVer = runtime.effective_version || runtime.shell_version;
  // Shell updates are strictly determined by comparing the 3-segment version (X.Y.Z)
  // against the installed native shell version; hot updates (X.Y.Z.N) never suppress shell upgrades.
  const shellBehind = Boolean(latestShellVer) && compareShellVersion3(latestShellVer, runtime.shell_version) > 0;
  const shellFromApp = shellBehind;
  const minShell = String(hot?.min_shell_version || "").replace(/^v/i, "").trim();
  const hotLatestVer = String(hot?.latest_version || "").replace(/^v/i, "").trim();
  const hotShellAhead = Boolean(hotLatestVer) && compareShellVersion3(hotLatestVer, runtime.shell_version) > 0;
  const needsShellUpgrade =
    (Boolean(hot?.needs_shell_upgrade) && Boolean(minShell) && compareShellVersion3(minShell, runtime.shell_version) > 0) ||
    hotShellAhead;
  const hasShell = shellFromApp || needsShellUpgrade;
  const hotAlreadyAtLatest = false;

  const effectiveBuild = runtime.effective_build || runtime.hot_build || runtime.bundled_build;
  const hotBuild = String(hot?.latest_build || "").trim();
  const hotSha = String(hot?.sha256 || "").trim().toLowerCase();
  const sameShaAlreadyApplied = Boolean(runtime.hot_sha256) && Boolean(hotSha) && runtime.hot_sha256 === hotSha;
  const hotCommit = extractBuildCommit(hotBuild);
  const bundledCommit = extractBuildCommit(runtime.bundled_build);
  const sameCommitAlreadyBundled =
    !runtime.hot_active &&
    Boolean(hotCommit) &&
    Boolean(bundledCommit) &&
    hotCommit === bundledCommit &&
    (!runtime.bundled_build || hotBuild <= runtime.bundled_build);
  const hotSameShell = !hotLatestVer || compareShellVersion3(hotLatestVer, runtime.shell_version) === 0;
  const hotVersionNotDowngrade = !hotLatestVer || compareSemver(hotLatestVer, effectiveVer) >= 0;
  const hotVersionNewer = Boolean(hotLatestVer) && compareSemver(hotLatestVer, effectiveVer) > 0;
  const buildNewer = Boolean(hotBuild) && (
    effectiveBuild ? hotBuild > effectiveBuild : hotBuild !== runtime.hot_build
  );
  const hasHot = !hasShell && Boolean(hot?.has_hot_update) && hotSameShell && !sameShaAlreadyApplied && !sameCommitAlreadyBundled && (hotVersionNewer || buildNewer) && hotVersionNotDowngrade;

  const targetShellVer = latestShellVer ? parseShellVersion3(latestShellVer) : (hotShellAhead ? parseShellVersion3(hotLatestVer) : minShell);
  const kind = hasShell ? "shell" : (hasHot ? "hot" : "none");
  return {
    ok: true,
    ...runtime,
    has_update: hasShell || hasHot,
    has_shell_update: hasShell,
    has_hot_update: hasHot,
    needs_shell_upgrade: needsShellUpgrade,
    min_shell_version: needsShellUpgrade ? minShell : "",
    shell_behind: shellBehind,
    hot_already_at_latest: hotAlreadyAtLatest,
    kind,
    latest_version: (hasShell || hotAlreadyAtLatest) ? targetShellVer : "",
    latest_build: hasHot ? hotBuild : "",
    message: hasShell
      ? (needsShellUpgrade
          ? `应用外壳需升级至 v${targetShellVer || minShell}（当前外壳 v${runtime.shell_version}）`
          : String(app?.message || hot?.message || "发现新版本"))
      : hasHot
        ? String(hot?.message || "发现可用热更新")
        : hotAlreadyAtLatest
          ? `当前已通过热更新运行 v${effectiveVer}（原生安装包为 v${runtime.shell_version}，当前兼容）`
          : String(app?.message || hot?.message || ""),
    checked_at: _lastUpdateSnapshot.updated_at || "",
  };
}

async function fetchWithRetry(url, opts = {}, timeoutMs = 6000, retries = 0) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(url, opts, timeoutMs);
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
        return res;
      }
      if (attempt === retries) return res;
    } catch (err) {
      lastErr = err;
      if (attempt === retries) throw err;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw lastErr || new Error("网络请求失败");
}

function formatFetchError(err) {
  if (!err) return "连接失败";
  if (err?.name === "AbortError") return "请求更新源超时";
  const msg = String(err?.message || err);
  const cause = err?.cause;
  const causeCode = cause?.code ? String(cause.code) : "";
  const causeMsg = cause?.message ? String(cause.message) : "";
  if (causeCode && !msg.includes(causeCode)) return `${msg}: ${causeCode}`;
  if (causeMsg && !msg.includes(causeMsg)) return `${msg}: ${causeMsg}`;
  return msg;
}

/** @param {{ repo?: string, appcastUrl?: string, currentVersion?: string, hotMetaPath?: string, bundleInfoPlistPath?: string }} [options] @returns {Promise<Record<string, any>>} */
export async function checkForUpdates({
  repo = process.env.COOPERATION_GITHUB_REPO || DEFAULT_REPO,
  appcastUrl = process.env.COOPERATION_APPCAST_URL || "",
  currentVersion,
  hotMetaPath,
  bundleInfoPlistPath,
} = {}) {
  const explicitCurrentVersion = String(currentVersion || "").trim().replace(/^v/i, "");
  const fallbackCurrentVersion = explicitCurrentVersion || getCurrentAppVersion();
  const hasExplicitAppcast = Boolean(String(appcastUrl || "").trim());
  const effectiveAppcastUrl =
    appcastUrl || `https://github.com/${repo}/releases/latest/download/appcast.xml`;
  const releasesPageUrl = `https://github.com/${repo}/releases`;
  const checkedAt = new Date().toISOString();

  let latest = null;
  let lastError = "";
  let notPublishedYet = false;

  const fetchFromAppcast = async () => {
    const res = await fetchWithRetry(effectiveAppcastUrl, {
      headers: {
        Accept: "application/rss+xml, application/xml, text/xml, */*",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
    }, 5500, 0);
    if (res.ok) {
      const parsed = parseAppcastXml(await res.text());
      if (parsed) return { latest: parsed };
      return { error: "appcast 解析为空" };
    }
    if (res.status === 404) return { notPublished: true };
    return { error: `appcast HTTP ${res.status}` };
  };

  const fetchFromGitHubApi = async () => {
    const apiRes = await fetchWithRetry(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    }, 5500, 0);
    if (apiRes.ok) {
      const data = await apiRes.json();
      const tagVer = String(data?.tag_name || data?.name || "").replace(/^v/i, "").trim();
      const assets = Array.isArray(data?.assets) ? data.assets : [];
      const dmgAsset =
        assets.find((a) => String(a?.name || "").toLowerCase().endsWith(".dmg")) || assets[0] || null;
      if (tagVer) {
        return {
          latest: {
            source: "github_releases",
            version: tagVer,
            build: tagVer,
            download_url: String(dmgAsset?.browser_download_url || data?.html_url || releasesPageUrl),
            release_url: String(data?.html_url || releasesPageUrl),
            size_bytes: Number(dmgAsset?.size || 0),
            ed_signature: "",
            published_at: String(data?.published_at || ""),
            notes: String(data?.body || "").trim().slice(0, 2400),
          },
        };
      }
      return { error: "GitHub API 返回空版本号" };
    }
    if (apiRes.status === 404) return { notPublished: true };
    return { error: `GitHub API HTTP ${apiRes.status}` };
  };

  if (hasExplicitAppcast) {
    // Explicit/test appcast URL: query it directly without touching public GitHub API unless it fails.
    try {
      const r = await fetchFromAppcast();
      if (r.latest) latest = r.latest;
      else if (r.notPublished) notPublishedYet = true;
      else if (r.error) lastError = r.error;
    } catch (err) {
      lastError = formatFetchError(err);
      console.error("[updater] explicit appcast check failed:", lastError);
    }
  } else {
    // Production default: prefer signed appcast.xml first so unsigned GitHub Releases API cannot win a race.
    // Fall back to GitHub Releases API only when appcast.xml is unavailable, 404, or empty.
    try {
      const appcastRes = await fetchFromAppcast();
      if (appcastRes.latest) {
        latest = appcastRes.latest;
      } else {
        if (appcastRes.notPublished) notPublishedYet = true;
        if (appcastRes.error) lastError = appcastRes.error;
      }
    } catch (err) {
      lastError = formatFetchError(err);
    }
    if (!latest) {
      try {
        const ghRes = await fetchFromGitHubApi();
        if (ghRes.latest) {
          latest = ghRes.latest;
          notPublishedYet = false;
        } else {
          if (ghRes.notPublished) notPublishedYet = true;
          if (ghRes.error && !lastError) lastError = ghRes.error;
        }
      } catch (err) {
        if (!lastError) lastError = formatFetchError(err);
      }
    }
    if (!latest && !notPublishedYet && lastError) {
      console.error("[updater] update check failed:", lastError);
    }
  }

  if (!latest) {
    return {
      ok: true,
      current_version: fallbackCurrentVersion,
      has_update: false,
      status: notPublishedYet ? "no_release" : "offline",
      message: notPublishedYet
        ? "仓库暂未发布官方 Release 安装包，当前为最新源码构建。"
        : `暂时无法连接更新源（${lastError || "请检查网络"}）`,
      feed_url: effectiveAppcastUrl,
      releases_url: releasesPageUrl,
      checked_at: checkedAt,
    };
  }

  const runtime = getHotUpdateRuntimeInfo({ hotMetaPath, bundleInfoPlistPath });
  const hasEnvShell = Boolean(String(process.env.CHOUCHOUPAW_SHELL_VERSION || "").trim());
  const shellVersion = (!hasEnvShell && explicitCurrentVersion)
    ? explicitCurrentVersion
    : (runtime.shell_version || fallbackCurrentVersion);
  const hotActive = runtime.hot_active;
  const hotVersion = runtime.hot_version || "";
  let effectiveVersion = (hotVersion && compareSemver(hotVersion, shellVersion) > 0)
    ? hotVersion
    : shellVersion;
  if (explicitCurrentVersion && compareSemver(explicitCurrentVersion, effectiveVersion) > 0) {
    effectiveVersion = explicitCurrentVersion;
  }
  // Shell updates compare ONLY the 3-segment version (X.Y.Z) against the native shell version.
  // Hot updates use a 4th-segment counter (X.Y.Z.N) on top of the current shell and never suppress shell reminders.
  const shellBehind = compareShellVersion3(latest.version, shellVersion) > 0;
  const hotAlreadyAtLatest = false;
  const hasUpdate = shellBehind;
  const cleanedNotes = cleanReleaseNotes(latest.notes);
  // Release assets are macOS .dmg installers; on Windows/Linux the update
  // route is `git pull` + restart, so never hand out a .dmg download URL.
  const dmgOnly = process.platform !== "darwin";
  const result = {
    ok: true,
    platform: process.platform,
    current_version: shellVersion,
    shell_version: shellVersion,
    effective_version: effectiveVersion,
    hot_version: hotVersion,
    hot_active: hotActive,
    hot_build: runtime.hot_build,
    latest_version: latest.version,
    has_update: hasUpdate,
    shell_behind: shellBehind,
    hot_already_at_latest: hotAlreadyAtLatest,
    status: hasUpdate
      ? "update_available"
      : hotAlreadyAtLatest
        ? "up_to_date_via_hot"
        : "up_to_date",
    message: hasUpdate
      ? dmgOnly
        ? `发现新版本 v${latest.version}（当前壳 v${shellVersion}）；Windows/Linux 请 git pull 后重启（.dmg 仅适用于 macOS）`
        : `发现新版本 v${latest.version}（当前壳 v${shellVersion}）`
      : hotAlreadyAtLatest
        ? `当前已通过热更新运行 v${effectiveVersion}（原生安装包为 v${shellVersion}，当前兼容；可在设置按需升级安装包）`
        : `当前已是最新版本（v${shellVersion}）`,
    ...(dmgOnly && hasUpdate
      ? { unsupported: true, code: "UNSUPPORTED_PLATFORM", feature: "dmg-update" }
      : {}),
    source: latest.source,
    download_url: dmgOnly ? latest.release_url || releasesPageUrl : latest.download_url || latest.release_url,
    release_url: latest.release_url || releasesPageUrl,
    size_bytes: latest.size_bytes,
    ed_signature_present: Boolean(latest.ed_signature),
    published_at: latest.published_at,
    notes: cleanedNotes,
    feed_url: effectiveAppcastUrl,
    releases_url: releasesPageUrl,
    checked_at: checkedAt,
  };
  _lastUpdateSnapshot.app = result;
  _lastUpdateSnapshot.updated_at = checkedAt;
  return result;
}

const DEFAULT_HOT_MANIFEST_URL = `https://github.com/${DEFAULT_REPO}/releases/download/hot-latest/hot-manifest.json`;

/**
 * Read on-disk ~/.chouchoupaw/hot-server/.hot-meta.json (unless .boot-failed
 * exists or CHOUCHOUPAW_HOT_META_PATH is explicitly set to "").
 * Prevents duplicate hot-update triggers when a hot bundle was already applied on disk
 * (e.g., before restart or when an external Node process is serving :3848).
 */
export function readDiskHotMeta(hotMetaPathOverride) {
  const rawPath =
    hotMetaPathOverride !== undefined
      ? hotMetaPathOverride
      : process.env.CHOUCHOUPAW_HOT_META_PATH !== undefined
        ? process.env.CHOUCHOUPAW_HOT_META_PATH
        : path.join(os.homedir(), ".chouchoupaw", "hot-server", ".hot-meta.json");
  if (!rawPath) return null;
  try {
    const dir = path.dirname(rawPath);
    if (fs.existsSync(path.join(dir, ".boot-failed"))) return null;
    if (!fs.existsSync(rawPath)) return null;
    const obj = JSON.parse(fs.readFileSync(rawPath, "utf8"));
    const version = String(obj?.version || "").trim().replace(/^v/, "");
    const build = String(obj?.build || "").trim();
    if (!version || !build) return null;
    return { version, build, sha256: String(obj?.sha256 || "").trim().toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * @param {{ hotMetaPath?: string, bundleInfoPlistPath?: string }} [options]
 * @returns {{ current_version: string, shell_version: string, effective_version: string, hot_version: string, hot_active: boolean, hot_build: string, hot_sha256: string, bundled_build: string, effective_build: string }}
 */
export function getHotUpdateRuntimeInfo({ hotMetaPath, bundleInfoPlistPath } = {}) {
  const hotActive = process.env.CHOUCHOUPAW_HOT_ACTIVE === "1";
  const envHotBuild = String(process.env.CHOUCHOUPAW_HOT_BUILD || "").trim();
  let bundledBuild = String(process.env.CHOUCHOUPAW_BUNDLED_BUILD || "").trim();
  const baseVersion = getCurrentAppVersion();
  let shellVersion = String(process.env.CHOUCHOUPAW_SHELL_VERSION || baseVersion).trim().replace(/^v/, "");
  const liveBundle = readRunningBundleInfo(bundleInfoPlistPath);
  if (liveBundle) {
    if (liveBundle.shellVersion && compareSemver(liveBundle.shellVersion, shellVersion) > 0) {
      shellVersion = liveBundle.shellVersion;
    }
    if (liveBundle.bundledBuild && (!bundledBuild || liveBundle.bundledBuild > bundledBuild)) {
      bundledBuild = liveBundle.bundledBuild;
    }
  }
  let currentVersion = baseVersion;
  let hotVersion = "";
  let hotBuild = envHotBuild;
  let hotSha256 = "";
  let effectiveBuild = (hotActive && hotBuild && (!bundledBuild || hotBuild >= bundledBuild)) ? hotBuild : bundledBuild;

  // Hot bundles belong to their 3-segment shell version (X.Y.Z.N); ignore stale bundles from older shells.
  const diskMeta = readDiskHotMeta(hotMetaPath);
  if (diskMeta) {
    const diskStaleVsBundled = Boolean(bundledBuild) && diskMeta.build < bundledBuild;
    const diskStaleVsShell = Boolean(diskMeta.version) && compareShellVersion3(diskMeta.version, shellVersion) < 0;
    if (!diskStaleVsBundled && !diskStaleVsShell && (!effectiveBuild || diskMeta.build >= effectiveBuild)) {
      if (diskMeta.version) {
        currentVersion = diskMeta.version;
        hotVersion = diskMeta.version;
      }
      hotBuild = diskMeta.build;
      hotSha256 = diskMeta.sha256 || "";
      effectiveBuild = diskMeta.build;
    }
  }
  if (!hotVersion && hotActive && currentVersion && compareShellVersion3(currentVersion, shellVersion) >= 0) {
    hotVersion = currentVersion;
  }
  const effectiveVersion = (hotVersion && compareShellVersion3(hotVersion, shellVersion) === 0 && compareSemver(hotVersion, shellVersion) > 0)
    ? hotVersion
    : shellVersion;

  return {
    current_version: currentVersion,
    shell_version: shellVersion,
    effective_version: effectiveVersion,
    hot_version: hotVersion,
    hot_active: hotActive,
    hot_build: hotBuild,
    hot_sha256: hotSha256,
    bundled_build: bundledBuild,
    effective_build: effectiveBuild,
  };
}

/**
 * Check rolling lightweight hot-update manifest (~400 KB JS/UI bundle, zero .app replacement).
 * Hot updates are decoupled from semver version comparisons and track build stamp + sha256 directly.
 * @param {{ manifestUrl?: string, repo?: string, hotMetaPath?: string | null, bundleInfoPlistPath?: string }} [options]
 * @returns {Promise<Record<string, any>>}
 */
export async function checkForHotUpdate({ manifestUrl, repo, hotMetaPath, bundleInfoPlistPath } = {}) {
  const effectiveRepo = String(repo || process.env.COOPERATION_GITHUB_REPO || DEFAULT_REPO).trim();
  const effectiveManifestUrl = String(
    manifestUrl ||
      process.env.COOPERATION_HOT_MANIFEST_URL ||
      `https://github.com/${effectiveRepo}/releases/download/hot-latest/hot-manifest.json`
  ).trim();
  const runtime = getHotUpdateRuntimeInfo({ hotMetaPath, bundleInfoPlistPath });
  const checkedAt = new Date().toISOString();

  try {
    const res = await fetchWithRetry(effectiveManifestUrl, {
      headers: {
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
    }, 6000, 0);
    if (!res.ok) {
      return {
        ok: true,
        ...runtime,
        has_hot_update: false,
        needs_shell_upgrade: false,
        status: res.status === 404 ? "no_hot_channel" : "offline",
        message:
          res.status === 404
            ? "热更新通道尚未初始化，推送 main 分支后自动生成"
            : `暂时无法拉取热更新清单（HTTP ${res.status}）`,
        checked_at: checkedAt,
      };
    }
    const manifest = await res.json();
    const latestVersion = String(manifest?.version || runtime.current_version || "").trim().replace(/^v/, "");
    const latestBuild = String(manifest?.build || "").trim();
    const minShell = String(manifest?.min_shell_version || "1.5.1").trim().replace(/^v/, "");
    const bundleUrl = String(manifest?.bundle_url || "").trim();
    const sha256 = String(manifest?.sha256 || "").trim().toLowerCase();
    const sizeBytes = Number(manifest?.size_bytes || 0);
    const notes = cleanReleaseNotes(manifest?.notes || "");
    const signature = String(manifest?.signature || "").trim();
    const signatureAlgorithm = String(manifest?.signature_algorithm || "").trim();

    if (!latestBuild || !bundleUrl || sha256.length !== 64) {
      return {
        ok: true,
        ...runtime,
        has_hot_update: false,
        needs_shell_upgrade: false,
        status: "invalid_manifest",
        message: "热更新清单格式不完整，已跳过",
        checked_at: checkedAt,
      };
    }

    const hotShellAhead = Boolean(latestVersion) && compareShellVersion3(latestVersion, runtime.shell_version) > 0;
    const needsShellUpgrade = compareShellVersion3(minShell, runtime.shell_version) > 0 || hotShellAhead;
    // Hot updates apply only to the matching 3-segment shell version (e.g. 1.7.2 -> 1.7.2.1 -> 1.7.2.2).
    // If the hot manifest targets a newer 3-segment shell version, treat it as a shell upgrade instead.
    const effectiveBuild = runtime.effective_build || runtime.hot_build || runtime.bundled_build;
    const sameShaAlreadyApplied = Boolean(runtime.hot_sha256) && runtime.hot_sha256 === sha256;
    const hotCommit = extractBuildCommit(latestBuild);
    const bundledCommit = extractBuildCommit(runtime.bundled_build);
    const sameCommitAlreadyBundled =
      !runtime.hot_active &&
      Boolean(hotCommit) &&
      Boolean(bundledCommit) &&
      hotCommit === bundledCommit &&
      (!runtime.bundled_build || latestBuild <= runtime.bundled_build);
    const hotSameShell = !latestVersion || compareShellVersion3(latestVersion, runtime.shell_version) === 0;
    const versionNotDowngrade = !latestVersion || compareSemver(latestVersion, runtime.effective_version) >= 0;
    const versionNewer = Boolean(latestVersion) && compareSemver(latestVersion, runtime.effective_version) > 0;
    const buildNewer = Boolean(latestBuild) && (
      effectiveBuild ? latestBuild > effectiveBuild : latestBuild !== runtime.hot_build
    );
    const hasHotUpdate = !needsShellUpgrade && hotSameShell && !sameShaAlreadyApplied && !sameCommitAlreadyBundled && (versionNewer || buildNewer) && versionNotDowngrade;

    const hotResult = {
      ok: true,
      ...runtime,
      latest_version: latestVersion,
      latest_build: latestBuild,
      min_shell_version: minShell,
      has_hot_update: hasHotUpdate,
      needs_shell_upgrade: needsShellUpgrade,
      bundle_url: bundleUrl,
      sha256,
      signature,
      signature_algorithm: signatureAlgorithm,
      size_bytes: sizeBytes,
      notes,
      published_at: String(manifest?.published_at || ""),
      status: needsShellUpgrade
        ? "shell_upgrade_required"
        : hasHotUpdate
          ? "hot_update_available"
          : "up_to_date",
      message: needsShellUpgrade
        ? `新版本需要原生壳 v${minShell} 以上（当前壳 v${runtime.shell_version}），请下载新版 .dmg`
        : hasHotUpdate
          ? `发现可用热更新（约 ${Math.max(1, Math.round(sizeBytes / 1024))} KB）`
          : "已是最新热更新",
      releases_url: `https://github.com/${effectiveRepo}/releases/latest`,
      checked_at: checkedAt,
    };
    _lastUpdateSnapshot.hot = hotResult;
    _lastUpdateSnapshot.updated_at = checkedAt;
    return hotResult;
  } catch (err) {
    return {
      ok: true,
      ...runtime,
      has_hot_update: false,
      needs_shell_upgrade: false,
      status: "offline",
      message: `检查热更新失败：${err?.name === "AbortError" ? "网络超时" : String(err?.message || err)}`,
      checked_at: checkedAt,
    };
  }
}

// Hot bundle signing enabled 2026-12-19 (Ed25519, verified in shell).
