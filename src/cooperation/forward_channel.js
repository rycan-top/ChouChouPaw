// Unified forward channel: research delegation and queue tasks share ONE
// default channel setting (research_default_target: auto | gemini_web | gemini_app).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function isGeminiAppInstalled() {
  if (process.env.GEMINI_COOPERATION_GEMINI_APP_INSTALLED === "1") return true;
  if (process.env.GEMINI_COOPERATION_GEMINI_APP_INSTALLED === "0") return false;
  try {
    if (process.platform === "darwin") {
      return fs.existsSync("/Applications/Gemini.app")
        || fs.existsSync(path.join(os.homedir(), "Applications", "Gemini.app"))
        || fs.existsSync("/Applications/Google Gemini.app")
        || fs.existsSync(path.join(os.homedir(), "Applications", "Google Gemini.app"));
    }
    if (process.platform === "win32") {
      const local = process.env.LOCALAPPDATA || "";
      const progFiles = process.env.ProgramFiles || "";
      return (Boolean(local) && (fs.existsSync(path.join(local, "Programs", "Gemini", "Gemini.exe"))
        || fs.existsSync(path.join(local, "Gemini", "Gemini.exe"))))
        || (Boolean(progFiles) && fs.existsSync(path.join(progFiles, "Gemini", "Gemini.exe")));
    }
  } catch {}
  return false;
}

// Queue auto-forward master switch. New key queue_auto_forward;
// migrates legacy auto_deliver_gemini_app when the new key is unset.
export function isQueueAutoForwardOn(getSetting) {
  const v = getSetting("queue_auto_forward", "");
  if (v === "1" || v === "0") return v === "1";
  return getSetting("auto_deliver_gemini_app", "1") !== "0";
}

export function getDefaultForwardTarget(getSetting) {
  const val = String(getSetting("research_default_target", "auto") || "auto").trim();
  return val === "gemini_web" || val === "gemini_app" ? val : "auto";
}

// Resolve effective channel for a queue task.
// explicit: item.target_channel ("web" | "app" | "") wins over the default.
// Returns { channel: "web"|"app", target, fallback: ""|"app_not_installed" }
export function resolveQueueForwardChannel({ explicit = "", getSetting, installed = isGeminiAppInstalled() } = {}) {
  const target = getDefaultForwardTarget(getSetting);
  if (explicit === "web" || explicit === "app") {
    if (explicit === "app" && !installed) return { channel: "web", target, fallback: "app_not_installed" };
    return { channel: explicit, target, fallback: "" };
  }
  if (target === "gemini_web") return { channel: "web", target, fallback: "" };
  if (target === "gemini_app") {
    return installed
      ? { channel: "app", target, fallback: "" }
      : { channel: "web", target, fallback: "app_not_installed" };
  }
  // auto: desktop app when installed, otherwise web
  return { channel: installed ? "app" : "web", target, fallback: "" };
}
