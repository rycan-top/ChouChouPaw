/**
 * Generic On-Demand Component Manager + Embedded Tailscale Helper Controller.
 *
 * Design principles:
 * - Zero download / zero process while switch is OFF.
 * - Manifest verified with Ed25519 signature before any download.
 * - Binary verified with SHA-256 (and optional platform signature check) before execution.
 * - Supports HTTP Range resumable downloads, multi-URL mirror fallback, progress & cancel.
 * - State machine with plain-language Chinese labels and error mapping.
 * - Reusable for P1 components (cloudflared, ngrok).
 */
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { cooperationDataDir, openExternal } from "./platform.js";
import { compareSemver, getCurrentAppVersion } from "./cooperation/updater.js";
import { setTrustedForwardSecret } from "./oauth.js";

export const SUPPORTED_HELPER_PROTOCOL = 1;
export const DEFAULT_COMPONENT_REPO = "rycan-top/ChouChouPaw";
export const TAILSCALE_ADMIN_MACHINES_URL = "https://login.tailscale.com/admin/machines";
export const TAILSCALE_KEY_EXPIRY_DOC_URL = "https://tailscale.com/kb/1028/key-expiry";

// Default embedded Ed25519 public key (raw 32-byte base64) for component manifest verification.
// Override via GC_COMPONENT_MANIFEST_PUBKEY_B64 for local builds / tests.
export const DEFAULT_COMPONENT_MANIFEST_PUBLIC_KEY_B64 =
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export const ERROR_CODE_MESSAGES = Object.freeze({
  download_failed: "组件下载失败，检查网络后重试",
  manifest_not_published: "内嵌组件暂未发布，请优先使用本机 Tailscale 软件",
  checksum_mismatch: "下载的组件校验不通过，已删除，请重试",
  manifest_invalid: "组件清单签名校验未通过，已中止下载",
  manifest_expired: "组件清单已过期，请稍后重试或检查系统时间",
  protocol_incompatible: "当前软件版本过旧，请先升级软件后再开启此功能",
  platform_unsupported: "当前系统或架构暂不支持内嵌组件",
  control_unreachable: "连不上 Tailscale 服务器，检查网络或代理设置",
  login_timeout: "登录未完成，点此重新打开登录页",
  funnel_not_enabled: "还差一步开启公网访问",
  probe_failed: "公网地址暂时不通，正在重试",
  helper_crashed: "组件异常退出，正在自动恢复",
  key_expired: "登录已过期，点此重新登录",
  blocked_by_security: "组件启动失败，可能被系统或安全软件拦截，请检查安全软件放行设置",
  unknown_error: "连接出现异常，请重试或查看诊断日志",
});

export const STATE_LABELS = Object.freeze({
  off_not_installed: "开启后下载约 21MB 组件，登录一次获得固定公网地址",
  off_installed: "已关闭，打开即可恢复（无需重新登录）",
  downloading: "正在下载组件",
  verifying: "正在校验组件",
  starting: "正在启动内嵌组件…",
  waiting_login: "已打开浏览器，请登录并批准这台电脑",
  waiting_funnel_enable: "还差一步：点这里开启公网访问",
  probing: "正在确认公网地址可用",
  ready: "已连接",
  recovering: "正在恢复连接…",
  degraded: "连接异常，正在恢复",
  error: "连接出错",
});

export function mapErrorCodeToMessage(code, fallback = "") {
  const c = String(code || "").trim();
  if (c && ERROR_CODE_MESSAGES[c]) return ERROR_CODE_MESSAGES[c];
  if (fallback) return String(fallback);
  return ERROR_CODE_MESSAGES.unknown_error;
}

export function getPlatformArchKey(platform = process.platform, arch = process.arch) {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "darwin" && arch === "x64") return "darwin-amd64";
  if (platform === "win32" && arch === "x64") return "win32-x64";
  return `${platform}-${arch}`;
}

export function getComponentsRootDir(options = {}) {
  const envDir = String(options.componentsDir || process.env.GC_COMPONENTS_DIR || "").trim();
  if (envDir) return envDir;
  return path.join(cooperationDataDir(options), "components");
}

export function sanitizeDeviceHostname(rawName = os.hostname()) {
  const cleaned = String(rawName || "device")
    .toLowerCase()
    .replace(/\.local$/i, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return `cooperation-${cleaned || "device"}`;
}

/**
 * Verify detached Ed25519 signature over raw manifest bytes.
 * @param {Buffer|string} manifestBytes
 * @param {string} signatureB64 base64-encoded 64-byte Ed25519 signature
 * @param {string} publicKeyB64 base64-encoded raw 32-byte Ed25519 public key (or SPKI PEM)
 */
export function verifyManifestSignature(manifestBytes, signatureB64, publicKeyB64) {
  try {
    const data = Buffer.isBuffer(manifestBytes) ? manifestBytes : Buffer.from(String(manifestBytes || ""), "utf8");
    const sig = Buffer.from(String(signatureB64 || "").trim(), "base64");
    if (sig.length !== 64) return false;
    const pubRawStr = String(publicKeyB64 || "").trim();
    if (!pubRawStr) return false;

    let keyObj;
    if (pubRawStr.includes("BEGIN PUBLIC KEY")) {
      keyObj = crypto.createPublicKey(pubRawStr);
    } else {
      const rawPub = Buffer.from(pubRawStr, "base64");
      if (rawPub.length !== 32) return false;
      // Ed25519 SPKI DER header (12 bytes) + 32-byte raw public key
      const spkiHeader = Buffer.from("302a300506032b6570032100", "hex");
      keyObj = crypto.createPublicKey({
        key: Buffer.concat([spkiHeader, rawPub]),
        format: "der",
        type: "spki",
      });
    }
    return crypto.verify(null, data, keyObj, sig);
  } catch {
    return false;
  }
}

/**
 * Validate parsed manifest schema, protocol compatibility, min_app_version, and expiry.
 */
export function validateManifest(manifest, {
  componentId = "tailscale-helper",
  supportedProtocol = SUPPORTED_HELPER_PROTOCOL,
  appVersion = getCurrentAppVersion(),
  platformKey = getPlatformArchKey(),
  forNewDownload = true,
  nowMs = Date.now(),
} = {}) {
  if (!manifest || typeof manifest !== "object") {
    return { ok: false, code: "manifest_invalid", message: mapErrorCodeToMessage("manifest_invalid") };
  }
  if (manifest.component !== componentId) {
    return { ok: false, code: "manifest_invalid", message: mapErrorCodeToMessage("manifest_invalid") };
  }
  if (Number(manifest.protocol) !== Number(supportedProtocol)) {
    return { ok: false, code: "protocol_incompatible", message: mapErrorCodeToMessage("protocol_incompatible") };
  }
  if (manifest.min_app_version && compareSemver(appVersion, String(manifest.min_app_version)) < 0) {
    return { ok: false, code: "protocol_incompatible", message: mapErrorCodeToMessage("protocol_incompatible") };
  }
  if (forNewDownload && manifest.expires_at) {
    const expMs = Date.parse(String(manifest.expires_at));
    if (Number.isFinite(expMs) && expMs < nowMs) {
      return { ok: false, code: "manifest_expired", message: mapErrorCodeToMessage("manifest_expired") };
    }
  }
  const fileEntry = manifest.files && typeof manifest.files === "object" ? manifest.files[platformKey] : null;
  if (!fileEntry || !Array.isArray(fileEntry.urls) || fileEntry.urls.length === 0 || !fileEntry.sha256) {
    return { ok: false, code: "platform_unsupported", message: mapErrorCodeToMessage("platform_unsupported") };
  }
  return { ok: true, fileEntry };
}

export async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

function sanitizeLogLine(text) {
  return String(text || "")
    .replace(/tskey-[a-zA-Z0-9_-]+/g, "[REDACTED_TSKEY]")
    .replace(/Bearer\s+[a-zA-Z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/(token|secret|password|apikey)=[^&\s]+/gi, "$1=[REDACTED]")
    .slice(0, 500);
}

const MAX_LOG_BYTES = 512 * 1024;

export class EmbeddedTailscaleManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.componentId = options.componentId || "tailscale-helper";
    this.platform = options.platform || process.platform;
    this.arch = options.arch || process.arch;
    this.componentsRoot = getComponentsRootDir(options);
    this.componentDir = path.join(this.componentsRoot, this.componentId);
    this.currentDir = path.join(this.componentDir, "current");
    this.previousDir = path.join(this.componentDir, "previous");
    this.stateDir = path.join(this.componentDir, "state");
    this.partPath = path.join(this.componentDir, "download.part");
    this.metaPath = path.join(this.componentDir, "meta.json");
    this.logPath = path.join(this.componentDir, "helper.log");

    this.binaryName = this.platform === "win32" ? `${this.componentId}.exe` : this.componentId;
    this.binaryPath = path.join(this.currentDir, this.binaryName);

    this.targetPort = Number(options.targetPort || process.env.MAC_MCP_PORT || 3847);
    this.manifestUrls = options.manifestUrls || this._defaultManifestUrls();
    this.publicKeyB64 =
      options.publicKeyB64 ||
      process.env.GC_COMPONENT_MANIFEST_PUBKEY_B64 ||
      DEFAULT_COMPONENT_MANIFEST_PUBLIC_KEY_B64;
    this.fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
    this.openExternalImpl = options.openExternalImpl || openExternal;
    this.spawnImpl = options.spawnImpl || spawn;
    this.probeBackoffMs = Array.isArray(options.probeBackoffMs)
      ? options.probeBackoffMs
      : [0, 1500, 3000, 5000, 8000, 12000];
    this.healthCheckIntervalMs = Number(options.healthCheckIntervalMs || 5 * 60 * 1000);
    this.crashBackoffMs = Array.isArray(options.crashBackoffMs)
      ? options.crashBackoffMs
      : [1000, 3000, 8000, 20000];
    this.maxCrashRetries = Number(options.maxCrashRetries ?? 4);
    this.onBeforeStart = typeof options.onBeforeStart === "function" ? options.onBeforeStart : null;
    this.appVersion = options.appVersion || getCurrentAppVersion();

    this._child = null;
    this._downloadAbort = null;
    this._probeAbort = null;
    this._healthTimer = null;
    this._restartTimer = null;
    this._stopping = false;
    this._forwardSecret = null;
    this._crashCount = 0;
    this._consecutiveHealthFailures = 0;
    this._openedAuthUrl = "";

    const meta = this._readMeta();
    const installed = this.isInstalled();
    this._state = {
      component: this.componentId,
      enabled: Boolean(meta.enabled),
      installed,
      state: installed ? "off_installed" : "off_not_installed",
      version: meta.version || null,
      hostname: meta.hostname || sanitizeDeviceHostname(),
      account: meta.account || "",
      tailnet: meta.tailnet || "",
      public_url: meta.public_url || "",
      mcp_url: meta.public_url ? `${meta.public_url.replace(/\/+$/, "")}/mcp` : "",
      auth_url: "",
      enable_url: "",
      error_code: null,
      error_message: "",
      download: null,
      update: null,
      last_probed_at: null,
      updated_at: new Date().toISOString(),
    };
  }

  _defaultManifestUrls() {
    const envUrl = String(process.env.GC_TAILSCALE_HELPER_MANIFEST_URL || "").trim();
    if (envUrl) return [envUrl];
    const repo = String(process.env.GC_COMPONENT_REPO || DEFAULT_COMPONENT_REPO).trim();
    return [
      `https://github.com/${repo}/releases/latest/download/tailscale-helper-manifest.json`,
    ];
  }

  isInstalled() {
    try {
      return fs.existsSync(this.binaryPath) && fs.statSync(this.binaryPath).isFile();
    } catch {
      return false;
    }
  }

  _readMeta() {
    try {
      return JSON.parse(fs.readFileSync(this.metaPath, "utf8")) || {};
    } catch {
      return {};
    }
  }

  _writeMeta(patch = {}) {
    fs.mkdirSync(this.componentDir, { recursive: true });
    const prev = this._readMeta();
    const next = {
      ...prev,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    const tmp = `${this.metaPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, this.metaPath);
    return next;
  }

  _appendLog(level, event, detail = "") {
    try {
      fs.mkdirSync(this.componentDir, { recursive: true });
      if (fs.existsSync(this.logPath)) {
        const st = fs.statSync(this.logPath);
        if (st.size > MAX_LOG_BYTES) {
          const tail = fs.readFileSync(this.logPath, "utf8").slice(-Math.floor(MAX_LOG_BYTES / 2));
          fs.writeFileSync(this.logPath, tail, { encoding: "utf8", mode: 0o600 });
        }
      }
      const line = `${new Date().toISOString()} [${level}] ${event}${detail ? ` ${sanitizeLogLine(detail)}` : ""}\n`;
      fs.appendFileSync(this.logPath, line, { encoding: "utf8", mode: 0o600 });
    } catch {
      // logging must never crash manager
    }
  }

  readLogs(maxLines = 80) {
    try {
      if (!fs.existsSync(this.logPath)) return [];
      const lines = fs.readFileSync(this.logPath, "utf8").trim().split("\n").filter(Boolean);
      return lines.slice(-Math.max(1, Math.min(500, Number(maxLines) || 80)));
    } catch {
      return [];
    }
  }

  _setState(patch) {
    const installed = this.isInstalled();
    this._state = {
      ...this._state,
      ...patch,
      installed,
      updated_at: new Date().toISOString(),
    };
    this.emit("status", this.getStatus());
  }

  getStatus() {
    const s = this._state;
    const installed = this.isInstalled();
    let label = STATE_LABELS[s.state] || STATE_LABELS.off_not_installed;
    if (s.state === "downloading" && s.download && Number.isFinite(s.download.percent)) {
      label = `正在下载组件 ${s.download.percent}%`;
    } else if (s.state === "error" && s.error_message) {
      label = s.error_message;
    } else if (s.state === "ready") {
      label = s.account ? `已连接 · 当前账号 ${s.account}` : "已连接";
    }
    return {
      ...s,
      installed,
      status_label: label,
      running: Boolean(this._child && !this._child.killed && this._child.exitCode === null),
      platform_key: getPlatformArchKey(this.platform, this.arch),
      log_path: this.logPath,
      admin_machines_url: TAILSCALE_ADMIN_MACHINES_URL,
      key_expiry_doc_url: TAILSCALE_KEY_EXPIRY_DOC_URL,
    };
  }

  /**
   * Fetch and cryptographically verify the signed component manifest (never downloads binary).
   */
  async fetchVerifiedManifest({ forNewDownload = true, signal = undefined } = {}) {
    const platformKey = getPlatformArchKey(this.platform, this.arch);
    let lastError = null;
    for (const url of this.manifestUrls) {
      try {
        const [manifestRes, sigRes] = await Promise.all([
          this.fetchImpl(url, { cache: "no-store", signal }),
          this.fetchImpl(`${url}.sig`, { cache: "no-store", signal }),
        ]);
        if (!manifestRes.ok || !sigRes.ok) {
          const isNotFound = manifestRes.status === 404 || sigRes.status === 404;
          lastError = {
            code: isNotFound ? "manifest_not_published" : "download_failed",
            detail: `HTTP ${manifestRes.status}/${sigRes.status}`,
          };
          continue;
        }
        const rawBytes = Buffer.from(await manifestRes.arrayBuffer());
        const sigText = (await sigRes.text()).trim();
        if (!verifyManifestSignature(rawBytes, sigText, this.publicKeyB64)) {
          this._appendLog("ERROR", "manifest_sig_failed", url);
          return { ok: false, code: "manifest_invalid", message: mapErrorCodeToMessage("manifest_invalid") };
        }
        let parsed;
        try {
          parsed = JSON.parse(rawBytes.toString("utf8"));
        } catch {
          return { ok: false, code: "manifest_invalid", message: mapErrorCodeToMessage("manifest_invalid") };
        }
        const valid = validateManifest(parsed, {
          componentId: this.componentId,
          supportedProtocol: SUPPORTED_HELPER_PROTOCOL,
          appVersion: this.appVersion,
          platformKey,
          forNewDownload,
        });
        if (!valid.ok) {
          this._appendLog("ERROR", "manifest_validation_failed", valid.code);
          return valid;
        }
        return { ok: true, manifest: parsed, fileEntry: valid.fileEntry, manifestUrl: url };
      } catch (err) {
        if (err?.name === "AbortError") {
          return { ok: false, aborted: true, code: "aborted", message: "已取消下载" };
        }
        lastError = { code: "download_failed", detail: err?.message || String(err) };
      }
    }
    this._appendLog("ERROR", "manifest_fetch_failed", lastError?.detail || "");
    const errCode = lastError?.code || "download_failed";
    const detailReason = String(lastError?.detail || "").trim().slice(0, 120);
    const baseMsg = mapErrorCodeToMessage(errCode);
    return {
      ok: false,
      code: errCode,
      detail: detailReason,
      message: detailReason && errCode === "download_failed"
        ? `内嵌组件下载失败（${detailReason}）`
        : baseMsg,
    };
  }

  /**
   * Check for component updates (manifest only — never downloads binary).
   */
  async checkUpdate() {
    const res = await this.fetchVerifiedManifest({ forNewDownload: true });
    if (!res.ok) {
      return { ok: false, code: res.code, error: res.message };
    }
    const currentVer = this._state.version || this._readMeta().version || "0.0.0";
    const latestVer = String(res.manifest.version || "");
    const available = this.isInstalled() && Boolean(latestVer) && compareSemver(latestVer, currentVer) > 0;
    const updateInfo = {
      available,
      current_version: this.isInstalled() ? currentVer : null,
      latest_version: latestVer,
      notes: String(res.manifest.notes || ""),
      released_at: res.manifest.released_at || null,
      checked_at: new Date().toISOString(),
    };
    this._setState({ update: updateInfo });
    return { ok: true, update: updateInfo };
  }

  /**
   * Download component binary with HTTP Range resume, multi-URL fallback, progress & SHA-256 verification.
   */
  async downloadAndVerify({ signal = undefined } = {}) {
    const manifestRes = await this.fetchVerifiedManifest({ forNewDownload: true, signal });
    if (!manifestRes.ok) {
      return manifestRes;
    }
    const { manifest, fileEntry } = manifestRes;
    fs.mkdirSync(this.componentDir, { recursive: true });
    const startedAt = Date.now();
    const expectedSize = Number(fileEntry.size) || 0;
    const expectedSha = String(fileEntry.sha256 || "").toLowerCase().trim();

    let downloadedOk = false;
    let lastErrDetail = "";

    for (const url of fileEntry.urls) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, code: "aborted", message: "已取消下载" };
      }
      try {
        let existingBytes = 0;
        if (fs.existsSync(this.partPath)) {
          existingBytes = fs.statSync(this.partPath).size;
          if (expectedSize > 0 && existingBytes > expectedSize) {
            fs.rmSync(this.partPath, { force: true });
            existingBytes = 0;
          }
        }

        // If already complete on disk, skip straight to verification
        if (expectedSize > 0 && existingBytes === expectedSize) {
          downloadedOk = true;
          break;
        }

        const headers = {};
        if (existingBytes > 0) {
          headers.Range = `bytes=${existingBytes}-`;
        }
        const resp = await this.fetchImpl(url, { headers, cache: "no-store", signal });
        if (!resp.ok && resp.status !== 206) {
          if (resp.status === 416 && existingBytes > 0) {
            fs.rmSync(this.partPath, { force: true });
          }
          lastErrDetail = `HTTP ${resp.status} from ${url}`;
          continue;
        }

        const isResumed = resp.status === 206 && existingBytes > 0;
        let received = isResumed ? existingBytes : 0;
        const contentLen = Number(resp.headers.get("content-length") || 0);
        const totalBytes = expectedSize || (isResumed ? existingBytes + contentLen : contentLen);

        const writeFlags = isResumed ? "a" : "w";
        const fileStream = fs.createWriteStream(this.partPath, { flags: writeFlags, mode: 0o600 });

        let lastEmit = 0;
        const emitProgress = (force = false) => {
          const now = Date.now();
          if (!force && now - lastEmit < 120) return;
          lastEmit = now;
          const pct = totalBytes > 0 ? Math.min(99, Math.floor((received / totalBytes) * 100)) : 0;
          this._setState({
            state: "downloading",
            download: {
              percent: pct,
              downloaded_bytes: received,
              total_bytes: totalBytes,
              elapsed_ms: now - startedAt,
              resumed: isResumed,
            },
          });
        };
        emitProgress(true);

        try {
          if (resp.body && typeof resp.body.getReader === "function") {
            const reader = resp.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.length) {
                received += value.length;
                if (!fileStream.write(Buffer.from(value))) {
                  await new Promise((r) => fileStream.once("drain", r));
                }
                emitProgress(false);
              }
            }
          } else {
            const buf = Buffer.from(await resp.arrayBuffer());
            received += buf.length;
            fileStream.write(buf);
            emitProgress(true);
          }
          await new Promise((resolve, reject) => {
            fileStream.end((err) => (err ? reject(err) : resolve()));
          });
        } catch (streamErr) {
          try { fileStream.destroy(); } catch {}
          if (streamErr?.name === "AbortError" || signal?.aborted) {
            return { ok: false, aborted: true, code: "aborted", message: "已取消下载" };
          }
          lastErrDetail = streamErr?.message || String(streamErr);
          continue;
        }

        downloadedOk = true;
        break;
      } catch (err) {
        if (err?.name === "AbortError" || signal?.aborted) {
          return { ok: false, aborted: true, code: "aborted", message: "已取消下载" };
        }
        lastErrDetail = err?.message || String(err);
      }
    }

    if (!downloadedOk) {
      this._appendLog("ERROR", "download_failed", lastErrDetail);
      const detailReason = String(lastErrDetail || "").trim().slice(0, 120);
      return {
        ok: false,
        code: "download_failed",
        detail: detailReason,
        message: detailReason
          ? `内嵌组件下载失败（${detailReason}）`
          : mapErrorCodeToMessage("download_failed"),
      };
    }

    // Verification phase
    this._setState({ state: "verifying", download: null });
    const actualSha = (await sha256File(this.partPath)).toLowerCase();
    if (actualSha !== expectedSha) {
      fs.rmSync(this.partPath, { force: true });
      this._appendLog("ERROR", "checksum_mismatch", `expected=${expectedSha.slice(0, 12)} actual=${actualSha.slice(0, 12)}`);
      return { ok: false, code: "checksum_mismatch", message: mapErrorCodeToMessage("checksum_mismatch") };
    }

    // Promote current -> previous, part -> current
    fs.mkdirSync(this.currentDir, { recursive: true });
    if (fs.existsSync(this.binaryPath)) {
      fs.rmSync(this.previousDir, { recursive: true, force: true });
      fs.mkdirSync(this.previousDir, { recursive: true });
      fs.renameSync(this.binaryPath, path.join(this.previousDir, this.binaryName));
    }
    fs.renameSync(this.partPath, this.binaryPath);
    if (this.platform !== "win32") {
      fs.chmodSync(this.binaryPath, 0o755);
    }

    const version = String(manifest.version || "1.0.0");
    this._writeMeta({
      version,
      protocol: Number(manifest.protocol || SUPPORTED_HELPER_PROTOCOL),
      installed_at: new Date().toISOString(),
    });
    this._appendLog("INFO", "component_installed", `version=${version} sha256=${actualSha.slice(0, 12)}`);
    this._setState({ version, update: null });
    return { ok: true, version };
  }

  /**
   * Turn ON the embedded Tailscale switch.
   */
  async turnOn({ targetPort = this.targetPort } = {}) {
    if (Number.isFinite(Number(targetPort)) && Number(targetPort) > 0) {
      this.targetPort = Number(targetPort);
    }
    // Safety invariant: panel port 3848 is NEVER forwarded.
    if (this.targetPort === 3848) {
      throw new Error("Safety invariant: panel port 3848 must never be forwarded");
    }

    // Already running & ready?
    if (this._child && this._state.enabled && (this._state.state === "ready" || this._state.state === "probing")) {
      return this.getStatus();
    }

    if (this.onBeforeStart) {
      await this.onBeforeStart();
    }

    this._stopping = false;
    this._crashCount = 0;
    this._consecutiveHealthFailures = 0;
    this._openedAuthUrl = "";
    this._writeMeta({ enabled: true });
    this._setState({
      enabled: true,
      error_code: null,
      error_message: "",
      auth_url: "",
      enable_url: "",
    });

    if (!this.isInstalled()) {
      this._downloadAbort = new AbortController();
      const dl = await this.downloadAndVerify({ signal: this._downloadAbort.signal });
      this._downloadAbort = null;
      if (!dl.ok) {
        if (dl.aborted) {
          this._writeMeta({ enabled: false });
          this._setState({
            enabled: false,
            state: this.isInstalled() ? "off_installed" : "off_not_installed",
            download: null,
          });
          return this.getStatus();
        }
        this._writeMeta({ enabled: false });
        this._setState({
          enabled: false,
          state: "error",
          error_code: dl.code,
          error_message: dl.message,
          download: null,
        });
        return this.getStatus();
      }
    }

    await this._spawnHelper();
    return this.getStatus();
  }

  /**
   * Cancel an in-progress download.
   */
  cancelDownload() {
    if (this._downloadAbort) {
      this._downloadAbort.abort();
      this._downloadAbort = null;
      this._appendLog("INFO", "download_cancelled");
    }
    this._writeMeta({ enabled: false });
    this._setState({
      enabled: false,
      state: this.isInstalled() ? "off_installed" : "off_not_installed",
      download: null,
    });
    return this.getStatus();
  }

  /**
   * Turn OFF the switch: immediately stop helper, keep binary & login state.
   */
  async turnOff() {
    this._stopping = true;
    this._clearTimers();
    if (this._downloadAbort) {
      this._downloadAbort.abort();
      this._downloadAbort = null;
    }
    if (this._probeAbort) {
      this._probeAbort.abort();
      this._probeAbort = null;
    }
    await this._killHelper();
    this._clearForwardSecret();
    this._writeMeta({ enabled: false });
    this._appendLog("INFO", "turned_off");
    this._setState({
      enabled: false,
      state: this.isInstalled() ? "off_installed" : "off_not_installed",
      auth_url: "",
      enable_url: "",
      error_code: null,
      error_message: "",
      download: null,
    });
    return this.getStatus();
  }

  /**
   * Switch Tailscale account: stop helper, wipe state/ & account metadata, keep binary, restart login.
   */
  async switchAccount() {
    const wasEnabled = this._state.enabled;
    await this.turnOff();
    fs.rmSync(this.stateDir, { recursive: true, force: true });
    this._writeMeta({
      account: "",
      tailnet: "",
      public_url: "",
    });
    this._appendLog("INFO", "account_switched");
    this._setState({
      account: "",
      tailnet: "",
      public_url: "",
      mcp_url: "",
    });
    if (wasEnabled && this.isInstalled()) {
      await this.turnOn();
    }
    return {
      ...this.getStatus(),
      old_device_hint: "如需清理旧设备，请在 Tailscale 设备后台手动移除。",
      admin_machines_url: TAILSCALE_ADMIN_MACHINES_URL,
    };
  }

  /**
   * Logout and completely delete component binary, state, and metadata.
   */
  async logoutAndRemove() {
    await this.turnOff();
    fs.rmSync(this.componentDir, { recursive: true, force: true });
    this._setState({
      enabled: false,
      installed: false,
      state: "off_not_installed",
      version: null,
      account: "",
      tailnet: "",
      public_url: "",
      mcp_url: "",
      auth_url: "",
      enable_url: "",
      error_code: null,
      error_message: "",
      download: null,
      update: null,
    });
    return this.getStatus();
  }

  /**
   * Download & apply component update, preserving previous version for rollback.
   */
  async applyUpdate() {
    const wasEnabled = this._state.enabled;
    if (wasEnabled) {
      await this._killHelper();
      this._clearTimers();
    }
    this._downloadAbort = new AbortController();
    const dl = await this.downloadAndVerify({ signal: this._downloadAbort.signal });
    this._downloadAbort = null;
    if (!dl.ok) {
      this._setState({
        state: "error",
        error_code: dl.code,
        error_message: dl.message,
      });
      return { ok: false, status: this.getStatus(), error: dl.message };
    }
    if (wasEnabled) {
      await this._spawnHelper();
    } else {
      this._setState({ state: "off_installed" });
    }
    return { ok: true, status: this.getStatus() };
  }

  /**
   * Rollback to previous/ binary if present.
   */
  async rollback() {
    const prevBin = path.join(this.previousDir, this.binaryName);
    if (!fs.existsSync(prevBin)) {
      return { ok: false, error: "没有可回滚的上一版本组件" };
    }
    const wasEnabled = this._state.enabled;
    if (wasEnabled) {
      await this._killHelper();
      this._clearTimers();
    }
    fs.mkdirSync(this.currentDir, { recursive: true });
    fs.rmSync(this.binaryPath, { force: true });
    fs.renameSync(prevBin, this.binaryPath);
    if (this.platform !== "win32") {
      fs.chmodSync(this.binaryPath, 0o755);
    }
    this._appendLog("INFO", "component_rolled_back");
    if (wasEnabled) {
      await this._spawnHelper();
    } else {
      this._setState({ state: "off_installed" });
    }
    return { ok: true, status: this.getStatus() };
  }

  /**
   * Restore on app startup ONLY if switch was ON and binary is already installed.
   * Never downloads when switch is OFF.
   */
  async restoreOnStartup() {
    const meta = this._readMeta();
    if (!meta.enabled || !this.isInstalled()) {
      return false;
    }
    this._appendLog("INFO", "restore_on_startup");
    await this.turnOn();
    return true;
  }

  async shutdown() {
    this._stopping = true;
    this._clearTimers();
    if (this._downloadAbort) {
      this._downloadAbort.abort();
      this._downloadAbort = null;
    }
    if (this._probeAbort) {
      this._probeAbort.abort();
      this._probeAbort = null;
    }
    await this._killHelper();
    this._clearForwardSecret();
  }

  async openActionUrl(kind = "login") {
    const url = kind === "funnel" ? this._state.enable_url : this._state.auth_url;
    if (!url) return { ok: false, error: "当前没有可打开的链接" };
    try {
      await this.openExternalImpl(url);
      return { ok: true, url };
    } catch (err) {
      return { ok: false, error: err?.message || String(err), url };
    }
  }

  _clearTimers() {
    if (this._healthTimer) {
      clearInterval(this._healthTimer);
      this._healthTimer = null;
    }
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
  }

  _clearForwardSecret() {
    this._forwardSecret = null;
    setTrustedForwardSecret(null);
  }

  async _spawnHelper() {
    await this._killHelper();
    this._clearTimers();

    fs.mkdirSync(this.stateDir, { recursive: true });
    if (this.platform !== "win32") {
      try { fs.chmodSync(this.stateDir, 0o700); } catch {}
    }

    const hostname = this._state.hostname || sanitizeDeviceHostname();
    const secret = crypto.randomBytes(32).toString("hex");
    this._forwardSecret = secret;
    setTrustedForwardSecret(secret);

    const args = [
      `--target-port=${this.targetPort}`,
      `--state-dir=${this.stateDir}`,
      `--hostname=${hostname}`,
    ];
    const env = {
      ...process.env,
      GC_TARGET_PORT: String(this.targetPort),
      GC_STATE_DIR: this.stateDir,
      GC_HOSTNAME: hostname,
      GC_FORWARD_SECRET: secret,
    };

    this._setState({ state: "starting", error_code: null, error_message: "" });
    this._appendLog("INFO", "helper_spawning", `port=${this.targetPort} hostname=${hostname}`);

    let child;
    try {
      child = this.spawnImpl(this.binaryPath, args, {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      const code = err?.code === "EACCES" || err?.code === "EPERM" ? "blocked_by_security" : "helper_crashed";
      this._appendLog("ERROR", "helper_spawn_failed", err?.message || String(err));
      this._setState({
        state: "error",
        error_code: code,
        error_message: mapErrorCodeToMessage(code),
      });
      return;
    }

    this._child = child;

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout });
      rl.on("line", (line) => this._handleHelperLine(line));
    }
    if (child.stderr) {
      const rlErr = readline.createInterface({ input: child.stderr });
      rlErr.on("line", (line) => {
        if (line.trim()) this._appendLog("STDERR", "helper", line);
      });
    }

    child.on("error", (err) => {
      const code = err?.code === "EACCES" || err?.code === "EPERM" ? "blocked_by_security" : "helper_crashed";
      this._appendLog("ERROR", "helper_process_error", err?.message || String(err));
      if (!this._stopping && this._state.enabled) {
        this._setState({
          state: "error",
          error_code: code,
          error_message: mapErrorCodeToMessage(code),
        });
      }
    });

    child.on("exit", (exitCode, signal) => {
      if (this._child === child) {
        this._child = null;
      }
      this._appendLog("INFO", "helper_exited", `code=${exitCode} signal=${signal || ""}`);
      if (this._stopping || !this._state.enabled) {
        return;
      }
      this._scheduleCrashRecovery();
    });
  }

  _scheduleCrashRecovery() {
    this._clearTimers();
    if (this._probeAbort) {
      this._probeAbort.abort();
      this._probeAbort = null;
    }
    if (this._crashCount >= this.maxCrashRetries) {
      this._appendLog("ERROR", "helper_crash_limit_reached", `retries=${this._crashCount}`);
      this._setState({
        state: "error",
        error_code: "helper_crashed",
        error_message: "组件多次异常退出，请重试或查看诊断日志",
      });
      return;
    }
    const delay = this.crashBackoffMs[Math.min(this._crashCount, this.crashBackoffMs.length - 1)] || 5000;
    this._crashCount += 1;
    this._setState({
      state: "recovering",
      error_code: "helper_crashed",
      error_message: mapErrorCodeToMessage("helper_crashed"),
    });
    this._restartTimer = setTimeout(() => {
      this._restartTimer = null;
      if (!this._stopping && this._state.enabled) {
        this._spawnHelper().catch(() => {});
      }
    }, delay);
    this._restartTimer.unref?.();
  }

  _handleHelperLine(rawLine) {
    const line = String(rawLine || "").trim();
    if (!line) return;
    let evt;
    try {
      evt = JSON.parse(line);
    } catch {
      this._appendLog("INFO", "helper_stdout", line);
      return;
    }
    if (!evt || typeof evt !== "object" || !evt.type) return;

    this._appendLog("EVENT", evt.type, evt.code || evt.tailnet || evt.version || "");

    switch (evt.type) {
      case "starting":
        this._setState({
          state: "starting",
          version: evt.version || this._state.version,
        });
        break;

      case "waiting_login": {
        const authUrl = String(evt.auth_url || "").trim();
        this._setState({
          state: "waiting_login",
          auth_url: authUrl,
          enable_url: "",
          error_code: null,
          error_message: "",
        });
        // Open browser automatically once per auth_url; never spam
        if (authUrl && authUrl !== this._openedAuthUrl) {
          this._openedAuthUrl = authUrl;
          Promise.resolve(this.openExternalImpl(authUrl)).catch(() => {});
        }
        break;
      }

      case "waiting_funnel_enable": {
        const enableUrl = String(evt.enable_url || "").trim();
        this._setState({
          state: "waiting_funnel_enable",
          enable_url: enableUrl,
          error_code: "funnel_not_enabled",
          error_message: mapErrorCodeToMessage("funnel_not_enabled"),
        });
        break;
      }

      case "ready": {
        const publicUrl = String(evt.url || "").trim().replace(/\/+$/, "");
        const hostname = String(evt.hostname || this._state.hostname || "").trim();
        const tailnet = String(evt.tailnet || "").trim();
        const account = String(evt.account || "").trim();
        this._crashCount = 0;
        this._writeMeta({
          hostname,
          tailnet,
          account,
          public_url: publicUrl,
        });
        // Enter probing state — never report ready until public probe succeeds!
        this._setState({
          state: "probing",
          public_url: publicUrl,
          mcp_url: publicUrl ? `${publicUrl}/mcp` : "",
          hostname,
          tailnet,
          account,
          auth_url: "",
          enable_url: "",
          error_code: null,
          error_message: "",
        });
        this._startInitialProbe(publicUrl);
        break;
      }

      case "error": {
        const code = String(evt.code || "unknown_error").trim();
        const msg = mapErrorCodeToMessage(code);
        if (evt.detail) {
          this._appendLog("ERROR", `helper_error:${code}`, evt.detail);
        }
        this._setState({
          state: "error",
          error_code: code,
          error_message: msg,
        });
        break;
      }

      case "stopped":
        if (this._stopping || !this._state.enabled) {
          this._setState({
            state: this.isInstalled() ? "off_installed" : "off_not_installed",
          });
        }
        break;

      default:
        break;
    }
  }

  async _probePublicUrlOnce(publicUrl, signal) {
    if (!publicUrl) return false;
    const nonce = crypto.randomBytes(6).toString("hex");
    const probeUrl = `${publicUrl.replace(/\/+$/, "")}/health?_probe=${nonce}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const onParentAbort = () => ctrl.abort();
    signal?.addEventListener?.("abort", onParentAbort, { once: true });
    try {
      const resp = await this.fetchImpl(probeUrl, {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal,
      });
      if (!resp.ok) return false;
      const body = await resp.json().catch(() => null);
      return Boolean(body && body.ok === true);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onParentAbort);
    }
  }

  async _startInitialProbe(publicUrl) {
    if (this._probeAbort) {
      this._probeAbort.abort();
    }
    const abort = new AbortController();
    this._probeAbort = abort;

    for (let i = 0; i < this.probeBackoffMs.length; i += 1) {
      if (abort.signal.aborted || this._stopping || !this._state.enabled) return;
      const waitMs = this.probeBackoffMs[i];
      if (waitMs > 0) {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, waitMs);
          abort.signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
        });
      }
      if (abort.signal.aborted || this._stopping || !this._state.enabled) return;
      const ok = await this._probePublicUrlOnce(publicUrl, abort.signal);
      if (ok) {
        this._consecutiveHealthFailures = 0;
        this._appendLog("INFO", "probe_ready", publicUrl);
        this._setState({
          state: "ready",
          error_code: null,
          error_message: "",
          last_probed_at: new Date().toISOString(),
        });
        this._startPeriodicHealthCheck(publicUrl);
        return;
      }
      this._appendLog("WARN", "probe_warmup_retry", `attempt=${i + 1}`);
    }

    if (!abort.signal.aborted && !this._stopping && this._state.enabled) {
      this._appendLog("ERROR", "probe_failed", publicUrl);
      this._setState({
        state: "error",
        error_code: "probe_failed",
        error_message: mapErrorCodeToMessage("probe_failed"),
      });
    }
  }

  _startPeriodicHealthCheck(publicUrl) {
    if (this._healthTimer) clearInterval(this._healthTimer);
    if (!Number.isFinite(this.healthCheckIntervalMs) || this.healthCheckIntervalMs <= 0) return;
    this._healthTimer = setInterval(async () => {
      if (this._stopping || !this._state.enabled) return;
      const ok = await this._probePublicUrlOnce(publicUrl);
      if (ok) {
        const wasDegraded = this._state.state === "degraded";
        this._consecutiveHealthFailures = 0;
        if (wasDegraded) {
          this._appendLog("INFO", "health_recovered", publicUrl);
          this._setState({
            state: "ready",
            error_code: null,
            error_message: "",
            last_probed_at: new Date().toISOString(),
          });
        } else {
          this._state.last_probed_at = new Date().toISOString();
        }
      } else {
        this._consecutiveHealthFailures += 1;
        this._appendLog("WARN", "health_probe_failed", `count=${this._consecutiveHealthFailures}`);
        if (this._consecutiveHealthFailures >= 2 && this._state.state === "ready") {
          this._setState({
            state: "degraded",
            error_code: "probe_failed",
            error_message: "连接异常，正在恢复",
          });
        }
      }
    }, this.healthCheckIntervalMs);
    this._healthTimer.unref?.();
  }

  async _killHelper() {
    const child = this._child;
    if (!child) return;
    this._child = null;
    if (child.exitCode !== null || child.killed) return;
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const forceKill = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
        done();
      }, 2500);
      forceKill.unref?.();
      child.once("exit", () => {
        clearTimeout(forceKill);
        done();
      });
      try {
        child.kill("SIGTERM");
      } catch {
        clearTimeout(forceKill);
        done();
      }
    });
  }
}

let _singletonManager = null;

export function getEmbeddedTailscaleManager(options = {}) {
  if (!_singletonManager) {
    _singletonManager = new EmbeddedTailscaleManager(options);
  }
  return _singletonManager;
}

export function resetEmbeddedTailscaleManagerForTests() {
  _singletonManager = null;
}
