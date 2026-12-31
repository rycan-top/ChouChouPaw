// Cooperation Panel inline stylesheet (extracted from web_html.js, P1-2).
export const COOPERATION_STYLE = `  :root {
    color-scheme: dark light;
    /* ===== 纯黑深色（去蓝偏与褐偏，纯中性黑底 + 矿物五色） ===== */
    --bg: #000000;
    --panel: #121212;
    --panel-solid: #121212;
    --panel-2: #1C1C1C;
    --panel-hover: #262626;
    --seg-track: transparent;
    --seg-active: #242424;
    --border: rgba(255, 255, 255, 0.09);
    --border-strong: rgba(255, 255, 255, 0.16);
    --inner-glow: none;
    --card-glaze: none;
    --text: #F5F5F5;
    --muted: #A3A3A3;
    --tertiary: #737373;
    --ink-solid: #F5F5F5;
    --ink-on: #000000;
    --seal: #E06C65;
    --seal-soft: rgba(224, 108, 101, 0.14);
    --seal-border: rgba(224, 108, 101, 0.42);
    --accent: #60A5FA;
    --accent-soft: rgba(96, 165, 250, 0.14);
    --accent-border: rgba(96, 165, 250, 0.36);
    --accent-2: #A78BFA;
    --ok: #60A5FA;
    --ok-soft: rgba(96, 165, 250, 0.14);
    --ok-border: rgba(96, 165, 250, 0.34);
    --warn: #A78BFA;
    --warn-soft: rgba(167, 139, 250, 0.14);
    --warn-border: rgba(167, 139, 250, 0.36);
    --danger: #E06C65;
    --danger-soft: rgba(224, 108, 101, 0.14);
    --danger-border: rgba(224, 108, 101, 0.42);
    /* 额度专用深色蓝紫体系（纯黑底无黄无绿：蓝 / 亮蓝 / 紫 / 深紫 / 朱红） */
    --q-track: rgba(255, 255, 255, 0.13);
    --q-ok: #60A5FA;
    --q-ok-grad: linear-gradient(90deg, #3B82F6, #60A5FA);
    --q-ok-glow: none;
    --q-purple: #A78BFA;
    --q-purple-grad: linear-gradient(90deg, #8B5CF6, #A78BFA);
    --q-purple-glow: none;
    --q-green: #3B82F6;
    --q-green-grad: linear-gradient(90deg, #2563EB, #60A5FA);
    --q-green-glow: none;
    --q-warn: #8B5CF6;
    --q-warn-grad: linear-gradient(90deg, #6D28D9, #A78BFA);
    --q-warn-glow: none;
    --q-danger: #E06C65;
    --q-danger-grad: linear-gradient(90deg, #C8524B, #EB847E);
    --q-danger-glow: none;
    --q-danger-track: rgba(200, 40, 43, 0.22);
    --q-danger-border: rgba(240, 82, 85, 0.48);
    --src-official: #F3F4F6;
    --src-github: #C6C4BD;
    --src-paper: #D8D5CD;
    --src-forum: #A8A69E;
    --src-media: #C8282B;
    --font-body: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif;
    --font-title: "Songti SC", "STSong", "Noto Serif SC", serif;
    --font-brand: "Kaiti SC", "STKaiti", "Songti SC", serif;
    --r-sm: 2px;
    --r-md: 6px;
    --r-lg: 10px;
    --radius: 10px;
    --fs-xs: 11px;
    --fs-sm: 12px;
    --fs-md: 13px;
    --fs-lg: 15px;
    --fs-xl: 18px;
    --header-bg: rgba(0, 0, 0, 0.90);
    --code-bg: #141414;
    --preview-sub: rgba(243, 244, 246, 0.86);
    --shadow: 0 2px 10px rgba(0, 0, 0, 0.36);
    --shadow-lg: 0 16px 40px rgba(0, 0, 0, 0.56);
    --focus-ring: 0 0 0 2.5px rgba(96, 165, 250, 0.34);
    --ink-painting: url("/cooperation/hud/assets/ink-bg-dark.jpg");
    --ink-art-op: 0.44;
    --ink-veil: linear-gradient(90deg, rgba(0, 0, 0, 0.30) 0%, rgba(0, 0, 0, 0.78) 12%, rgba(0, 0, 0, 0.88) 24%, rgba(0, 0, 0, 0.88) 76%, rgba(0, 0, 0, 0.78) 88%, rgba(0, 0, 0, 0.30) 100%);
    --feibai-h: linear-gradient(90deg, transparent, rgba(243, 244, 246, 0.28) 16%, rgba(243, 244, 246, 0.75) 50%, rgba(243, 244, 246, 0.24) 84%, transparent);
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
    /* Aliases (resolve per-theme at use site). These were referenced but
       never defined, leaving popovers transparent over the background art. */
    --bg-elevated: var(--panel-solid);
    --bg-card: var(--panel-2);
    --text-dim: var(--muted);
  }
  :root[data-theme="light"] {
    /* ===== 极简纯白微灰（Magpie 风格，无偏黄无宣纸） ===== */
    --bg: #F5F6F8;
    --panel: #FFFFFF;
    --panel-solid: #FFFFFF;
    --panel-2: #EEF0F3;
    --panel-hover: #E5E7EB;
    --seg-track: transparent;
    --seg-active: #FFFFFF;
    --border: rgba(15, 23, 42, 0.09);
    --border-strong: rgba(15, 23, 42, 0.16);
    --inner-glow: none;
    --card-glaze: none;
    --text: #111827;
    --muted: #4B5563;
    --tertiary: #6B7280;
    --ink-solid: #111827;
    --ink-on: #FFFFFF;
    --seal: #C81E1E;
    --seal-soft: rgba(200, 30, 30, 0.08);
    --seal-border: rgba(200, 30, 30, 0.34);
    --accent: #4F46E5;
    --accent-soft: rgba(79, 70, 229, 0.09);
    --accent-border: rgba(79, 70, 229, 0.28);
    --accent-2: #374151;
    --ok: #15803D;
    --ok-soft: rgba(21, 128, 61, 0.08);
    --ok-border: rgba(21, 128, 61, 0.28);
    --warn: #7C3AED;
    --warn-soft: rgba(124, 58, 237, 0.09);
    --warn-border: rgba(124, 58, 237, 0.28);
    --danger: #DC2626;
    --danger-soft: rgba(220, 38, 38, 0.08);
    --danger-border: rgba(220, 38, 38, 0.34);
    /* 额度语义色（冷中性无偏黄：蓝 / 紫 / 绿 / 靛紫 / 红） */
    --q-track: rgba(15, 23, 42, 0.08);
    --q-ok: #2563EB;
    --q-ok-grad: linear-gradient(90deg, #2563EB, #3B82F6);
    --q-ok-glow: none;
    --q-purple: #7C3AED;
    --q-purple-grad: linear-gradient(90deg, #6D28D9, #8B5CF6);
    --q-purple-glow: none;
    --q-green: #16A34A;
    --q-green-grad: linear-gradient(90deg, #15803D, #22C55E);
    --q-green-glow: none;
    --q-warn: #6D28D9;
    --q-warn-grad: linear-gradient(90deg, #5B21B6, #7C3AED);
    --q-warn-glow: none;
    --q-danger: #DC2626;
    --q-danger-grad: linear-gradient(90deg, #DC2626, #EF4444);
    --q-danger-glow: none;
    --q-danger-track: rgba(220, 38, 38, 0.14);
    --q-danger-border: rgba(220, 38, 38, 0.40);
    --src-official: #111827;
    --src-github: #374151;
    --src-paper: #1F2937;
    --src-forum: #4B5563;
    --src-media: #DC2626;
    --header-bg: rgba(245, 246, 248, 0.94);
    --code-bg: #F3F4F6;
    --preview-sub: rgba(17, 24, 39, 0.86);
    --shadow: 0 1px 4px rgba(15, 23, 42, 0.05);
    --shadow-lg: 0 12px 32px rgba(15, 23, 42, 0.12);
    --focus-ring: 0 0 0 2.5px rgba(79, 70, 229, 0.25);
    --ink-painting: url("/cooperation/hud/assets/ink-bg-light.jpg");
    --ink-art-op: 0.42;
    --ink-veil: linear-gradient(90deg, rgba(245, 246, 248, 0.24) 0%, rgba(245, 246, 248, 0.78) 12%, rgba(245, 246, 248, 0.90) 24%, rgba(245, 246, 248, 0.90) 76%, rgba(245, 246, 248, 0.78) 88%, rgba(245, 246, 248, 0.24) 100%);
    --feibai-h: linear-gradient(90deg, transparent, rgba(15, 23, 42, 0.14) 20%, rgba(15, 23, 42, 0.24) 50%, rgba(15, 23, 42, 0.14) 80%, transparent);
  }
  :root[data-style="song"] {
    /* ===== 宋韵暗色（纯中性黑底 + 描金点缀 + 矿物五色） ===== */
    --bg: #000000;
    --panel: #121212;
    --panel-solid: #121212;
    --panel-2: #1C1C1C;
    --panel-hover: #262626;
    --seg-active: #242424;
    --border: rgba(255, 255, 255, 0.09);
    --border-strong: rgba(255, 255, 255, 0.16);
    --card-glaze: none;
    --text: #F5F5F5;
    --muted: #A3A3A3;
    --tertiary: #737373;
    --ink-solid: #F5F5F5;
    --ink-on: #000000;
    --seal: #E06C65;
    --seal-soft: rgba(224, 108, 101, 0.14);
    --seal-border: rgba(224, 108, 101, 0.42);
    --accent: #60A5FA;
    --accent-soft: rgba(96, 165, 250, 0.14);
    --accent-border: rgba(96, 165, 250, 0.36);
    --accent-2: #A78BFA;
    --ok: #60A5FA;
    --ok-soft: rgba(96, 165, 250, 0.14);
    --ok-border: rgba(96, 165, 250, 0.34);
    --warn: #A78BFA;
    --warn-soft: rgba(167, 139, 250, 0.14);
    --warn-border: rgba(167, 139, 250, 0.36);
    --danger: #E06C65;
    --danger-soft: rgba(224, 108, 101, 0.14);
    --danger-border: rgba(224, 108, 101, 0.42);
    /* 额度专用深色蓝紫体系（宋韵暗色纯黑底无黄无绿） */
    --q-track: rgba(255, 255, 255, 0.13);
    --q-ok: #60A5FA;
    --q-ok-grad: linear-gradient(90deg, #3B82F6, #60A5FA);
    --q-ok-glow: none;
    --q-purple: #A78BFA;
    --q-purple-grad: linear-gradient(90deg, #8B5CF6, #A78BFA);
    --q-purple-glow: none;
    --q-green: #3B82F6;
    --q-green-grad: linear-gradient(90deg, #2563EB, #60A5FA);
    --q-green-glow: none;
    --q-warn: #8B5CF6;
    --q-warn-grad: linear-gradient(90deg, #6D28D9, #A78BFA);
    --q-warn-glow: none;
    --q-danger: #E06C65;
    --q-danger-grad: linear-gradient(90deg, #C8524B, #EB847E);
    --q-danger-glow: none;
    --q-danger-track: rgba(217, 99, 91, 0.22);
    --q-danger-border: rgba(238, 106, 98, 0.46);
    --src-official: #93C5FD;
    --src-github: #CBD5E1;
    --src-paper: #94A3B8;
    --src-forum: #A1A1AA;
    --src-media: #F87171;
    --r-sm: 4px;
    --r-md: 8px;
    --r-lg: 12px;
    --radius: 12px;
    --header-bg: rgba(0, 0, 0, 0.90);
    --code-bg: #141414;
    --preview-sub: rgba(243, 244, 246, 0.86);
    --shadow: 0 3px 14px rgba(0, 0, 0, 0.30);
    --shadow-lg: 0 16px 40px rgba(0, 0, 0, 0.50);
    --focus-ring: 0 0 0 2.5px rgba(96, 165, 250, 0.32);
    --song-painting: url("/cooperation/hud/assets/song-bg-dark.jpg");
    --song-art-op: 0.42;
    --song-veil: radial-gradient(ellipse 78% 78% at 50% 50%, rgba(0, 0, 0, 0.86), rgba(0, 0, 0, 0.42) 88%);
  }
  :root[data-style="song"][data-theme="light"] {
    /* ===== 浅色纯白微灰（Magpie 风格，无宣纸无偏黄） ===== */
    --bg: #F5F6F8;
    --panel: #FFFFFF;
    --panel-solid: #FFFFFF;
    --panel-2: #EEF0F3;
    --panel-hover: #E5E7EB;
    --seg-active: #FFFFFF;
    --border: rgba(15, 23, 42, 0.09);
    --border-strong: rgba(15, 23, 42, 0.16);
    --card-glaze: none;
    --text: #111827;
    --muted: #4B5563;
    --tertiary: #6B7280;
    --ink-solid: #1E3A5F;
    --ink-on: #FFFFFF;
    --seal: #C81E1E;
    --seal-soft: rgba(200, 30, 30, 0.08);
    --seal-border: rgba(200, 30, 30, 0.34);
    --accent: #4F46E5;
    --accent-soft: rgba(79, 70, 229, 0.09);
    --accent-border: rgba(79, 70, 229, 0.28);
    --accent-2: #374151;
    --ok: #15803D;
    --ok-soft: rgba(21, 128, 61, 0.08);
    --ok-border: rgba(21, 128, 61, 0.28);
    --warn: #7C3AED;
    --warn-soft: rgba(124, 58, 237, 0.09);
    --warn-border: rgba(124, 58, 237, 0.28);
    --danger: #DC2626;
    --danger-soft: rgba(220, 38, 38, 0.08);
    --danger-border: rgba(220, 38, 38, 0.34);
    /* 额度语义色（冷中性无偏黄：蓝 / 紫 / 绿 / 靛紫 / 红） */
    --q-track: rgba(15, 23, 42, 0.08);
    --q-ok: #2563EB;
    --q-ok-grad: linear-gradient(90deg, #2563EB, #3B82F6);
    --q-ok-glow: none;
    --q-purple: #7C3AED;
    --q-purple-grad: linear-gradient(90deg, #6D28D9, #8B5CF6);
    --q-purple-glow: none;
    --q-green: #16A34A;
    --q-green-grad: linear-gradient(90deg, #15803D, #22C55E);
    --q-green-glow: none;
    --q-warn: #6D28D9;
    --q-warn-grad: linear-gradient(90deg, #5B21B6, #7C3AED);
    --q-warn-glow: none;
    --q-danger: #DC2626;
    --q-danger-grad: linear-gradient(90deg, #DC2626, #EF4444);
    --q-danger-glow: none;
    --q-danger-track: rgba(220, 38, 38, 0.14);
    --q-danger-border: rgba(220, 38, 38, 0.40);
    --src-official: #1E3A5F;
    --src-github: #374151;
    --src-paper: #1F2937;
    --src-forum: #4B5563;
    --src-media: #DC2626;
    --header-bg: rgba(245, 246, 248, 0.94);
    --code-bg: #F3F4F6;
    --preview-sub: rgba(17, 24, 39, 0.86);
    --shadow: 0 1px 4px rgba(15, 23, 42, 0.05);
    --shadow-lg: 0 12px 32px rgba(15, 23, 42, 0.12);
    --focus-ring: 0 0 0 2.5px rgba(79, 70, 229, 0.25);
    --song-painting: url("/cooperation/hud/assets/song-bg-light.jpg");
    --song-art-op: 0.42;
    --song-veil: radial-gradient(ellipse 78% 78% at 50% 50%, rgba(245, 246, 248, 0.86), rgba(245, 246, 248, 0.36) 88%);
  }
  ::selection { background: var(--accent-soft); color: var(--text); }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    position: relative;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-body);
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    caret-color: var(--accent);
    font-size: var(--fs-md);
    letter-spacing: 0.01em;
    line-height: 1.6;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  /* ===== 背景意境画卷（水墨 / 梅兰竹菊，默认关闭，可在 设置 › 常规 › 背景意境画卷 开关） ===== */
  body::before {
    content: "";
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 0;
    background-image: var(--ink-painting);
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
    opacity: var(--ink-art-op);
  }
  body::after {
    content: "";
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 0;
    background: var(--ink-veil);
  }
  body.no-mountain::before { opacity: 0; }
  body.no-mountain::after { display: none; }
  :root[data-style="song"] body::before {
    background-image: var(--song-painting);
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
    opacity: var(--song-art-op);
  }
  :root:not([data-theme="light"]) body::before {
    filter: saturate(0.20) brightness(0.84);
  }
  :root[data-style="song"] body::after {
    inset: 0;
    width: auto;
    height: auto;
    opacity: 1;
    background: var(--song-veil);
    -webkit-mask: none;
            mask: none;
  }
  :root[data-style="song"] body.no-mountain::before { opacity: 0; }
  :root[data-style="song"] body.no-mountain::after { display: none; }
  /* ===== 宋韵专属 UI 气质覆写（暖米白宣纸 · 复古描金 · 矿物质石青） ===== */
  :root[data-style="song"] header {
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
  }
  :root[data-style="song"] .brand {
    font-family: var(--font-title);
    font-weight: 600;
    letter-spacing: 0.12em;
  }
  :root[data-style="song"] .brand-badge {
    border-radius: 50%;
    background: var(--accent);
    color: var(--ink-on);
    font-family: var(--font-title);
    font-size: 12px;
    font-weight: 600;
  }
  :root[data-style="song"] .tab-btn.active {
    color: var(--accent);
  }
  :root[data-style="song"] .tab-btn.active::after {
    left: 10px;
    right: 10px;
    height: 2px;
    background: linear-gradient(90deg, transparent, var(--accent-2) 18%, var(--accent) 50%, var(--accent-2) 82%, transparent);
    border-radius: 2px;
  }
  :root[data-style="song"] .card,
  :root[data-style="song"] .folder-sidebar,
  :root[data-style="song"] .preview-box,
  :root[data-style="song"] .section-box:not(.queue-composer-card) {
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    box-shadow: var(--card-glaze);
  }
  :root[data-style="song"] button.btn:not(.primary):not(.ok):not(.danger),
  :root[data-style="song"] label.btn:not(.primary):not(.ok):not(.danger) {
    background: var(--panel);
  }
  :root[data-style="song"] button.btn:not(.primary):not(.ok):not(.danger):hover,
  :root[data-style="song"] label.btn:not(.primary):not(.ok):not(.danger):hover {
    background: var(--panel-hover);
  }
  :root[data-style="song"] input[type="search"],
  :root[data-style="song"] .toolbar > input.grow[type="text"] {
    background: var(--panel);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-md);
    padding: 7px 11px;
  }
  :root[data-style="song"] input[type="search"]:focus,
  :root[data-style="song"] .toolbar > input.grow[type="text"]:focus {
    border-color: var(--accent);
    box-shadow: var(--focus-ring);
  }
  :root[data-style="song"] .quota-bar-fill:not(.warn):not(.danger):not(.purple):not(.green) {
    background: var(--q-ok-grad);
    box-shadow: var(--q-ok-glow);
    opacity: 1;
  }
  :root[data-style="song"] .tag {
    color: var(--accent-2);
    border-color: color-mix(in srgb, var(--accent-2) 42%, transparent);
    background: color-mix(in srgb, var(--accent-2) 8%, transparent);
  }
  /* 顶栏一键风格切换胶囊（宋韵 / 水墨） */
  .style-quick-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 9px;
    margin-bottom: 9px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--panel);
    color: var(--muted);
    font-family: var(--font-title);
    font-size: var(--fs-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    cursor: var(--ccp-cursor-pointer, pointer);
    white-space: nowrap;
    flex-shrink: 0;
    transition: color 200ms ease, border-color 200ms ease, background-color 200ms ease;
  }
  .style-quick-btn:hover {
    color: var(--text);
    border-color: var(--accent-border);
    background: var(--panel-hover);
  }
  .style-quick-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--seal);
    flex-shrink: 0;
  }
  :root[data-style="song"] .style-quick-dot {
    background: var(--accent);
  }
  /* 顶栏右侧操作胶囊（如额度页「立即刷新」） */
  .header-action-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 10px;
    margin-bottom: 9px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--panel);
    color: var(--text);
    font-family: inherit;
    font-size: var(--fs-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    cursor: var(--ccp-cursor-pointer, pointer);
    white-space: nowrap;
    flex-shrink: 0;
    transition: color 180ms ease, border-color 180ms ease, background-color 180ms ease, transform 120ms ease;
  }
  .header-action-btn:hover {
    border-color: var(--accent-border);
    background: var(--panel-hover);
  }
  .header-action-btn:active {
    transform: scale(0.97);
  }
  .header-action-btn:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }
  .header-action-btn:disabled {
    opacity: 0.62;
    cursor: default;
  }
  .header-action-btn .refresh-ico,
  .header-action-btn .update-ico,
  .header-action-btn .manage-ico {
    flex-shrink: 0;
    transition: transform 200ms ease;
  }
  .header-manage-models-btn,
  .prov-manage-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 9px;
    border-radius: 7px;
    background: var(--panel-solid, #FFFFFF);
    border: 1px solid var(--border-strong);
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
    cursor: var(--ccp-cursor-pointer, pointer);
    white-space: nowrap;
    transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .header-manage-models-btn:hover,
  .prov-manage-btn:hover {
    background: var(--panel-hover, #ECEEF2);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .header-manage-models-btn.is-active,
  .prov-manage-btn.is-active {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--accent);
  }
  .header-manage-models-btn:active,
  .prov-manage-btn:active {
    transform: scale(0.98);
  }
  .header-manage-badge {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 2px;
    border-radius: 999px;
    background: var(--accent, #2563EB);
    flex-shrink: 0;
  }
  .prov-tb-btn.is-spinning {
    animation: headerRefreshSpin 0.8s linear infinite;
    opacity: 0.65;
    pointer-events: none;
  }
  .prov-tb-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  @keyframes headerRefreshSpin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
  .header-action-btn.is-spinning .refresh-ico,
  .quota-float-refresh.is-spinning .refresh-ico {
    animation: headerRefreshSpin 0.85s linear infinite;
  }
  /* 额度页下滑后右下角轻悬浮刷新胶囊（与顶栏「立即刷新」状态实时同步） */
  .quota-float-refresh {
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: 60;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 13px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: color-mix(in srgb, var(--panel-solid) 86%, transparent);
    backdrop-filter: saturate(180%) blur(18px);
    -webkit-backdrop-filter: saturate(180%) blur(18px);
    color: var(--text);
    font-family: inherit;
    font-size: var(--fs-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    box-shadow: var(--shadow-lg), inset 0 0.5px 0 rgba(255, 255, 255, 0.1);
    cursor: var(--ccp-cursor-pointer, pointer);
    opacity: 0;
    transform: translateY(10px) scale(0.96);
    pointer-events: none;
    transition: opacity 200ms ease, transform 200ms ease, border-color 180ms ease, background-color 180ms ease;
  }
  .quota-float-refresh.visible {
    opacity: 1;
    transform: translateY(0) scale(1);
    pointer-events: auto;
  }
  .quota-float-refresh:hover {
    border-color: var(--accent-border);
    background: var(--panel-solid);
  }
  .quota-float-refresh:active {
    transform: translateY(0) scale(0.97);
  }
  .quota-float-refresh:focus-visible {
    outline: none;
    box-shadow: var(--shadow-lg), var(--focus-ring);
  }
  .quota-float-refresh:disabled {
    opacity: 0.72;
    cursor: default;
  }
  .quota-float-refresh .refresh-ico {
    flex-shrink: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .header-action-btn.is-spinning .refresh-ico,
    .quota-float-refresh.is-spinning .refresh-ico { animation: none; }
    .quota-float-refresh { transition: opacity 120ms ease; transform: none; }
    .quota-float-refresh.visible { transform: none; }
  }
  .style-seg {
    display: inline-flex;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-md);
    overflow: hidden;
    background: var(--panel);
  }
  .style-seg-btn {
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 5px 12px;
    font-size: var(--fs-sm);
    font-family: inherit;
    font-weight: 500;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 180ms ease, color 180ms ease;
  }
  .style-seg-btn + .style-seg-btn {
    border-left: 1px solid var(--border);
  }
  .style-seg-btn.active {
    background: var(--ink-solid);
    color: var(--ink-on);
    font-weight: 600;
  }
  .app-sticky-chrome {
    position: sticky;
    top: 0;
    z-index: 200;
    backdrop-filter: saturate(140%) blur(18px);
    -webkit-backdrop-filter: saturate(140%) blur(18px);
  }
  main { position: relative; z-index: 1; }
  header, .ax-warning-banner, .home-update-banner, .pin-approval-banner { position: relative; z-index: 1; }
  header {
    background: var(--header-bg);
    border-bottom: 1px solid var(--border);
    padding: 10px 20px 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: nowrap;
    overflow: visible;
  }
  header::-webkit-scrollbar { display: none; }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    padding-bottom: 10px;
    font-family: var(--font-brand);
    font-weight: 500;
    font-size: 16px;
    letter-spacing: 0.08em;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .brand-badge {
    width: 22px;
    height: 22px;
    border-radius: var(--r-sm);
    background: var(--seal);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #FFFFFF;
    font-family: var(--font-brand);
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1;
    letter-spacing: 0;
    flex-shrink: 0;
  }
  .dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--warn);
    flex-shrink: 0;
  }
  .dot.live { background: var(--ok); }
  .ink-dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--tertiary);
    vertical-align: middle;
    flex-shrink: 0;
  }
  .ink-dot.ok { background: var(--ok); }
  .ink-dot.warn { background: var(--warn); }
  .ink-dot.danger { background: var(--seal); }
  .ink-dot.accent { background: var(--accent); }
  .header-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: nowrap;
    flex-shrink: 0;
  }
  .tabs {
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    background: transparent;
    padding: 0;
    border-radius: 0;
    border: none;
    flex-wrap: nowrap;
  }
  .tab-sep {
    color: var(--border-strong);
    padding: 0 3px 11px;
    font-size: var(--fs-xs);
    user-select: none;
    flex-shrink: 0;
  }
  .tab-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 6px 8px 11px;
    border-radius: 0;
    cursor: var(--ccp-cursor-pointer, pointer);
    font-size: var(--fs-sm);
    font-weight: 500;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.06em;
    line-height: 1.3;
    white-space: nowrap;
    flex-shrink: 0;
    transition: color 200ms ease;
  }
  .tab-btn:hover { color: var(--text); }
  .tab-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: var(--r-sm); }
  .tab-btn.active {
    background: transparent;
    color: var(--text);
    font-weight: 600;
    box-shadow: none;
  }
  /* 笔触下划线：两端收锋 */
  .tab-btn.active::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: -1px;
    height: 2px;
    background: linear-gradient(90deg, transparent, var(--text) 18%, var(--text) 82%, transparent);
    border-radius: var(--r-sm);
  }
  /* 次级「更多」导航：与一级 Tab 同款，当前页在次级时高亮 */
  .tab-more-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    border: 0;
    background: transparent;
    color: var(--muted);
    padding: 6px 8px 11px;
    border-radius: 0;
    cursor: var(--ccp-cursor-pointer, pointer);
    font-size: var(--fs-sm);
    font-weight: 500;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.06em;
    line-height: 1.3;
    white-space: nowrap;
    flex-shrink: 0;
    transition: color 200ms ease;
  }
  .tab-more-btn:hover { color: var(--text); }
  .tab-more-btn.active { color: var(--text); font-weight: 600; }
  .tab-more-btn.active::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: -1px;
    height: 2px;
    background: linear-gradient(90deg, transparent, var(--text) 18%, var(--text) 82%, transparent);
    border-radius: var(--r-sm);
  }
  /* 「更多」展开：文字隐藏变分隔线「|」，点击分隔线收起；基线与 Tab 一致 */
  .tab-more-btn.expanded {
    color: var(--border-strong);
    padding: 6px 2px 11px;
    letter-spacing: 0;
  }
  .tab-more-btn.expanded:hover { color: var(--text); }
  .tab-more-btn.expanded.active::after { content: none; }
  .nav-secondary-tabs { display: inline-flex; align-items: flex-end; gap: inherit; }
  .nav-secondary-tabs[hidden] { display: none; }
  /* 设置弹窗两段：常用设置 / 高级与更新 */
  .settings-section-title {
    font-size: 15px;
    font-weight: 700;
    color: var(--text);
    margin: 18px 2px 2px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }
  .settings-section-title:first-of-type { margin-top: 4px; }
  header #btnOpenSync {
    margin-bottom: 9px;
    border-color: transparent;
    background: transparent;
    color: var(--muted);
  }
  header #btnOpenSync:hover {
    color: var(--text);
    background: var(--panel-2);
    border-color: var(--border);
  }
  main {
    flex: 1;
    padding: 20px 22px 40px;
    max-width: 1180px;
    width: 100%;
    margin: 0 auto;
  }
  @media (max-width: 660px) {
    header { padding: 8px 12px 0; gap: 6px; }
    main { padding: 14px 14px 28px; }
    .brand { font-size: 14px; gap: 6px; }
    .tab-btn, .tab-more-btn { padding: 5px 6px 9px; font-size: var(--fs-xs); }
    .tab-more-btn.expanded { padding: 5px 2px 9px; }
    .tab-sep { padding: 0 2px 9px; }
  }
  .toolbar {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
    margin-bottom: 14px;
  }
  input[type="text"], input[type="search"], input[type="url"], textarea, select {
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-md);
    padding: 7px 11px;
    font-size: var(--fs-md);
    font-family: inherit;
    outline: none;
    transition: border-color 200ms ease, box-shadow 200ms ease, background-color 200ms ease;
  }
  input[type="search"],
  .toolbar > input.grow[type="text"] {
    background: transparent;
    border: 0;
    border-bottom: 1px solid var(--border-strong);
    border-radius: 0;
    padding: 7px 4px;
  }
  input[type="search"]:focus,
  .toolbar > input.grow[type="text"]:focus {
    border-bottom-color: var(--accent);
    box-shadow: none;
  }
  input::placeholder, textarea::placeholder { color: var(--tertiary); }
  input:focus, textarea:focus, select:focus {
    border-color: var(--accent);
    box-shadow: var(--focus-ring);
  }
  .grow { flex: 1; min-width: 150px; }
  button.btn, label.btn {
    background: transparent;
    color: var(--text);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-md);
    padding: 5px 12px;
    font-size: var(--fs-sm);
    font-weight: 500;
    font-family: inherit;
    letter-spacing: 0.03em;
    cursor: var(--ccp-cursor-pointer, pointer);
    white-space: nowrap;
    transition: background-color 200ms ease, border-color 200ms ease, color 200ms ease, opacity 200ms ease;
  }
  button.btn:hover, label.btn:hover { background: var(--panel-hover); border-color: var(--border-strong); }
  button.btn:active, label.btn:active { opacity: 0.85; }
  button.btn:focus-visible, label.btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  button.btn.primary, label.btn.primary,
  button.btn.ok {
    background: var(--ink-solid);
    border-color: transparent;
    color: var(--ink-on);
    font-weight: 600;
    box-shadow: none;
  }
  button.btn.primary:hover, label.btn.primary:hover,
  button.btn.ok:hover { background: var(--ink-solid); opacity: 0.88; }
  button.btn.danger {
    color: var(--danger);
    border-color: var(--danger-border);
    background: transparent;
  }
  button.btn.danger:hover { border-color: var(--danger); background: var(--danger-soft); }
  button.btn.xs, label.btn.xs { padding: 3px 8px; font-size: var(--fs-xs); border-radius: var(--r-md); }
  button.btn.xs.q-icon-btn {
    position: relative;
    width: 26px;
    height: 26px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  button.btn.xs.q-icon-btn.is-sched-active {
    color: var(--accent);
    border-color: var(--accent-border);
    background: var(--accent-soft);
  }
  button.btn.xs.q-icon-btn.is-sched-active:hover {
    color: var(--danger);
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  button.btn.xs.q-icon-btn[data-tip]::after,
  .queue-row-actions .more-btn[data-tip]::after {
    content: attr(data-tip);
    position: absolute;
    bottom: calc(100% + 7px);
    left: 50%;
    transform: translateX(-50%) translateY(2px);
    padding: 4px 8px;
    border-radius: var(--r-sm);
    background: var(--panel-solid);
    color: var(--text);
    border: 1px solid var(--border-strong);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
    font-size: 11px;
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    z-index: 120;
    transition: opacity 120ms ease, transform 120ms ease;
  }
  button.btn.xs.q-icon-btn[data-tip]:hover:not(:disabled)::after,
  button.btn.xs.q-icon-btn[data-tip]:focus-visible:not(:disabled)::after,
  .queue-row-actions .more-btn[data-tip]:hover::after,
  .queue-row-actions .more-btn[data-tip]:focus-visible::after {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
  .queue-row-actions .more-btn[data-tip] {
    position: relative;
  }
  .queue-row-actions .more-btn[data-tip]::after {
    left: auto;
    right: 0;
    transform: translateY(2px);
  }
  .queue-row-actions .more-btn[data-tip]:hover::after,
  .queue-row-actions .more-btn[data-tip]:focus-visible::after {
    transform: translateY(0);
  }
  button.btn.xs.q-icon-btn:disabled {
    opacity: 0.36;
    cursor: not-allowed;
  }
  button.btn.xs.q-icon-btn svg {
    display: block;
    pointer-events: none;
  }
  .icon-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-width: 28px;
    height: 28px;
    padding: 0 8px;
  }
  .pills { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .pill {
    padding: 3px 10px;
    border-radius: var(--r-sm);
    background: transparent;
    border: 1px solid var(--border);
    color: var(--muted);
    font-size: var(--fs-sm);
    font-weight: 500;
    letter-spacing: 0.03em;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 200ms ease, border-color 200ms ease, color 200ms ease;
  }
  .pill:hover { color: var(--text); border-color: var(--border-strong); background: var(--panel-2); }
  .pill:focus-visible { outline: none; box-shadow: var(--focus-ring); }
  .pill.active { background: var(--accent-soft); border-color: var(--accent-border); color: var(--accent); font-weight: 600; }
  .preset-chips { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 4px; }
  .preset-chip {
    background: transparent;
    border: 1px solid var(--accent-border);
    color: var(--accent);
    border-radius: var(--r-sm);
    padding: 2px 8px;
    font-size: var(--fs-xs);
    font-weight: 500;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 200ms ease, color 200ms ease;
  }
  .preset-chip:hover { background: var(--accent); color: var(--ink-on); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
  .conv-shell { display: grid; grid-template-columns: 225px 1fr; gap: 14px; align-items: start; }
  @media (max-width: 660px) {
    .conv-shell { grid-template-columns: 1fr; gap: 10px; }
    .folder-sidebar { max-height: 184px; overflow-y: auto; }
    .conv-shell .grid { grid-template-columns: 1fr; }
    #view-conversations .card-head { flex-wrap: wrap; }
    #view-conversations .card-footer { flex-wrap: wrap; }
  }
  .folder-sidebar {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .sidebar-hint {
    font-size: var(--fs-xs);
    color: var(--muted);
    padding: 4px 6px 6px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 4px;
  }
  .tree-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-radius: var(--r-md);
    cursor: var(--ccp-cursor-pointer, pointer);
    color: var(--muted);
    border: 1px solid transparent;
    user-select: none;
    transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease;
  }
  .tree-item:hover { background: var(--panel-2); color: var(--text); }
  .tree-item.active { background: var(--accent-soft); border-color: var(--accent-border); color: var(--text); font-weight: 600; }
  .tree-item.drag-over { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
  .tree-label {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-sm);
  }
  .tree-actions { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
  .count-badge {
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    background: var(--panel-2);
    padding: 0 6px;
    border-radius: var(--r-sm);
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    transition: border-color 200ms ease, background-color 200ms ease;
  }
  .card:hover { border-color: var(--border-strong); }
  .card[draggable="true"] { cursor: grab; }
  .card.dragging { opacity: 0.45; border-style: dashed; border-color: var(--accent); }
  .card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .card-title { font-family: var(--font-title); font-weight: 600; font-size: var(--fs-md); letter-spacing: 0.04em; word-break: break-word; }
  .card-meta { color: var(--muted); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .tag {
    background: transparent;
    border: 1px solid var(--accent-border);
    border-radius: var(--r-sm);
    padding: 1px 6px;
    font-size: var(--fs-xs);
    color: var(--accent);
  }
  .var-badge {
    background: var(--warn-soft);
    border: 1px solid var(--warn-border);
    color: var(--warn);
    border-radius: var(--r-sm);
    padding: 1px 6px;
    font-size: var(--fs-xs);
    font-weight: 500;
  }
  .snippet-box {
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
    padding: 6px 9px;
    border-radius: var(--r-md);
    font-size: var(--fs-xs);
    color: var(--preview-sub);
  }
  .snippet-box mark {
    background: var(--warn-soft);
    color: var(--text);
    padding: 0 3px;
    border-radius: var(--r-sm);
  }
  .prompt-preview {
    color: var(--preview-sub);
    font-size: var(--fs-sm);
    line-height: 1.55;
    white-space: pre-wrap;
    max-height: 88px;
    overflow: hidden;
    background: var(--code-bg);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: 8px 10px;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: border-color 200ms ease;
  }
  .prompt-preview:hover { border-color: var(--border-strong); }
  .card-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: auto; }
  .queue-item {
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 12px 14px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
    transition: border-color 200ms ease, background-color 200ms ease;
  }
  .queue-item.sent .queue-num, .queue-item.sent .queue-body,
  .queue-item.done .queue-num, .queue-item.done .queue-body { opacity: 0.82; }
  .queue-item.sent .queue-text, .queue-item.done .queue-text { text-decoration: line-through; }
  .queue-item.in_progress {
    border-color: var(--accent-border);
    background: var(--accent-soft);
  }
  .queue-item.failed {
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .queue-item.is-paused {
    border-style: dashed;
    border-color: var(--warn, #b56700);
    background: color-mix(in srgb, var(--warn, #b56700) 7%, var(--panel-solid));
  }
  .queue-item.is-pause-blocked .queue-num,
  .queue-item.is-pause-blocked .queue-body {
    opacity: 0.72;
  }
  .queue-item:has(.more-menu[open]),
  .queue-session-group:has(.more-menu[open]) {
    position: relative;
    z-index: 80;
  }
  .queue-pause-hint {
    color: var(--warn, #b56700);
    margin-top: 3px;
  }
  .queue-pause-hint.muted {
    color: var(--muted);
  }
  .queue-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .queue-result {
    font-size: var(--fs-xs);
    color: var(--preview-sub);
    background: var(--panel-2);
    border: 1px solid var(--ok-border);
    padding: 5px 9px;
    border-radius: var(--r-md);
    white-space: pre-wrap;
  }
  .queue-item.failed .queue-result { border-color: var(--danger-border); }
  .q-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--fs-xs);
    font-weight: 500;
    padding: 2px 8px;
    border-radius: var(--r-sm);
    border: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .q-badge.in_progress { color: var(--accent); border-color: var(--accent-border); background: var(--accent-soft); }
  .q-badge.done { color: var(--ok); border-color: var(--ok-border); background: var(--ok-soft); }
  .q-badge.failed { color: var(--danger); border-color: var(--danger-border); background: var(--danger-soft); }
  .queue-session-group {
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--panel-solid);
    box-shadow: none;
    padding: 12px 14px 8px;
    margin-bottom: 12px;
    transition: border-color 200ms ease;
  }
  .queue-session-group.active-session {
    border-color: var(--ok-border);
  }
  .queue-session-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: var(--font-title);
    font-size: var(--fs-md);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--text);
    margin-bottom: 8px;
    padding-bottom: 7px;
    border-bottom: 1px solid var(--border);
  }
  .queue-session-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sess-marker {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--tertiary);
    flex-shrink: 0;
  }
  .sess-marker.live { background: var(--ok); }
  .sess-marker.open { background: var(--accent); }
  .queue-subtabs-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .queue-subtabs {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 4px;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--panel-2);
  }
  .queue-subtab {
    flex: 1;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 12px;
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--muted);
    font-size: var(--fs-sm);
    font-weight: 600;
    white-space: nowrap;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 160ms ease, color 160ms ease;
  }
  .queue-subtab:hover { color: var(--text); }
  .queue-subtab.active {
    background: var(--panel-solid);
    color: var(--text);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
  .queue-subtab-count {
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
    border-radius: 999px;
    padding: 0 6px;
    line-height: 1.5;
  }
  .queue-subtab-count:empty { display: none; }
  .queue-session-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: left;
  }
  .queue-session-chevron {
    flex-shrink: 0;
    font-size: var(--fs-xs);
    color: var(--muted);
    transition: transform 160ms ease;
  }
  .queue-session-chevron.collapsed { transform: rotate(-90deg); }
  .queue-session-group.collapsed { padding-bottom: 12px; }
  .queue-session-group.collapsed .queue-session-header {
    margin-bottom: 0;
    padding-bottom: 0;
    border-bottom: 0;
  }
  .queue-file-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    align-items: center;
  }
  .queue-file-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    padding: 2px 4px 2px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--panel-2);
    font-size: var(--fs-xs);
    color: var(--text);
  }
  .queue-file-chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 180px;
  }
  .queue-file-chip-rm {
    flex-shrink: 0;
    width: 16px;
    height: 16px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    line-height: 1;
  }
  .queue-file-chip-rm:hover { color: var(--danger); }
  .queue-session-id {
    font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: var(--r-sm);
    padding: 1px 6px;
  }
  .queue-text { white-space: pre-wrap; flex: 1; font-size: var(--fs-md); line-height: 1.55; color: var(--text); word-break: break-word; }
  .queue-edit-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }
  .queue-edit-textarea {
    width: 100%;
    min-height: 68px;
    resize: vertical;
    font-size: var(--fs-md);
    line-height: 1.5;
  }
  .queue-edit-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .unified-input-box.is-editing-queue {
    border-color: var(--accent) !important;
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 16%, transparent);
  }
  .queue-edit-mode-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    margin: -2px -2px 6px -2px;
    border-radius: var(--r-md) var(--r-md) 0 0;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
    font-size: var(--fs-xs);
    color: var(--text);
  }
  .queue-edit-mode-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 500;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .queue-edit-mode-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    flex-shrink: 0;
  }
  .queue-item.is-being-edited {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, var(--panel));
  }
  .queue-editing-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: var(--fs-xs);
    font-weight: 500;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
  }
  .queue-num {
    min-width: 22px;
    height: 22px;
    border-radius: var(--r-sm);
    background: var(--accent-soft);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: var(--fs-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .empty {
    text-align: center;
    padding: 40px 16px;
    color: var(--tertiary);
    font-family: var(--font-title);
    letter-spacing: 0.08em;
    border: 1px dashed var(--border-strong);
    border-radius: var(--r-lg);
  }
  @keyframes inkFadeIn {
    from { opacity: 0; transform: translateY(2px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes inkBreathe {
    0%, 100% { opacity: 0.3; }
    50% { opacity: 0.85; }
  }
  .ink-pulse {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text);
    vertical-align: middle;
    margin-right: 6px;
    animation: inkBreathe 1.8s ease-in-out infinite;
  }
  .view { display: none; }
  .view.active { display: block; animation: inkFadeIn 180ms ease; }
  body.preview-tab-active {
    height: 100vh;
    overflow: hidden;
  }
  body.preview-tab-active main {
    max-width: none;
    width: 100%;
    padding: 10px 14px 12px;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  #view-preview.active {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    height: 100%;
  }
  #view-preview .toolbar {
    flex-shrink: 0;
    margin-bottom: 10px;
  }
  #view-preview .research-panel {
    flex-shrink: 0;
  }
  .preview-file-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .preview-file-select {
    width: clamp(140px, 22vw, 210px);
    max-width: 210px;
    min-width: 120px;
    flex: 0 1 210px;
    padding: 5px 8px !important;
    font-size: var(--fs-xs) !important;
    text-overflow: ellipsis;
  }
  .preview-empty-hint {
    font-size: var(--fs-xs);
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 4px;
    max-width: 220px;
  }
  .preview-toolbar-spacer {
    flex: 1 1 auto;
    min-width: 6px;
  }
  .preview-split.is-drop-target #mdInput,
  .preview-split.is-drop-target .preview-box {
    border-color: var(--accent);
    box-shadow: var(--focus-ring);
  }
  .preview-layout {
    flex: 1;
    min-height: 0;
    height: 100%;
    display: flex;
    align-items: stretch;
    gap: 10px;
    width: 100%;
  }
  .preview-split {
    --split-pct: 48%;
    flex: 1;
    min-width: 0;
    min-height: 0;
    height: 100%;
    display: flex;
    align-items: stretch;
    gap: 0;
    position: relative;
  }
  .preview-pane {
    min-width: 0;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .preview-pane-left {
    flex: 0 0 calc(var(--split-pct, 48%) - 9px);
  }
  .preview-pane-right {
    flex: 1 1 0%;
  }
  .preview-split[data-pane-mode="right-only"] .preview-pane-left {
    display: none;
  }
  .preview-split[data-pane-mode="right-only"] .preview-pane-right {
    flex: 1 1 100%;
  }
  .preview-split[data-pane-mode="left-only"] .preview-pane-right {
    display: none;
  }
  .preview-split[data-pane-mode="left-only"] .preview-pane-left {
    flex: 1 1 100%;
  }
  .preview-split.is-dragging {
    user-select: none;
    cursor: col-resize;
  }
  .preview-split.is-dragging * {
    user-select: none;
  }
  .preview-split.is-drop-target #mdInput,
  .preview-split.is-drop-target #mdOutput {
    border-color: var(--accent) !important;
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 28%, transparent);
  }
  .preview-splitter {
    flex: 0 0 18px;
    width: 18px;
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    cursor: col-resize;
    user-select: none;
    touch-action: none;
    z-index: 4;
  }
  .preview-splitter::before {
    content: "";
    position: absolute;
    top: 8px;
    bottom: 8px;
    left: 50%;
    width: 2px;
    transform: translateX(-50%);
    border-radius: 2px;
    background: var(--border);
    transition: background-color 150ms ease, width 150ms ease;
  }
  .preview-splitter:hover::before,
  .preview-split.is-dragging .preview-splitter::before {
    background: var(--accent);
    width: 3px;
  }
  .preview-split[data-pane-mode="right-only"] .preview-splitter,
  .preview-split[data-pane-mode="left-only"] .preview-splitter {
    cursor: default;
    flex: 0 0 22px;
    width: 22px;
  }
  .preview-split[data-pane-mode="right-only"] .preview-splitter::before,
  .preview-split[data-pane-mode="left-only"] .preview-splitter::before {
    display: none;
  }
  .preview-split[data-pane-mode="right-only"] #btnHidePreviewLeft {
    display: none;
  }
  .preview-split[data-pane-mode="left-only"] #btnHidePreviewRight {
    display: none;
  }
  .preview-split-arrow {
    position: relative;
    z-index: 2;
    width: 18px;
    height: 28px;
    padding: 0;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--panel-solid);
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: var(--ccp-cursor-pointer, pointer);
    box-shadow: var(--shadow);
    transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease, transform 120ms ease;
  }
  .preview-split-arrow:hover {
    color: var(--text);
    border-color: var(--accent-border);
    background: var(--panel-hover);
  }
  .preview-split-arrow:active {
    transform: scale(0.93);
  }
  .preview-split-arrow:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
  }
  #mdInput {
    flex: 1;
    width: 100%;
    height: 100%;
    min-height: 0;
    resize: none;
    overflow: auto;
    border-radius: var(--radius);
    padding: 16px 18px;
    line-height: 1.68;
    font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
    font-size: 13px;
  }
  .preview-outline.is-collapsed {
    display: none;
  }
  .preview-box {
    flex: 1;
    width: 100%;
    height: 100%;
    min-height: 0;
    max-height: none;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 18px 20px;
    overflow: auto;
    line-height: 1.72;
    font-size: 13.5px;
    word-break: break-word;
  }
  .preview-box h1, .preview-box h2, .preview-box h3, .preview-box h4 {
    margin: 1.1em 0 0.5em;
    line-height: 1.35;
    font-weight: 600;
  }
  .preview-box h1 { font-size: 1.45em; border-bottom: 1px solid var(--border); padding-bottom: 0.3em; }
  .preview-box h2 { font-size: 1.24em; border-bottom: 1px dashed var(--border); padding-bottom: 0.25em; }
  .preview-box h3 { font-size: 1.08em; }
  .preview-box p { margin: 0.55em 0; }
  .preview-box ul, .preview-box ol { margin: 0.5em 0 0.7em; padding-left: 1.55em; }
  .preview-box li { margin: 0.25em 0; }
  .preview-box blockquote {
    margin: 0.75em 0;
    padding: 6px 12px;
    border-left: 3px solid var(--accent);
    background: var(--accent-soft);
    border-radius: 0 6px 6px 0;
    color: var(--text);
  }
  .preview-box pre {
    margin: 0.75em 0;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    overflow-x: auto;
    line-height: 1.5;
    font-size: 12px;
  }
  .preview-box code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.9em;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-card);
  }
  .preview-box pre code { padding: 0; background: transparent; }
  .preview-box table {
    width: 100%;
    border-collapse: collapse;
    margin: 0.8em 0;
    font-size: 12.5px;
  }
  .preview-box th, .preview-box td {
    border: 1px solid var(--border);
    padding: 6px 9px;
    text-align: left;
  }
  .preview-box th { background: var(--bg-card); font-weight: 600; }
  .preview-box hr { border: none; border-top: 1px solid var(--border); margin: 1em 0; }
  .preview-box img { max-width: 100%; border-radius: 8px; }
  .preview-outline {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 10px 11px;
    flex: 0 0 196px;
    width: 196px;
    height: 100%;
    max-height: none;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .outline-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.01em;
    padding-bottom: 5px;
    border-bottom: 1px solid var(--border);
  }
  .outline-head-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .outline-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    position: relative;
    padding-left: 10px;
  }
  .outline-list::before {
    content: "";
    position: absolute;
    left: 4px;
    top: 8px;
    bottom: 8px;
    width: 1.5px;
    background: var(--border-strong);
    border-radius: 2px;
  }
  .outline-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    border-radius: 7px;
    font-size: 11.5px;
    color: var(--preview-sub);
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 150ms var(--ease-out), color 150ms var(--ease-out);
    position: relative;
  }
  .outline-item:hover { background: var(--panel-2); color: var(--text); }
  .outline-item.lv-2 { padding-left: 12px; }
  .outline-item.lv-3 { padding-left: 18px; font-size: 11px; color: var(--muted); }
  .outline-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    flex-shrink: 0;
    margin-left: -9px;
    box-shadow: 0 0 0 2px var(--panel);
  }
  .outline-item.starred .outline-dot { background: var(--warn); }
  .outline-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .outline-star {
    background: transparent;
    border: none;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    font-size: 11px;
    padding: 0 2px;
    line-height: 1;
    opacity: 0.65;
  }
  .outline-item.starred .outline-star,
  .outline-star:hover { color: var(--warn); opacity: 1; }
  .outline-sources {
    margin-top: 4px;
    padding-top: 7px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .outline-source-link {
    font-size: 11px;
    color: var(--accent-2);
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: block;
  }
  .outline-source-link:hover { text-decoration: underline; }
  .card.pinned {
    border-color: var(--warn-border);
  }
  body.compact-mode .grid {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  body.compact-mode .card {
    padding: 8px 12px;
    gap: 6px;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    border-radius: var(--r-md);
  }
  body.compact-mode .card-head {
    flex: 1;
    min-width: 180px;
    align-items: center;
  }
  body.compact-mode .prompt-preview,
  body.compact-mode .card-summary {
    display: none;
  }
  body.compact-mode .card-actions {
    margin-top: 0;
    gap: 4px;
  }
  body.compact-mode .card-actions .btn {
    padding: 3px 8px;
    font-size: var(--fs-xs);
  }
  .preview-box pre { background: var(--code-bg); border: 1px solid var(--border); padding: 12px; border-radius: var(--r-md); overflow-x: auto; font-family: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace; font-size: var(--fs-sm); }
  .preview-box .mermaid { background: var(--code-bg); border: 1px solid var(--border); padding: 12px; border-radius: var(--r-lg); text-align: center; }
  dialog {
    background: var(--panel-solid);
    color: var(--text);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-lg);
    border-radius: var(--r-lg);
    padding: 20px 22px;
    width: min(560px, 94vw);
    max-height: 90vh;
    overflow-y: auto;
    margin: auto;
  }
  dialog h3 {
    font-family: var(--font-title);
    font-size: var(--fs-lg);
    font-weight: 600;
    letter-spacing: 0.08em;
  }
  dialog::backdrop {
    background: rgba(27, 25, 21, 0.48);
  }
  dialog.sheet-dialog {
    padding: 0;
    overflow: hidden;
  }
  dialog.sheet-dialog[open] {
    display: flex;
    flex-direction: column;
    height: min(84vh, 760px);
    max-height: 88vh;
  }
  .dialog-sticky-head {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 15px 22px 13px;
    border-bottom: 1px solid var(--border);
    background: var(--panel-solid);
  }
  .dialog-scroll-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 22px 20px;
    overscroll-behavior: contain;
  }
  .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 11px; }
  .field label { font-size: var(--fs-sm); font-weight: 500; color: var(--muted); }
  .section-box {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 14px 16px;
    margin-bottom: 12px;
  }
  dialog .section-box {
    background: var(--panel-2);
    box-shadow: none;
    border-radius: var(--r-lg);
  }
  .section-box h4 { margin: 0 0 8px; font-family: var(--font-title); font-size: var(--fs-md); font-weight: 600; letter-spacing: 0.08em; }
  #toast {
    position: fixed;
    inset: auto;
    top: 18px;
    left: 50%;
    bottom: auto;
    right: auto;
    margin: 0;
    width: max-content;
    max-width: min(520px, calc(100vw - 32px));
    background: var(--ink-solid);
    color: var(--ink-on);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-lg);
    padding: 8px 16px;
    border-radius: var(--r-md);
    font-size: var(--fs-sm);
    font-weight: 500;
    letter-spacing: 0.03em;
    text-align: center;
    opacity: 0;
    transform: translate(-50%, -8px);
    pointer-events: none;
    transition: opacity 200ms ease, transform 200ms ease;
    z-index: 9999;
  }
  #toast.show { opacity: 1; transform: translate(-50%, 0); }
  a.link-muted {
    color: var(--muted);
    text-decoration: none;
    font-size: var(--fs-sm);
    font-weight: 500;
    padding: 2px 6px;
    border-radius: var(--r-md);
    transition: color 200ms ease, background-color 200ms ease;
  }
  a.link-muted:hover { color: var(--text); background: var(--panel-2); }
  .sync-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: var(--r-sm);
    background: transparent;
    border: 1px solid var(--border);
    font-family: var(--font-body);
    font-size: var(--fs-xs);
    font-weight: 500;
    letter-spacing: 0.02em;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: border-color 200ms ease, color 200ms ease;
  }
  .sync-pill:hover { color: var(--text); border-color: var(--border-strong); }
  .quota-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .quota-pill {
    display: none;
    align-items: center;
    gap: 7px;
    padding: 3px 9px;
    border-radius: var(--r-sm);
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
    font-size: var(--fs-xs);
    font-weight: 500;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
    color: var(--accent);
    cursor: var(--ccp-cursor-pointer, pointer);
    white-space: nowrap;
    transition: background-color 200ms ease, border-color 200ms ease;
  }
  .quota-pill:hover { background: var(--accent-soft); border-color: var(--accent); }
  .quota-bar-track {
    width: 44px;
    height: 5px;
    border-radius: 999px;
    background: var(--q-track);
    overflow: hidden;
    display: inline-block;
    flex-shrink: 0;
  }
  .quota-bar-fill {
    display: block;
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: var(--q-ok-grad);
    box-shadow: var(--q-ok-glow);
    opacity: 1;
    transition: width 240ms ease, background-color 200ms ease;
  }
  .quota-bar-fill.purple { background: var(--q-purple-grad); box-shadow: var(--q-purple-glow); opacity: 1; }
  .quota-bar-fill.green { background: var(--q-green-grad); box-shadow: var(--q-green-glow); opacity: 1; }
  .quota-bar-fill.warn { background: var(--q-warn-grad); box-shadow: var(--q-warn-glow); opacity: 1; }
  .quota-bar-fill.danger { background: var(--q-danger-grad); box-shadow: var(--q-danger-glow); opacity: 1; }
  .quota-popover {
    display: none;
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    width: min(330px, 86vw);
    background: var(--panel-solid);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-lg);
    padding: 12px;
    z-index: 60;
    flex-direction: column;
    gap: 9px;
  }
  .quota-popover.open { display: flex; }
  .quota-pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: var(--font-title);
    font-size: var(--fs-sm);
    font-weight: 600;
    letter-spacing: 0.06em;
    color: var(--text);
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }
  .quota-pool-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 7px 8px;
    border-radius: var(--r-md);
    background: var(--panel-2);
    border: 1px solid var(--border);
  }
  .quota-pool-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text);
  }
  .quota-pool-sub {
    font-size: var(--fs-xs);
    color: var(--muted);
    display: flex;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }
  .quota-win-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-xs);
    color: var(--preview-sub);
    font-variant-numeric: tabular-nums;
  }
  .quota-win-row .quota-bar-track { flex: 1; width: auto; height: 4px; }
  .research-panel {
    margin-bottom: 10px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .research-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 8px;
  }
  .research-box {
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 170px;
    overflow-y: auto;
  }
  .research-box-title {
    font-family: var(--font-title);
    font-size: var(--fs-sm);
    font-weight: 600;
    letter-spacing: 0.05em;
    color: var(--text);
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .research-box-heading {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .outline-item.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
  .outline-item.active .outline-dot {
    transform: scale(1.25);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .outline-item.is-turn .outline-dot {
    background: var(--ok);
  }
  .outline-turn-tag {
    font-size: var(--fs-xs);
    font-weight: 600;
    padding: 0 4px;
    border-radius: var(--r-sm);
    background: var(--ok-soft);
    color: var(--ok);
    flex-shrink: 0;
  }
  .outline-filter-btn {
    background: transparent;
    border: 1px solid var(--border);
    border-radius: var(--r-sm);
    color: var(--muted);
    font-size: var(--fs-xs);
    padding: 1px 6px;
    cursor: var(--ccp-cursor-pointer, pointer);
    font-family: inherit;
  }
  .outline-filter-btn.active {
    background: var(--warn-soft);
    border-color: var(--warn-border);
    color: var(--warn);
  }
  .queue-thumb {
    width: 48px;
    height: 48px;
    object-fit: cover;
    border-radius: var(--r-md);
    border: 1px solid var(--border);
    margin-top: 4px;
    display: block;
  }
  .card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: auto;
    padding-top: 4px;
  }
  .card-primary-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .tag-quiet {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--fs-xs);
    color: var(--muted);
    background: var(--panel-2);
    padding: 1px 7px;
    border-radius: var(--r-sm);
  }
  .tag-quiet.var {
    color: var(--warn);
    background: var(--warn-soft);
    font-weight: 500;
  }
  .more-menu { position: relative; display: inline-block; }
  .more-menu > summary { list-style: none; }
  .more-menu > summary::-webkit-details-marker { display: none; }
  .more-btn {
    width: 28px;
    height: 28px;
    border-radius: var(--r-md);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: 1px solid transparent;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 200ms ease, color 200ms ease, border-color 200ms ease;
  }
  .more-btn:hover, .more-menu[open] .more-btn {
    background: var(--panel-2);
    border-color: var(--border);
    color: var(--text);
  }
  .more-popover {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    min-width: 148px;
    background: var(--panel-solid);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-lg);
    padding: 4px;
    z-index: 1200;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .more-item {
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--r-md);
    padding: 6px 10px;
    font-size: var(--fs-sm);
    font-family: inherit;
    color: var(--text);
    cursor: var(--ccp-cursor-pointer, pointer);
    display: flex;
    align-items: center;
    gap: 7px;
    transition: background-color 200ms ease;
  }
  .more-item:hover { background: var(--panel-hover); }
  .more-item.danger { color: var(--danger); }
  .more-item.danger:hover { background: var(--danger-soft); }
  .more-sep { height: 1px; background: var(--border); margin: 3px 6px; }
  .star-btn {
    background: transparent;
    border: none;
    padding: 0 2px;
    font-size: var(--fs-md);
    line-height: 1;
    color: var(--tertiary);
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: color 200ms ease;
  }
  .star-btn:hover { color: var(--warn); }
  .star-btn.active { color: var(--warn); }
  .card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .conv-check {
    width: 15px;
    height: 15px;
    accent-color: var(--accent);
    cursor: var(--ccp-cursor-pointer, pointer);
    flex-shrink: 0;
  }
  .batch-bar {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    background: var(--panel);
    border: 1px solid var(--accent-border);
    border-radius: var(--r-lg);
    padding: 8px 12px;
    margin-bottom: 12px;
  }
  .batch-bar.show { display: flex; }
  .sidebar-footer {
    margin-top: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .sidebar-footer .btn { flex: 1; text-align: center; }
  .status-banner {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-bottom: 14px;
  }
  @media (max-width: 520px) { .status-banner { grid-template-columns: 1fr; } }
  .status-card {
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .status-card-title { font-size: var(--fs-xs); font-weight: 600; color: var(--muted); display: flex; align-items: center; gap: 6px; }
  .status-card-val { font-size: var(--fs-md); font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
  .status-card-sub { font-size: var(--fs-xs); color: var(--muted); }
  .settings-group {
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    overflow: hidden;
    margin-bottom: 12px;
  }
  .settings-group-title {
    font-family: var(--font-title);
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.10em;
    margin: 0 0 6px 4px;
  }
  .settings-advanced-details {
    margin-top: 8px;
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--panel-2);
    overflow: hidden;
  }
  .settings-advanced-summary {
    list-style: none;
    cursor: var(--ccp-cursor-pointer, pointer);
    padding: 10px 13px;
    font-size: var(--fs-sm);
    font-weight: 600;
    color: var(--muted);
    display: flex;
    align-items: center;
    gap: 6px;
    user-select: none;
  }
  .settings-advanced-summary::-webkit-details-marker { display: none; }
  .settings-advanced-summary::before {
    content: "▸";
    display: inline-block;
    font-size: var(--fs-xs);
    transition: transform 200ms ease;
  }
  .settings-advanced-details[open] > .settings-advanced-summary::before {
    transform: rotate(90deg);
  }
  .settings-advanced-details[open] > .settings-advanced-summary {
    color: var(--text);
    border-bottom: 1px solid var(--border);
  }
  .settings-advanced-body {
    padding: 10px 10px 2px;
  }
  .settings-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 13px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .settings-row:last-child { border-bottom: none; }
  .settings-row.is-anchor-highlight {
    animation: settingsAnchorPulse 1.8s ease-out;
  }
  @keyframes settingsAnchorPulse {
    0% {
      background: color-mix(in srgb, var(--accent, #2563eb) 16%, transparent);
      box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent, #2563eb) 65%, transparent);
    }
    70% {
      background: color-mix(in srgb, var(--accent, #2563eb) 10%, transparent);
      box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent, #2563eb) 40%, transparent);
    }
    100% {
      background: transparent;
      box-shadow: inset 0 0 0 1.5px transparent;
    }
  }
  .settings-row.has-visible-sub { border-bottom: none; padding-bottom: 8px; }
  .settings-sub-row {
    position: relative;
    padding: 8px 13px 10px 36px;
    background: color-mix(in srgb, var(--text) 2.8%, transparent);
  }
  .settings-sub-row::before {
    content: "";
    position: absolute;
    left: 19px;
    top: 0;
    width: 10px;
    height: 17px;
    border-left: 1.5px solid var(--border-strong);
    border-bottom: 1.5px solid var(--border-strong);
    border-bottom-left-radius: 5px;
    pointer-events: none;
  }
  .settings-sub-row::after {
    content: "";
    position: absolute;
    top: 0;
    left: 36px;
    right: 13px;
    height: 1px;
    background: color-mix(in srgb, var(--border) 75%, transparent);
    pointer-events: none;
  }
  .settings-sub-row .settings-row-label { font-size: var(--fs-sm); opacity: 0.92; }
  .settings-sub-row .settings-row-desc { opacity: 0.88; }
  .settings-sub-row .hig-switch { transform: scale(0.88); transform-origin: right center; }
  .settings-row-info { flex: 1; min-width: 180px; }
  .settings-row-label { font-size: var(--fs-md); font-weight: 500; color: var(--text); }
  .settings-row-desc { font-size: var(--fs-xs); color: var(--muted); margin-top: 1px; }
  .settings-row-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .profile-dropdown { position: relative; }
  .profile-dropdown-btn { display: inline-flex; align-items: center; gap: 6px; min-width: 190px; justify-content: space-between; }
  .profile-dropdown-caret { color: var(--muted); font-size: var(--fs-xs); }
  .profile-dropdown-menu {
    /* fixed + JS positioning: escapes overflow:hidden ancestors (.settings-group /
       .settings-advanced-details) that clipped the menu; flips up near viewport bottom */
    position: fixed; z-index: 9999;
    width: 280px; max-height: 264px; overflow-y: auto;
    background: var(--panel-solid); border: 1px solid var(--border-strong);
    border-radius: var(--r-lg); box-shadow: var(--shadow-lg); padding: 4px;
    display: flex; flex-direction: column; gap: 1px;
  }
  .profile-dropdown-menu[hidden] { display: none; }
  .profile-dropdown-item {
    width: 100%; text-align: left; background: transparent; border: none;
    border-radius: var(--r-md); padding: 7px 10px; font-family: inherit;
    color: var(--text); cursor: var(--ccp-cursor-pointer, pointer); display: flex; flex-direction: column; gap: 1px;
  }
  .profile-dropdown-item:hover { background: var(--panel-hover); }
  .profile-dropdown-item.active { background: var(--accent-soft); }
  .profile-dropdown-item .pd-label { font-size: var(--fs-sm); font-weight: 500; color: var(--text); }
  .profile-dropdown-item .pd-desc { font-size: var(--fs-xs); color: var(--muted); }
  ::-webkit-scrollbar { width: 7px; height: 7px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; border: 2px solid transparent; background-clip: content-box; }
  ::-webkit-scrollbar-thumb:hover { background: var(--tertiary); border: 2px solid transparent; background-clip: content-box; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { transition: none !important; animation: none !important; }
  }

  @media print {
    body { background: #fff !important; color: #111 !important; }
    body::before, body::after { display: none !important; }
    header, .toolbar, #mdInput, .preview-pane-left, .preview-splitter, .preview-outline, #view-prompts, #view-conversations, #view-queue, #toast, dialog { display: none !important; }
    body.preview-tab-active, body.preview-tab-active main, #view-preview, .preview-layout, .preview-split, .preview-pane-right, .preview-box { height: auto !important; max-height: none !important; overflow: visible !important; }
    #view-preview { display: block !important; }
    main { padding: 0 !important; max-width: 100% !important; }
    .preview-layout { display: block !important; }
    .preview-box {
      background: #fff !important;
      color: #111 !important;
      border: none !important;
      padding: 0 !important;
      min-height: auto !important;
      overflow: visible !important;
    }
    .preview-box pre, .preview-box .mermaid {
      background: #f5f7fa !important;
      color: #111 !important;
      border: 1px solid #d0d7de !important;
    }
  }
  .queue-composer-card { overflow: visible !important; position: relative; z-index: 30; background: var(--panel-solid); backdrop-filter: none; -webkit-backdrop-filter: none; }
  .unified-input-box { position: relative; overflow: visible !important; }
  .session-continue-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 8px;
    padding: 8px 12px;
    border-radius: 10px;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: var(--fs-sm);
    line-height: 1.4;
  }
  .session-continue-hint-text { flex: 1; min-width: 0; color: var(--text); }
  .session-continue-hint-actions { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .queue-heavy-task-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    margin: 4px 8px 0;
    border-radius: 8px;
    background: var(--panel-hover);
    border: 1px solid var(--border);
    font-size: var(--fs-xs);
    color: var(--muted);
  }
  .queue-heavy-task-hint-text { flex: 1; min-width: 0; }
  .queue-heavy-task-hint-actions { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
  .mcp-segment-stats-line {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    font-size: var(--fs-xs);
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .composer-cmd-popover {
    display: none;
    position: absolute;
    left: 0;
    right: auto;
    top: calc(100% + 4px);
    width: min(480px, 100%);
    min-width: min(280px, 100%);
    max-width: 100%;
    max-height: 312px;
    overflow: hidden;
    flex-direction: column;
    background: var(--panel-solid);
    color: var(--text);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--shadow-lg);
    z-index: 140;
    padding: 0;
  }
  .composer-cmd-popover.open { display: flex; }
  :root[data-theme="light"] .composer-cmd-popover {
    background: #FFFFFF;
    border-color: rgba(15, 23, 42, 0.11);
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06);
  }
  :root[data-theme="dark"] .composer-cmd-popover,
  :root:not([data-theme="light"]) .composer-cmd-popover {
    background: #1D1F25;
    border-color: rgba(255, 255, 255, 0.12);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.56), 0 2px 8px rgba(0, 0, 0, 0.36);
  }
  .composer-cmd-list {
    flex: 1 1 auto;
    min-height: 0;
    max-height: 274px;
    overflow-y: auto;
    padding: 6px;
  }
  .composer-cmd-group + .composer-cmd-group {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
  }
  .composer-cmd-group-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--tertiary, var(--muted));
    padding: 3px 9px 4px;
    letter-spacing: 0.02em;
    user-select: none;
  }
  .composer-cmd-item {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 7px 9px;
    border-radius: 8px;
    cursor: var(--ccp-cursor-pointer, pointer);
    font-size: 13px;
    line-height: 1.4;
    color: var(--text);
    transition: background-color 110ms ease;
  }
  .composer-cmd-item:hover,
  .composer-cmd-item.active {
    background: rgba(15, 23, 42, 0.065);
  }
  :root[data-theme="dark"] .composer-cmd-item:hover,
  :root[data-theme="dark"] .composer-cmd-item.active,
  :root:not([data-theme="light"]) .composer-cmd-item:hover,
  :root:not([data-theme="light"]) .composer-cmd-item.active {
    background: rgba(255, 255, 255, 0.085);
  }
  .composer-cmd-ico {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--muted);
    background: color-mix(in srgb, var(--panel-2) 85%, transparent);
  }
  .composer-cmd-ico.is-mcp {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .composer-cmd-ico.is-skill {
    color: var(--accent-2, var(--accent));
    background: color-mix(in srgb, var(--accent-2, var(--accent)) 12%, transparent);
  }
  .composer-cmd-ico.is-custom {
    color: var(--ok);
    background: var(--ok-soft);
  }
  .composer-cmd-item-main {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    align-items: baseline;
    gap: 7px;
    overflow: hidden;
  }
  .composer-cmd-name {
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .composer-cmd-desc {
    font-size: 12px;
    color: var(--muted);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .composer-cmd-tag {
    font-size: 10.5px;
    font-weight: 500;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--panel-2);
    border: 1px solid var(--border);
    color: var(--muted);
    flex-shrink: 0;
  }
  .composer-cmd-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 11px;
    border-top: 1px solid var(--border);
    background: color-mix(in srgb, var(--panel-2) 55%, var(--panel-solid));
    font-size: 11px;
    color: var(--tertiary, var(--muted));
    user-select: none;
    flex-shrink: 0;
  }
  .composer-cmd-foot-keys {
    white-space: nowrap;
    flex-shrink: 0;
    opacity: 0.86;
  }
  .queue-item.pending[draggable="true"] .queue-num { cursor: grab; }
  .queue-item.pending[draggable="true"] .queue-num:active { cursor: grabbing; }
  .queue-item.dragging { opacity: 0.42; }
  .queue-item.drop-before { box-shadow: inset 0 2.5px 0 var(--accent); }
  .queue-item.drop-after { box-shadow: inset 0 -2.5px 0 var(--accent); }
  .more-item:disabled { opacity: 0.38; cursor: not-allowed; pointer-events: none; }
  .prov-region-badge { font-size: 10.5px; padding: 1px 6px; border-radius: 6px; background: rgba(59,130,246,.12); color: var(--accent, #2563eb); font-weight: 600; white-space: nowrap; }
  .prov-brand-tabs-wrap { display: flex; align-items: center; margin: 4px 0 6px; }
  .prov-brand-tabs { display: inline-flex; }
  .prov-brand-tabs.is-compact {
    padding: 1.5px;
    border-radius: 7px;
    height: 22px;
    gap: 1px;
    flex-shrink: 0;
    background: var(--panel-2, rgba(15, 23, 42, 0.05));
    border: 1px solid var(--border);
  }
  .prov-brand-tabs.is-compact .prov-seg-btn {
    height: 17px;
    padding: 0 6px;
    font-size: 10.5px;
    line-height: 17px;
    border-radius: 5px;
  }
  .prov-unreg-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; border-radius: 8px; background: var(--panel-2); margin-bottom: 6px; font-size: 12px; }
  .prov-wb-guide { font-size: 11.5px; line-height: 1.55; padding: 8px 10px; border-radius: 8px; background: var(--panel-2); color: var(--muted); }
  .prov-region-choice-box { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--panel-2); display: flex; flex-direction: column; gap: 8px; }
  .gc-theme-confirm-dialog {
    padding: 0;
    border: none;
    background: transparent;
    max-width: min(380px, 92vw);
    width: 100%;
    overflow: visible;
    color: var(--text);
  }
  .gc-theme-confirm-dialog::backdrop {
    background: rgba(15, 23, 42, 0.42);
  }
  .gc-confirm-card {
    background: var(--panel-solid, #ffffff);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: 0 18px 44px rgba(0, 0, 0, 0.22);
    overflow: hidden;
  }
  .gc-confirm-head {
    padding: 14px 16px 6px;
  }
  .gc-confirm-title {
    margin: 0;
    font-size: 14.5px;
    font-weight: 600;
    color: var(--text);
  }
  .gc-confirm-body {
    padding: 4px 16px 14px;
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--muted);
    white-space: pre-line;
    word-break: break-word;
  }
  .gc-confirm-foot {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    padding: 10px 16px 12px;
    border-top: 1px solid var(--border);
    background: var(--panel-2, #fafafa);
  }

  /* ===== STAGE 1: UNIFIED HANDOFF PICKER & STRUCTURED CAPSULE ===== */
  .handoff-picker-dialog {
    padding: 16px;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: var(--panel-solid, var(--panel));
    color: var(--text);
    width: min(540px, 94vw);
    max-height: 82vh;
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.22);
  }
  .handoff-picker-dialog::backdrop { background: rgba(15, 23, 42, 0.38); }
  .handoff-picker-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }
  .handoff-picker-search-row { margin-bottom: 10px; }
  .handoff-picker-search-row input { width: 100%; }
  .handoff-picker-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 360px;
    overflow-y: auto;
  }
  .handoff-picker-row {
    width: 100%;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 11px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    cursor: var(--ccp-cursor-pointer, pointer);
    font-family: inherit;
    transition: border-color 160ms ease, background-color 160ms ease;
  }
  .handoff-picker-row:hover {
    border-color: var(--accent-border);
    background: var(--accent-soft);
  }
  .handoff-picker-row-main { min-width: 0; flex: 1; }
  .handoff-picker-row-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .handoff-picker-row-desc {
    margin-top: 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .handoff-choice-banner {
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    margin-bottom: 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .handoff-choice-source-title { font-size: 13px; color: var(--text); }
  .handoff-choice-reason {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--muted);
  }
  .handoff-choice-grid {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .handoff-choice-card {
    width: 100%;
    text-align: left;
    padding: 11px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    cursor: var(--ccp-cursor-pointer, pointer);
    font-family: inherit;
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: border-color 160ms ease, background-color 160ms ease;
  }
  .handoff-choice-card.is-primary {
    border-color: var(--accent-border);
    background: var(--accent-soft);
  }
  .handoff-choice-card:hover { border-color: var(--accent); }
  .handoff-choice-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
  }
  .handoff-choice-foot {
    display: flex;
    justify-content: flex-start;
    margin-top: 10px;
  }
  .handoff-meta-pill,
  .handoff-status-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    border: 1px solid var(--border);
    background: var(--panel);
    color: var(--muted);
    white-space: nowrap;
  }
  .handoff-status-pill.is-ready {
    color: var(--ok);
    border-color: var(--ok-border);
    background: var(--ok-soft);
  }
  .handoff-status-pill.is-warn,
  .handoff-status-pill.is-summarizing {
    color: var(--warn);
    border-color: var(--warn-border);
    background: var(--warn-soft);
  }
  .handoff-status-pill.is-failed {
    color: var(--danger);
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .ctx-attached-pill.handoff.is-summarizing {
    border-style: dashed;
    border-color: var(--warn-border);
  }
  .ctx-attached-pill.handoff.is-failed {
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .handoff-preview-head { flex-wrap: wrap; }
  .handoff-preview-title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }
  .handoff-fields-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 7px 10px;
  }
  @media (max-width: 600px) {
    .handoff-fields-grid { grid-template-columns: 1fr; }
  }
  .handoff-field-row {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .handoff-field-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
  }
  .handoff-field-input,
  .handoff-raw-textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 5px 8px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--panel);
    color: var(--text);
    font-family: inherit;
    font-size: 11.5px;
    line-height: 1.45;
    resize: vertical;
  }
  .handoff-raw-textarea {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .handoff-state-box {
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--panel);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .handoff-state-box.is-failed {
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .handoff-state-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
  }
  .handoff-state-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 2px;
  }

  /* ===== STAGE 2: ONE-SHOT SCHEDULED QUEUE SEND ===== */
  .queue-schedule-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px 10px 4px;
    border-top: 1px dashed var(--border);
  }
  .queue-schedule-mode-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .queue-schedule-seg {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 2px;
    background: var(--panel-2);
    gap: 2px;
  }
  .queue-sched-btn {
    border: none;
    background: transparent;
    color: var(--muted);
    font-size: 11.5px;
    font-family: inherit;
    padding: 2px 9px;
    border-radius: 6px;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background-color 150ms ease, color 150ms ease;
  }
  .queue-sched-btn.active {
    background: var(--panel-solid, var(--panel));
    color: var(--text);
    font-weight: 600;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .queue-sched-limit-hint.is-warn { color: var(--warn); font-weight: 600; }
  .queue-schedule-picker-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .queue-schedule-dt-picker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .queue-schedule-dt-picker.is-modal {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .queue-schedule-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .queue-schedule-field-lbl {
    font-size: 11.5px;
    color: var(--muted);
    font-weight: 500;
  }
  .queue-schedule-dt-input {
    font-size: 12px;
    height: 26px;
    padding: 2px 8px;
    border-radius: 7px;
    border: 1px solid var(--border-strong, var(--border));
    background: var(--panel);
    color: var(--text);
    font-family: inherit;
    box-sizing: border-box;
  }
  .queue-schedule-dt-picker.is-modal .queue-schedule-dt-input {
    height: 32px;
    font-size: 13px;
    width: 100%;
  }
  .queue-schedule-time-24h {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .gc-dt-picker {
    position: relative;
    display: inline-flex;
    align-items: center;
    width: 196px;
    height: 28px;
    border-radius: 8px;
    border: 1px solid var(--border-strong, var(--border));
    background: var(--panel);
    transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
    box-sizing: border-box;
  }
  .gc-dt-picker:hover {
    border-color: var(--accent-border, var(--accent));
  }
  .gc-dt-picker:focus-within,
  .gc-dt-picker.is-open {
    border-color: var(--accent);
    box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--accent) 18%, transparent);
  }
  .gc-dt-picker.is-modal {
    width: 100%;
    height: 34px;
    border-radius: 9px;
  }
  .gc-dt-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    color: var(--text);
    padding: 0 4px 0 9px;
    font-size: 12px;
    font-family: var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
    outline: none;
    box-sizing: border-box;
  }
  .gc-dt-picker.is-modal .gc-dt-input {
    font-size: 13px;
    padding: 0 6px 0 11px;
  }
  .gc-dt-input::placeholder {
    color: var(--muted);
    opacity: 0.72;
  }
  .gc-dt-trigger {
    appearance: none;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 100%;
    border: 0;
    border-left: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
    background: transparent;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    border-radius: 0 7px 7px 0;
    transition: color 120ms ease, background-color 120ms ease;
  }
  .gc-dt-picker.is-modal .gc-dt-trigger {
    width: 32px;
    border-radius: 0 8px 8px 0;
  }
  .gc-dt-trigger:hover,
  .gc-dt-picker.is-open .gc-dt-trigger {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .gc-dt-popover {
    position: absolute;
    left: 0;
    top: calc(100% + 6px);
    z-index: 120;
    display: flex;
    align-items: stretch;
    width: 368px;
    max-width: min(368px, calc(100vw - 24px));
    border-radius: 12px;
    border: 1px solid var(--border-strong, var(--border));
    background: var(--panel-solid, var(--panel));
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22), 0 2px 6px rgba(0, 0, 0, 0.08);
    overflow: hidden;
    user-select: none;
  }
  .gc-dt-popover[hidden] {
    display: none;
  }
  .gc-dt-popover.align-right {
    left: auto;
    right: 0;
  }
  .gc-dt-cal {
    flex: 1 1 218px;
    padding: 10px 10px 9px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .gc-dt-cal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 0 2px 2px;
  }
  .gc-dt-cal-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }
  .gc-dt-cal-nav {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .gc-dt-nav-btn {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--muted);
    height: 22px;
    min-width: 22px;
    padding: 0 5px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 500;
    cursor: var(--ccp-cursor-pointer, pointer);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .gc-dt-nav-btn:hover {
    background: var(--panel-2, rgba(128, 128, 128, 0.14));
    color: var(--text);
  }
  .gc-dt-cal-weekdays {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    text-align: center;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--muted);
    padding-bottom: 2px;
  }
  .gc-dt-cal-grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }
  .gc-dt-day {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--text);
    height: 26px;
    border-radius: 7px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    cursor: var(--ccp-cursor-pointer, pointer);
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 110ms ease, color 110ms ease;
  }
  .gc-dt-day:hover {
    background: var(--panel-2, rgba(128, 128, 128, 0.14));
  }
  .gc-dt-day.is-other-month {
    color: var(--muted);
    opacity: 0.45;
  }
  .gc-dt-day.is-today {
    color: var(--accent);
    font-weight: 600;
  }
  .gc-dt-day.is-today::after {
    content: "";
    position: absolute;
    bottom: 2px;
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: currentColor;
  }
  .gc-dt-day.is-selected {
    background: var(--accent);
    color: #fff;
    font-weight: 600;
  }
  .gc-dt-day.is-selected.is-today::after {
    background: rgba(255, 255, 255, 0.85);
  }
  .gc-dt-time-pane {
    flex: 0 0 144px;
    border-left: 1px solid var(--border);
    background: color-mix(in srgb, var(--panel-2, var(--panel)) 55%, transparent);
    display: flex;
    flex-direction: column;
    padding: 8px 6px 6px;
    min-width: 0;
  }
  .gc-dt-time-head {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    text-align: center;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--muted);
    padding-bottom: 5px;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
    margin-bottom: 4px;
  }
  .gc-dt-time-cols {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    height: 186px;
    min-height: 0;
  }
  .gc-dt-time-col {
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding-right: 1px;
    scrollbar-width: thin;
  }
  .gc-dt-time-opt {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--text);
    font-family: var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    height: 24px;
    flex: 0 0 24px;
    border-radius: 6px;
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: center;
    transition: background-color 100ms ease, color 100ms ease;
  }
  .gc-dt-time-opt:hover {
    background: var(--panel-2, rgba(128, 128, 128, 0.16));
  }
  .gc-dt-time-opt.is-selected {
    background: var(--accent);
    color: #fff;
    font-weight: 600;
  }
  #scheduleRescheduleDialog {
    overflow: visible;
  }
  #scheduleRescheduleDialog .gc-confirm-card {
    overflow: visible;
    width: min(410px, calc(100vw - 32px));
  }
  .q-sched-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-bottom: 3px;
    font-size: 11.5px;
  }
  .q-sched-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--muted);
  }
  .q-sched-badge.is-scheduled {
    color: var(--accent);
    border-color: var(--accent-border);
    background: var(--accent-soft);
  }
  .q-sched-badge.is-sending {
    color: var(--warn);
    border-color: var(--warn-border);
    background: var(--warn-soft);
  }
  .q-sched-badge.is-sent {
    color: var(--ok);
    border-color: var(--ok-border);
    background: var(--ok-soft);
  }
  .q-sched-badge.is-late {
    color: var(--warn);
    border-color: var(--warn-border);
    background: var(--warn-soft);
  }
  .q-sched-badge.is-expired,
  .q-sched-badge.is-failed {
    color: var(--danger);
    border-color: var(--danger-border);
    background: var(--danger-soft);
  }
  .q-sched-badge.is-cancelled {
    color: var(--muted);
    border-color: var(--border);
    background: var(--panel-2);
  }
  .q-sched-time {
    color: var(--text);
    font-variant-numeric: tabular-nums;
    font-weight: 500;
    white-space: nowrap;
  }
  .q-sched-time.is-clickable {
    cursor: var(--ccp-cursor-pointer, pointer);
    text-decoration: underline dotted;
    text-underline-offset: 2px;
  }
  .q-sched-time.is-clickable:hover {
    color: var(--accent);
  }
  .q-sched-countdown {
    color: var(--accent);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .q-sched-master-off {
    color: var(--warn);
    font-size: 11px;
  }
  .queue-item.is-scheduled-card {
    flex-wrap: wrap;
    row-gap: 8px;
  }
  .queue-item.is-scheduled-card .queue-body {
    flex: 1 1 200px;
    min-width: 180px;
  }
  .queue-item.is-scheduled-card .queue-row-actions {
    flex: 1 1 100%;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 5px;
    padding-top: 6px;
    border-top: 1px dashed var(--border);
  }
  .unified-composer-footer {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .unified-composer-footer-right {
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  /* ===== CHOUCHOUPAW SIDEBAR + MAGPIE SETTINGS SHELL ===== */
  :root {
    --sidebar-w: 200px;
    --sidebar-bg: #F3F4F6;
    --sidebar-hover: rgba(15, 23, 42, 0.055);
    --sidebar-active-bg: #FFFFFF;
    --sidebar-active-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
    --ui-font-scale: 1;
  }
  :root[data-theme="dark"],
  :root[data-style="song"][data-theme="dark"],
  :root[data-style="ink"][data-theme="dark"] {
    --sidebar-bg: #0A0A0B;
    --sidebar-hover: rgba(255, 255, 255, 0.065);
    --sidebar-active-bg: #1B1C20;
    --sidebar-active-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  }
  :root[data-style="song"][data-theme="light"],
  :root[data-style="ink"][data-theme="light"] {
    --sidebar-bg: #F3F4F6;
    --sidebar-hover: rgba(15, 23, 42, 0.055);
    --sidebar-active-bg: #FFFFFF;
  }

  /* Custom accent palettes (all cool/neutral, zero yellow tint) */
  :root[data-accent="indigo"] { --accent: #4F46E5; --accent-soft: rgba(79, 70, 229, 0.12); --accent-border: rgba(79, 70, 229, 0.34); }
  :root[data-accent="blue"]   { --accent: #2563EB; --accent-soft: rgba(37, 99, 235, 0.12); --accent-border: rgba(37, 99, 235, 0.34); }
  :root[data-accent="emerald"]{ --accent: #059669; --accent-soft: rgba(5, 150, 105, 0.12); --accent-border: rgba(5, 150, 105, 0.34); }
  :root[data-accent="violet"] { --accent: #7C3AED; --accent-soft: rgba(124, 58, 237, 0.12); --accent-border: rgba(124, 58, 237, 0.34); }
  :root[data-accent="crimson"]{ --accent: #DC2626; --accent-soft: rgba(220, 38, 38, 0.12); --accent-border: rgba(220, 38, 38, 0.34); }
  :root[data-theme="dark"][data-accent="indigo"] { --accent: #818CF8; --accent-soft: rgba(129, 140, 248, 0.18); --accent-border: rgba(129, 140, 248, 0.42); }
  :root[data-theme="dark"][data-accent="blue"]   { --accent: #60A5FA; --accent-soft: rgba(96, 165, 250, 0.18); --accent-border: rgba(96, 165, 250, 0.42); }
  :root[data-theme="dark"][data-accent="emerald"]{ --accent: #34D399; --accent-soft: rgba(52, 211, 153, 0.16); --accent-border: rgba(52, 211, 153, 0.40); }
  :root[data-theme="dark"][data-accent="violet"] { --accent: #A78BFA; --accent-soft: rgba(167, 139, 250, 0.18); --accent-border: rgba(167, 139, 250, 0.42); }
  :root[data-theme="dark"][data-accent="crimson"]{ --accent: #F87171; --accent-soft: rgba(248, 113, 113, 0.18); --accent-border: rgba(248, 113, 113, 0.42); }
  .app-topbar .style-quick-btn { margin-bottom: 0; }

  /* Collapsed-to-topbar mode (Magpie-style horizontal tabs in top bar) */
  .app-shell.is-topbar-mode .app-sidebar { display: none; }
  .topbar-left-flex {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }
  .topbar-brand {
    font-family: var(--font-brand);
    font-weight: 600;
    font-size: 15px;
    letter-spacing: 0.04em;
    color: var(--text);
    white-space: nowrap;
    margin-right: 10px;
  }
  .topbar-brand[hidden],
  .topbar-expand-btn[hidden],
  .topbar-breadcrumb[hidden],
  .topbar-flat-tabs[hidden],
  .topbar-more-wrap[hidden],
  #btnTopbarSettings[hidden] { display: none !important; }
  .topbar-flat-tabs {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .topbar-flat-tabs::-webkit-scrollbar { display: none; }
  .topbar-flat-tabs .sidebar-nav-item.tab-btn {
    width: auto;
    padding: 5px 11px;
    border-radius: 7px;
    font-size: 13px;
    gap: 5px;
    flex-shrink: 0;
  }
  .topbar-flat-tabs .sidebar-nav-item.tab-btn .sidebar-nav-ico,
  .topbar-flat-tabs .sidebar-nav-item.tab-btn .sidebar-drag-handle {
    display: none;
  }
  .topbar-flat-tabs .sidebar-nav-item.tab-btn.active {
    background: var(--panel-solid);
    border-color: var(--border);
    color: var(--text);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  :root[data-theme="dark"] .topbar-flat-tabs .sidebar-nav-item.tab-btn.active {
    background: #2C2D31;
    border-color: rgba(255, 255, 255, 0.12);
    color: #F5F5F5;
  }
  .topbar-more-wrap {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
  .topbar-more-btn {
    border: 0;
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    font-family: inherit;
    padding: 5px 9px;
    border-radius: 7px;
    cursor: var(--ccp-cursor-pointer, pointer);
    line-height: 1.3;
    white-space: nowrap;
  }
  .topbar-more-btn:hover { background: var(--sidebar-hover); color: var(--text); }
  .topbar-more-btn.active { color: var(--text); font-weight: 600; }
  .topbar-more-btn.expanded {
    color: var(--border-strong);
    padding: 5px 4px;
    font-weight: 400;
  }
  :root[data-theme="dark"] .topbar-more-btn.expanded,
  :root:not([data-theme="light"]) .topbar-more-btn.expanded {
    color: #A78BFA;
    font-weight: 600;
  }
  .topbar-more-btn.expanded:hover { color: var(--text); background: var(--sidebar-hover); }
  :root[data-theme="dark"] .topbar-more-btn.expanded:hover,
  :root:not([data-theme="light"]) .topbar-more-btn.expanded:hover { color: #C4B5FD; }
  .topbar-secondary-tabs {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .topbar-secondary-tabs[hidden] { display: none !important; }
  .topbar-secondary-tabs .sidebar-nav-item.tab-btn {
    width: auto;
    padding: 5px 11px;
    border-radius: 7px;
    font-size: 13px;
    gap: 5px;
    flex-shrink: 0;
  }
  .topbar-secondary-tabs .sidebar-nav-item.tab-btn .sidebar-nav-ico,
  .topbar-secondary-tabs .sidebar-nav-item.tab-btn .sidebar-drag-handle {
    display: none;
  }
  .topbar-secondary-tabs .sidebar-nav-item.tab-btn.active {
    background: var(--panel-solid);
    border-color: var(--border);
    color: var(--text);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  :root[data-theme="dark"] .topbar-secondary-tabs .sidebar-nav-item.tab-btn.active {
    background: #2C2D31;
    border-color: rgba(255, 255, 255, 0.12);
    color: #F5F5F5;
  }

  html { font-size: calc(16px * var(--ui-font-scale, 1)); }
  body.reduced-motion, body.reduced-motion *, body.reduced-motion *::before, body.reduced-motion *::after {
    transition: none !important;
    animation: none !important;
  }

  .app-shell {
    display: flex;
    min-height: 100vh;
    width: 100%;
    position: relative;
  }
  .app-sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    height: 100dvh;
    width: var(--sidebar-w);
    min-width: 60px;
    max-width: min(340px, 48vw);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--sidebar-bg);
    border-right: 1px solid var(--border);
    z-index: 210;
    user-select: none;
    transition: width 160ms var(--ease-out), min-width 160ms var(--ease-out);
  }
  .app-sidebar.is-resizing { transition: none !important; }
  .app-sidebar.is-collapsed,
  .app-sidebar.is-auto-collapsed {
    width: 60px !important;
    min-width: 60px !important;
  }
  .sidebar-head {
    height: 48px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .app-sidebar.is-collapsed .sidebar-head,
  .app-sidebar.is-auto-collapsed .sidebar-head {
    justify-content: center;
    padding: 0 6px;
  }
  .sidebar-toggle-btn {
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: var(--ccp-cursor-pointer, pointer);
    flex-shrink: 0;
  }
  .sidebar-toggle-btn:hover { background: var(--sidebar-hover); color: var(--text); }
  .sidebar-brand {
    font-family: var(--font-brand);
    font-weight: 600;
    font-size: 15px;
    letter-spacing: 0.04em;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .app-sidebar.is-collapsed .sidebar-brand,
  .app-sidebar.is-auto-collapsed .sidebar-brand { display: none; }

  .sidebar-nav-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 4px 8px 8px;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .sidebar-group { display: flex; flex-direction: column; gap: 2px; }
  .sidebar-group[hidden] { display: none; }
  .sidebar-group-head {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    padding: 4px 8px 3px;
    border: 0;
    background: transparent;
    color: var(--tertiary);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    cursor: var(--ccp-cursor-pointer, pointer);
    border-radius: var(--r-md);
    text-align: left;
  }
  .sidebar-group-head:hover { color: var(--muted); background: var(--sidebar-hover); }
  .sidebar-group-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sidebar-group-meta {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 10.5px;
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .sidebar-group-meta:empty { display: none; }
  .sidebar-group-caret {
    font-size: 11px;
    opacity: 0.7;
    transition: transform 140ms ease;
    line-height: 1;
  }
  .sidebar-group.is-group-collapsed .sidebar-group-caret { transform: rotate(-90deg); }
  .sidebar-group.is-group-collapsed .sidebar-group-list { display: none; }
  .app-sidebar.is-collapsed .sidebar-group-head,
  .app-sidebar.is-auto-collapsed .sidebar-group-head {
    display: none;
  }
  .app-sidebar.is-collapsed .sidebar-group.is-group-collapsed .sidebar-group-list,
  .app-sidebar.is-auto-collapsed .sidebar-group.is-group-collapsed .sidebar-group-list {
    display: flex;
  }

  .sidebar-group-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 4px;
  }
  .sidebar-group-list[hidden] { display: none; }

  .sidebar-nav-item.tab-btn {
    position: relative;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 9px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0.01em;
    text-align: left;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
  }
  .sidebar-nav-item.tab-btn::after { content: none !important; display: none !important; }
  .sidebar-nav-item.tab-btn:hover {
    background: var(--sidebar-hover);
    color: var(--text);
  }
  .sidebar-nav-item.tab-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--text);
    font-weight: 600;
    box-shadow: var(--sidebar-active-shadow);
  }
  .sidebar-nav-item.tab-btn.active .sidebar-nav-ico { color: var(--accent); }
  .sidebar-nav-item.is-dragging { opacity: 0.42; }
  .sidebar-nav-item.drag-over-before::before,
  .sidebar-nav-item.drag-over-after::before {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
    pointer-events: none;
  }
  .sidebar-nav-item.drag-over-before::before { top: -2px; }
  .sidebar-nav-item.drag-over-after::before { bottom: -2px; }
  .sidebar-group-list.drag-over-empty {
    background: var(--accent-soft);
    border-radius: 8px;
    min-height: 28px;
  }
  .sidebar-nav-ico {
    width: 16px;
    height: 16px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    opacity: 0.88;
  }
  .sidebar-nav-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sidebar-drag-handle {
    font-size: 11px;
    color: var(--tertiary);
    opacity: 0;
    cursor: grab;
    margin-left: 2px;
    letter-spacing: -1px;
    transition: opacity 120ms ease;
  }
  .sidebar-nav-item:hover .sidebar-drag-handle { opacity: 0.72; }
  .sidebar-nav-item .tab-count-badge {
    margin-left: auto;
    font-size: 11px;
    line-height: 1.2;
  }
  .app-sidebar.is-collapsed .sidebar-nav-item.tab-btn,
  .app-sidebar.is-auto-collapsed .sidebar-nav-item.tab-btn {
    justify-content: center;
    padding: 8px 0;
  }
  .app-sidebar.is-collapsed .sidebar-nav-label,
  .app-sidebar.is-auto-collapsed .sidebar-nav-label,
  .app-sidebar.is-collapsed .sidebar-drag-handle,
  .app-sidebar.is-auto-collapsed .sidebar-drag-handle,
  .app-sidebar.is-collapsed .sidebar-settings-chevron,
  .app-sidebar.is-auto-collapsed .sidebar-settings-chevron,
  .app-sidebar.is-collapsed .sidebar-status-text,
  .app-sidebar.is-auto-collapsed .sidebar-status-text {
    display: none;
  }
  .app-sidebar.is-collapsed .sidebar-nav-item .tab-count-badge,
  .app-sidebar.is-auto-collapsed .sidebar-nav-item .tab-count-badge {
    position: absolute;
    top: 3px;
    right: 6px;
    margin: 0;
    font-size: 9px;
    padding: 0 4px;
    min-width: 14px;
  }

  /* Sidebar Footer: Settings Drawer + Update Row + Settings Button + Status Line */
  .sidebar-footer {
    flex-shrink: 0;
    border-top: 1px solid var(--border);
    padding: 8px 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    background: var(--sidebar-bg);
  }
  .sidebar-settings-drawer {
    display: flex;
    flex-direction: column;
    gap: 1px;
    max-height: 44vh;
    overflow-y: auto;
    padding-bottom: 6px;
    margin-bottom: 4px;
    border-bottom: 1px solid var(--border);
  }
  .sidebar-settings-drawer[hidden] { display: none; }
  .sidebar-settings-drawer .settings-nav-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 9px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: transparent;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 500;
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: left;
  }
  .sidebar-settings-drawer .settings-nav-item:hover {
    background: var(--sidebar-hover);
    color: var(--text);
  }
  .sidebar-settings-drawer .settings-nav-item.active {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--text);
    font-weight: 600;
  }
  .sidebar-settings-drawer .settings-nav-item.active .sidebar-nav-ico { color: var(--accent); }
  .app-sidebar.is-collapsed .sidebar-settings-drawer .settings-nav-item,
  .app-sidebar.is-auto-collapsed .sidebar-settings-drawer .settings-nav-item {
    justify-content: center;
    padding: 7px 0;
  }

  .sidebar-update-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--accent-soft);
    border: 1px solid var(--accent-border);
    font-size: 11.5px;
    color: var(--text);
  }
  .sidebar-update-row[hidden] { display: none; }
  .sidebar-update-ver {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }
  .app-sidebar.is-collapsed .sidebar-update-row,
  .app-sidebar.is-auto-collapsed .sidebar-update-row { display: none; }

  .sidebar-settings-btn {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 9px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: left;
  }
  .sidebar-settings-btn:hover { background: var(--sidebar-hover); }
  .sidebar-settings-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    font-weight: 600;
  }
  .sidebar-settings-chevron {
    margin-left: auto;
    font-size: 12px;
    color: var(--muted);
    transition: transform 140ms ease;
  }
  .sidebar-settings-btn[aria-expanded="true"] .sidebar-settings-chevron { transform: rotate(180deg); }
  .app-sidebar.is-collapsed .sidebar-settings-btn,
  .app-sidebar.is-auto-collapsed .sidebar-settings-btn {
    justify-content: center;
    padding: 8px 0;
  }

  .sidebar-status-line {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    padding: 5px 9px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--muted);
    font-size: 11.5px;
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: left;
  }
  .sidebar-status-line:hover { background: var(--sidebar-hover); color: var(--text); }
  .sidebar-status-line[hidden] { display: none; }
  .sidebar-status-line.is-error { color: var(--danger); font-weight: 500; }
  .sidebar-status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--ok);
  }
  .sidebar-status-dot.ok { background: #22C55E; }
  .sidebar-status-dot.warn { background: var(--warn); }
  .sidebar-status-dot.error { background: var(--danger); }
  .sidebar-status-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .app-sidebar.is-collapsed .sidebar-status-line,
  .app-sidebar.is-auto-collapsed .sidebar-status-line {
    justify-content: center;
    padding: 6px 0;
  }

  .sidebar-mcp-layers {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 4px;
    width: 100%;
    padding: 4px 4px 2px;
    box-sizing: border-box;
  }
  .sidebar-mcp-layers[hidden] { display: none; }
  .sidebar-mcp-layers .mcp-layer-item {
    margin: 0;
    padding: 3px 5px;
    gap: 4px;
    font-size: 11px;
    line-height: 1.25;
    border-radius: 6px;
  }
  .sidebar-mcp-layers .mcp-layer-ico {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
  }
  .app-sidebar.is-collapsed .sidebar-mcp-layers,
  .app-sidebar.is-auto-collapsed .sidebar-mcp-layers {
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 4px 0;
  }
  .app-sidebar.is-collapsed .sidebar-mcp-layers .mcp-layer-k,
  .app-sidebar.is-collapsed .sidebar-mcp-layers .mcp-layer-v,
  .app-sidebar.is-auto-collapsed .sidebar-mcp-layers .mcp-layer-k,
  .app-sidebar.is-auto-collapsed .sidebar-mcp-layers .mcp-layer-v {
    display: none;
  }

  .sidebar-resizer {
    position: absolute;
    top: 0;
    right: -5px;
    width: 10px;
    height: 100%;
    cursor: col-resize !important;
    z-index: 220;
  }
  .sidebar-resizer::after {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 4px;
    width: 2px;
    background: transparent;
    transition: background 120ms ease, opacity 120ms ease;
  }
  .sidebar-resizer:hover::after,
  .app-sidebar.is-resizing .sidebar-resizer::after {
    background: var(--accent);
    opacity: 0.75;
  }
  body.is-sidebar-resizing,
  body.is-sidebar-resizing * {
    cursor: col-resize !important;
    user-select: none !important;
  }

  /* Right main column & slim 48px topbar */
  .app-main-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .app-topbar {
    height: 48px;
    padding: 0 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--header-bg);
    border-bottom: 1px solid var(--border);
  }
  .topbar-breadcrumb {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13.5px;
    min-width: 0;
  }
  .topbar-group-label { color: var(--muted); font-weight: 500; }
  .topbar-sep { color: var(--tertiary); }
  .topbar-page-label { color: var(--text); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .topbar-icon-btn {
    border-color: transparent;
    background: transparent;
    color: var(--muted);
  }
  .topbar-icon-btn:hover { color: var(--text); background: var(--panel-2); border-color: var(--border); }
  .topbar-update-btn { border-radius: 999px; padding: 3px 10px; font-size: 12px; }

  /* Theme quick menu popover */
  .theme-quick-wrap { position: relative; }
  .theme-quick-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 224px;
    padding: 10px;
    border-radius: 10px;
    background: var(--panel-solid);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-lg);
    z-index: 350;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .theme-quick-menu[hidden] { display: none; }
  .theme-quick-section-label { font-size: 11px; color: var(--muted); font-weight: 600; }
  .theme-quick-seg {
    display: flex;
    gap: 4px;
    background: var(--panel-2);
    padding: 3px;
    border-radius: 8px;
  }
  .theme-quick-opt {
    flex: 1;
    border: 0;
    border-radius: 6px;
    padding: 5px 6px;
    font-size: 12px;
    background: transparent;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    font-family: inherit;
  }
  .theme-quick-opt:hover { color: var(--text); }
  .theme-quick-opt.active {
    background: var(--panel-solid);
    color: var(--text);
    font-weight: 600;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
  }

  /* Sidebar right-click context menu */
  .sidebar-ctx-menu {
    position: fixed;
    min-width: 156px;
    padding: 4px;
    border-radius: 9px;
    background: var(--panel-solid);
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-lg);
    z-index: 9999;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .sidebar-ctx-menu[hidden] { display: none; }
  .sidebar-ctx-item {
    border: 0;
    background: transparent;
    color: var(--text);
    font-size: 12.5px;
    font-family: inherit;
    padding: 6px 10px;
    border-radius: 6px;
    text-align: left;
    cursor: var(--ccp-cursor-pointer, pointer);
  }
  .sidebar-ctx-item:hover:not(:disabled) { background: var(--panel-hover); }
  .sidebar-ctx-item:disabled { opacity: 0.4; cursor: not-allowed; }
  .sidebar-ctx-item.danger { color: var(--danger); }
  .sidebar-ctx-sep { height: 1px; background: var(--border); margin: 3px 6px; }

  /* Full-page Magpie-style Settings */
  .settings-page-wrap {
    max-width: 920px;
    margin: 0 auto;
    width: 100%;
  }
  .settings-page-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }
  .settings-page-title-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .settings-page-title {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    color: var(--text);
  }
  .settings-saved-hint {
    font-size: 11.5px;
    color: var(--ok);
    background: var(--ok-soft);
    border: 1px solid var(--ok-border);
    padding: 2px 8px;
    border-radius: 999px;
  }
  .settings-saved-hint[hidden] { display: none; }
  .settings-search-box {
    position: relative;
    display: flex;
    align-items: center;
    width: 240px;
    max-width: 100%;
  }
  .settings-search-ico {
    position: absolute;
    left: 11px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--tertiary);
    pointer-events: none;
    z-index: 1;
  }
  .settings-search-box input,
  .settings-search-box #settingsSearchInput {
    width: 100%;
    padding: 6px 28px 6px 32px;
    font-size: 12.5px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--panel-solid);
    color: var(--text);
    box-sizing: border-box;
    -webkit-appearance: none;
    appearance: none;
  }
  .settings-search-box #settingsSearchInput::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }
  .settings-search-clear {
    position: absolute;
    right: 6px;
    border: 0;
    background: transparent;
    color: var(--muted);
    cursor: var(--ccp-cursor-pointer, pointer);
    font-size: 14px;
    line-height: 1;
    padding: 2px 4px;
  }
  .settings-search-clear[hidden] { display: none; }
  .settings-search-results {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 16px;
  }
  .settings-search-results[hidden] { display: none; }
  .settings-search-hit {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 13px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--panel-solid);
    color: var(--text);
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: left;
    font-family: inherit;
  }
  .settings-search-hit:hover { border-color: var(--accent-border); background: var(--panel-hover); }
  .settings-search-hit-cat {
    font-size: 11px;
    color: var(--accent);
    background: var(--accent-soft);
    padding: 2px 7px;
    border-radius: 999px;
    flex-shrink: 0;
  }
  .settings-eff-tag {
    display: inline-block;
    margin-left: 6px;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--tertiary);
    background: var(--panel-2);
    border: 1px solid var(--border);
    padding: 0 5px;
    border-radius: 4px;
    vertical-align: middle;
  }
  .accent-dots { display: inline-flex; align-items: center; gap: 7px; }
  .accent-dot {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 2px solid transparent;
    background: var(--dot-c, var(--text));
    cursor: var(--ccp-cursor-pointer, pointer);
    padding: 0;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.14);
  }
  .accent-dot.active {
    box-shadow: 0 0 0 2px var(--panel-solid), 0 0 0 4px var(--dot-c, var(--accent));
  }
  .sidebar-page-toggles {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    width: 100%;
  }
  .sidebar-page-toggle-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--panel-solid);
    color: var(--text);
    font-size: 12px;
    cursor: var(--ccp-cursor-pointer, pointer);
    font-family: inherit;
  }
  .sidebar-page-toggle-chip.is-hidden-page {
    opacity: 0.55;
    text-decoration: line-through;
  }
  .sidebar-page-toggle-chip:disabled {
    opacity: 0.72;
    cursor: default;
  }
  .shortcut-kbd {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid var(--border-strong);
    background: var(--panel-2);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    color: var(--text);
  }
  #view-settings .settings-group {
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    margin-bottom: 16px;
  }
  #view-settings .settings-group-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--muted);
    margin: 14px 4px 6px;
  }
  #view-settings .settings-pane { display: none; }
  #view-settings .settings-pane.active { display: block; }

  /* Magpie-style unified segmented controls & buttons inside #view-settings */
  #view-settings .settings-row {
    padding: 12px 16px;
    min-height: 50px;
  }
  #view-settings .style-seg {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    background: var(--panel-2);
    border: 1px solid var(--border);
  }
  #view-settings .style-seg-btn {
    height: 26px;
    padding: 0 11px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 450;
    line-height: 1;
    cursor: var(--ccp-cursor-pointer, pointer);
    transition: background 120ms ease, color 120ms ease, box-shadow 120ms ease;
    white-space: nowrap;
  }
  #view-settings .style-seg-btn:hover { color: var(--text); }
  #view-settings .style-seg-btn.active {
    background: var(--panel-solid);
    color: var(--text);
    font-weight: 550;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.09);
  }
  :root[data-theme="dark"] #view-settings .style-seg-btn.active {
    background: #2C2D31;
    color: #F5F5F5;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  }

  /* Convert .hig-switch inside #view-settings into Magpie [关闭 | 开启] segmented control */
  #view-settings .hig-switch {
    position: relative;
    display: inline-flex;
    align-items: center;
    width: auto !important;
    height: auto !important;
    cursor: var(--ccp-cursor-pointer, pointer);
    transform: none !important;
  }
  #view-settings .hig-switch input[type="checkbox"] {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
    pointer-events: none;
  }
  #view-settings .hig-switch .hig-switch-track {
    position: static;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    width: auto !important;
    height: auto !important;
    padding: 2px;
    border-radius: 8px;
    background: var(--panel-2) !important;
    border: 1px solid var(--border) !important;
    box-shadow: none !important;
  }
  #view-settings .hig-switch .hig-switch-thumb { display: none !important; }
  #view-settings .hig-switch .magpie-opt {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 26px;
    padding: 0 11px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 450;
    color: var(--muted);
    user-select: none;
    transition: background 120ms ease, color 120ms ease, box-shadow 120ms ease;
    white-space: nowrap;
  }
  #view-settings .hig-switch .magpie-opt:hover { color: var(--text); }
  #view-settings .hig-switch input:not(:checked) + .hig-switch-track .magpie-opt-off,
  #view-settings .hig-switch input:checked + .hig-switch-track .magpie-opt-on {
    background: var(--panel-solid);
    color: var(--text);
    font-weight: 550;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.09);
  }
  :root[data-theme="dark"] #view-settings .hig-switch input:not(:checked) + .hig-switch-track .magpie-opt-off,
  :root[data-theme="dark"] #view-settings .hig-switch input:checked + .hig-switch-track .magpie-opt-on {
    background: #2C2D31;
    color: #F5F5F5;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  }
  #view-settings .hig-switch input:disabled + .hig-switch-track {
    opacity: 0.48;
    cursor: not-allowed;
  }

  /* Magpie-style subtle hairline action buttons inside #view-settings */
  #view-settings .btn,
  #view-settings label.btn {
    height: 30px;
    padding: 0 12px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 450;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    color: var(--text);
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.03);
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
  }
  #view-settings .btn:hover,
  #view-settings label.btn:hover {
    background: var(--panel-hover);
    border-color: var(--border-strong);
  }
  #view-settings .btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #FFFFFF;
    font-weight: 500;
  }
  #view-settings .btn.primary:hover {
    filter: brightness(1.06);
  }
  /* Centered Magpie-style Settings Modal */
  dialog.magpie-settings-dialog {
    width: min(980px, 92vw);
    max-width: 980px;
    height: min(720px, 86vh);
    max-height: 86vh;
    padding: 0 !important;
    border-radius: 14px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }
  dialog.magpie-settings-dialog::backdrop {
    background: rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
  }
  .magpie-modal-shell {
    display: flex;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .magpie-modal-sidebar {
    width: 192px;
    flex-shrink: 0;
    background: var(--sidebar-bg);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    padding: 14px 10px 12px;
    gap: 8px;
    overflow-y: auto;
  }
  .magpie-modal-sidebar-head {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
    padding: 2px 10px 6px;
  }
  .magpie-modal-nav {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .magpie-modal-nav .settings-nav-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    font-family: inherit;
    cursor: var(--ccp-cursor-pointer, pointer);
    text-align: left;
    transition: background 120ms ease, color 120ms ease;
  }
  .magpie-modal-nav .settings-nav-item:hover {
    background: var(--sidebar-hover);
    color: var(--text);
  }
  .magpie-modal-nav .settings-nav-item.active {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--text);
    font-weight: 600;
  }
  .magpie-modal-nav .settings-nav-item.active .sidebar-nav-ico { color: var(--accent); }
  .magpie-modal-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
  }
  .magpie-modal-main .settings-page-wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: none;
    margin: 0;
  }
  .magpie-modal-main .settings-page-head {
    flex-shrink: 0;
    padding: 14px 20px 12px;
    margin-bottom: 0;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
  }
  .magpie-modal-head-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .magpie-modal-close {
    width: 28px;
    height: 28px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    font-size: 18px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: var(--ccp-cursor-pointer, pointer);
  }
  .magpie-modal-close:hover {
    background: var(--panel-hover);
    border-color: var(--border);
    color: var(--text);
  }
  .magpie-modal-main .settings-pane-scroll,
  .magpie-modal-main .settings-search-results {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 20px 24px;
  }
  @media (max-width: 700px) {
    .magpie-modal-sidebar { width: 148px; }
  }
  @media print {
    .app-sidebar, .app-topbar, .sidebar-ctx-menu, dialog.magpie-settings-dialog { display: none !important; }
  }
  /* ChouChouPaw Brand Icon (Magpie-style header + climbing/wobbling cat animation) */
  .sidebar-brand,
  .topbar-brand {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }
  .brand-wordmark {
    display: inline-block;
    line-height: 1;
  }
  .ccp-brand-cat {
    width: 23px;
    height: 23px;
    flex-shrink: 0;
    overflow: visible;
    color: var(--text);
    transition: transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .sidebar-brand:hover .ccp-brand-cat,
  .topbar-brand:hover .ccp-brand-cat {
    transform: translateY(-1px) scale(1.1);
  }
  .ccp-brand-cat .ccp-cat-fill {
    fill: var(--bg, #ffffff);
  }
  .ccp-brand-cat .ccp-cat-eye-glint {
    fill: var(--bg, #ffffff);
  }
  .ccp-brand-cat .ccp-cat-ledge {
    opacity: 0.88;
  }
  .ccp-brand-cat .ccp-cat-climb-rig {
    transform-origin: 32px 48.5px;
    animation: ccpCatClimbRise 5.8s ease-in-out infinite;
  }
  .ccp-brand-cat .ccp-cat-body-wobble {
    transform-origin: 32px 45px;
    animation: ccpCatWobble 5.8s ease-in-out infinite;
  }
  .ccp-brand-cat .ccp-cat-paw-l {
    transform-origin: 21px 48px;
    animation: ccpCatPawLeft 5.8s ease-in-out infinite;
  }
  .ccp-brand-cat .ccp-cat-paw-r {
    transform-origin: 43px 48px;
    animation: ccpCatPawRight 5.8s ease-in-out infinite;
  }
  .ccp-brand-cat .ccp-cat-eyes {
    transform-origin: 32px 34.4px;
    animation: ccpCatBlink 6.4s ease-in-out infinite;
  }
  @keyframes ccpCatClimbRise {
    0%       { transform: translateY(11.5px); }
    16%      { transform: translateY(8.8px); }
    32%      { transform: translateY(5.6px); }
    48%      { transform: translateY(2.4px); }
    62%      { transform: translateY(-0.8px); }
    68%, 84% { transform: translateY(0px); }
    92%      { transform: translateY(4.5px); }
    100%     { transform: translateY(11.5px); }
  }
  @keyframes ccpCatWobble {
    0%   { transform: rotate(-6.5deg); }
    15%  { transform: rotate(8deg); }
    31%  { transform: rotate(-8.2deg); }
    47%  { transform: rotate(7.5deg); }
    62%  { transform: rotate(-4.8deg); }
    72%  { transform: rotate(3.2deg); }
    82%  { transform: rotate(-2.2deg); }
    92%  { transform: rotate(4.2deg); }
    100% { transform: rotate(-6.5deg); }
  }
  @keyframes ccpCatPawLeft {
    0%       { transform: translateY(2.6px) rotate(-10deg); }
    14%      { transform: translateY(-4.6px) rotate(14deg); }
    28%      { transform: translateY(1.6px) rotate(-5deg); }
    44%      { transform: translateY(-3.4px) rotate(11deg); }
    58%      { transform: translateY(0.8px) rotate(-3deg); }
    68%, 84% { transform: translateY(0px) rotate(0deg); }
    100%     { transform: translateY(2.6px) rotate(-10deg); }
  }
  @keyframes ccpCatPawRight {
    0%       { transform: translateY(1.4px) rotate(5deg); }
    16%      { transform: translateY(2.4px) rotate(8deg); }
    30%      { transform: translateY(-4.8px) rotate(-14deg); }
    46%      { transform: translateY(1.4px) rotate(5deg); }
    60%      { transform: translateY(-3px) rotate(-10deg); }
    68%, 84% { transform: translateY(0px) rotate(0deg); }
    100%     { transform: translateY(1.4px) rotate(5deg); }
  }
  @keyframes ccpCatBlink {
    0%, 42%, 46%, 90%, 93%, 96%, 100% { transform: scaleY(1); }
    44%, 91.5%, 94.5% { transform: scaleY(0.1); }
  }
  @media (prefers-reduced-motion: reduce) {
    .ccp-brand-cat .ccp-cat-climb-rig,
    .ccp-brand-cat .ccp-cat-body-wobble,
    .ccp-brand-cat .ccp-cat-paw-l,
    .ccp-brand-cat .ccp-cat-paw-r,
    .ccp-brand-cat .ccp-cat-eyes {
      animation: none !important;
      transform: none !important;
    }
  }
  /* ChouChouPaw Monochrome Cat Paw Cursor across the whole app */
  :root {
    --ccp-cursor-default: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='19' height='19' viewBox='0 0 26 26'%3E%3Cg transform='rotate(-16 13 13)'%3E%3Cellipse cx='6.2' cy='9.2' rx='2.4' ry='3.1' fill='%23ffffff' stroke='%23111111' stroke-width='1.7'/%3E%3Cellipse cx='10.8' cy='6.4' rx='2.4' ry='3.3' fill='%23ffffff' stroke='%23111111' stroke-width='1.7'/%3E%3Cellipse cx='15.8' cy='6.8' rx='2.4' ry='3.2' fill='%23ffffff' stroke='%23111111' stroke-width='1.7'/%3E%3Cellipse cx='19.8' cy='10.2' rx='2.3' ry='3.0' fill='%23ffffff' stroke='%23111111' stroke-width='1.7'/%3E%3Cpath d='M7.2 15.8 C7.2 12.6 10.2 11 13.2 11 C16.2 11 19 12.8 19 15.9 C19 18.6 16.8 20.6 13.1 20.6 C9.4 20.6 7.2 18.6 7.2 15.8 Z' fill='%23ffffff' stroke='%23111111' stroke-width='1.8'/%3E%3Cellipse cx='13.1' cy='16.1' rx='3.3' ry='2.4' fill='%23111111'/%3E%3Ccircle cx='6.2' cy='9.5' r='1.0' fill='%23111111'/%3E%3Ccircle cx='10.8' cy='6.8' r='1.05' fill='%23111111'/%3E%3Ccircle cx='15.8' cy='7.1' r='1.05' fill='%23111111'/%3E%3Ccircle cx='19.8' cy='10.5' r='0.95' fill='%23111111'/%3E%3C/g%3E%3C/svg%3E") 7 3, auto;
    --ccp-cursor-pointer: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='19' height='19' viewBox='0 0 26 26'%3E%3Cg transform='rotate(-6 13 13) scale(1.03)'%3E%3Cellipse cx='6.2' cy='9.2' rx='2.4' ry='3.1' fill='%23111111' stroke='%23ffffff' stroke-width='1.7'/%3E%3Cellipse cx='10.8' cy='6.2' rx='2.5' ry='3.4' fill='%23111111' stroke='%23ffffff' stroke-width='1.7'/%3E%3Cellipse cx='15.8' cy='6.6' rx='2.5' ry='3.3' fill='%23111111' stroke='%23ffffff' stroke-width='1.7'/%3E%3Cellipse cx='19.8' cy='10.0' rx='2.3' ry='3.0' fill='%23111111' stroke='%23ffffff' stroke-width='1.7'/%3E%3Cpath d='M7.2 15.8 C7.2 12.6 10.2 11 13.2 11 C16.2 11 19 12.8 19 15.9 C19 18.6 16.8 20.6 13.1 20.6 C9.4 20.6 7.2 18.6 7.2 15.8 Z' fill='%23111111' stroke='%23ffffff' stroke-width='1.8'/%3E%3Cellipse cx='13.1' cy='16.1' rx='3.4' ry='2.5' fill='%23ffffff'/%3E%3Ccircle cx='6.2' cy='9.5' r='1.05' fill='%23ffffff'/%3E%3Ccircle cx='10.8' cy='6.6' r='1.1' fill='%23ffffff'/%3E%3Ccircle cx='15.8' cy='7.0' r='1.1' fill='%23ffffff'/%3E%3Ccircle cx='19.8' cy='10.3' r='1.0' fill='%23ffffff'/%3E%3C/g%3E%3C/svg%3E") 7 2, pointer;
  }
  html, body {
    cursor: var(--ccp-cursor-default);
  }
  a, button, summary, select, label[for], [role="button"], [role="tab"], [role="menuitem"],
  input[type="checkbox"], input[type="radio"], input[type="range"],
  .btn, .tab-btn, .sidebar-nav-item, .sidebar-toggle-btn, .style-quick-btn, .clickable, [onclick],
  [style*="cursor:pointer"], [style*="cursor: pointer"],
  [data-prov-toggle-card], [data-prov-collapse-head], .prov-card.is-ring-mode, .prov-card-head.is-collapsible,
  .prov-menu-item, .prov-acct-pill, .prov-brand-tab, .prov-empty-card {
    cursor: var(--ccp-cursor-pointer) !important;
  }
  a *, button *, summary *, [role="button"] *, [role="tab"] *, [role="menuitem"] *,
  [data-prov-toggle-card] *, [data-prov-collapse-head] *, .prov-card.is-ring-mode * {
    cursor: inherit;
  }
  input[type="text"], input[type="search"], input[type="password"], input[type="url"],
  input[type="email"], input[type="number"], textarea, [contenteditable="true"] {
    cursor: text !important;
  }`;
