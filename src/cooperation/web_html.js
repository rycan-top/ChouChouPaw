// Cooperation Panel HTML renderer (P1-2 split).
// Markup/style/client-script live in sibling modules; this file only
// assembles them. Output must stay byte-identical to the pre-split version.
import { COOPERATION_STYLE } from "./web_html_style.js";
import { renderCooperationBody } from "./web_html_body.js";
import { COMPOSER_STATE_CLIENT_SCRIPT } from "./composer_state.js";
import { HANDOFF_CAPSULE_CLIENT_SCRIPT } from "./handoff_capsule.js";
import { CLIENT_SCRIPT_PART as CLIENT_CORE } from "./web_client_core.js";
import { CLIENT_SCRIPT_PART as CLIENT_SEND } from "./web_client_send.js";
import { CLIENT_SCRIPT_PART as CLIENT_SETTINGS } from "./web_client_settings.js";
import { CLIENT_SCRIPT_PART as CLIENT_PROVIDERS } from "./web_client_providers.js";

export function renderCooperationHtml(token) {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-style="song" data-theme="light">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>ChouChouPaw · 本地协作面板</title>
<link rel="icon" type="image/svg+xml" href="/cooperation/hud/assets/chouchoupaw-icon.svg" />
<script>
(() => {
  try {
    const p = new URLSearchParams(location.search);
    const s = p.get("style") || localStorage.getItem("chouchoupaw_style_v1") || "song";
    const tMode = p.get("theme") || localStorage.getItem("chouchoupaw_theme_mode_v1") || localStorage.getItem("chouchoupaw_theme_ink_v2") || "light";
    const t = tMode === "system"
      ? (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : (tMode === "dark" ? "dark" : "light");
    const l = p.get("lang") || localStorage.getItem("chouchoupaw_lang_v1") || "zh";
    const normLang = String(l).toLowerCase().startsWith("en") ? "en" : "zh";
    document.documentElement.setAttribute("data-style", s === "ink" ? "ink" : "song");
    document.documentElement.setAttribute("data-theme", t);
    document.documentElement.setAttribute("data-theme-mode", tMode === "system" ? "system" : t);
    document.documentElement.setAttribute("data-lang", normLang);
    document.documentElement.lang = normLang === "en" ? "en" : "zh-CN";
    const accent = localStorage.getItem("chouchoupaw_accent_v1") || "default";
    if (accent && accent !== "default") document.documentElement.setAttribute("data-accent", accent);
    const fs = localStorage.getItem("chouchoupaw_font_scale_v1") || "100";
    if (fs && fs !== "100") document.documentElement.style.setProperty("--ui-font-scale", String(Number(fs) / 100));
  } catch {}
})();
</script>
<link rel="manifest" href="/cooperation/manifest.webmanifest" />
<link rel="stylesheet" href="/cooperation/vendor/katex.min.css" />
<link rel="stylesheet" href="/cooperation/hud/hud.css" />
<style>
${COOPERATION_STYLE}
</style>
</head>
${renderCooperationBody()}
<script>window.__COOPERATION_TOKEN__ = ${JSON.stringify(token)};</script>
<script src="/cooperation/vendor/marked.min.js" onerror="window.__OFFLINE_CDN__=true"></script>
<script src="/cooperation/vendor/katex.min.js" onerror="window.__OFFLINE_CDN__=true"></script>
<script src="/cooperation/vendor/html2canvas.min.js" onerror="window.__OFFLINE_CDN__=true"></script>
<script>
${COMPOSER_STATE_CLIENT_SCRIPT}
${HANDOFF_CAPSULE_CLIENT_SCRIPT}
${CLIENT_CORE}
${CLIENT_SEND}
${CLIENT_PROVIDERS}
${CLIENT_SETTINGS}
</script>
<script src="/cooperation/hud/hud.js"></script>
<script src="/cooperation/hud/news.js"></script>
<script src="/cooperation/hud/ops.js"></script>
<script src="/cooperation/hud/hosts.js"></script>
<script src="/cooperation/hud/mobile_connect.js"></script>
<script src="/cooperation/hud/sidebar_settings.js"></script>
<script src="/cooperation/hud/i18n.js"></script>
</body>
</html>`;
}
