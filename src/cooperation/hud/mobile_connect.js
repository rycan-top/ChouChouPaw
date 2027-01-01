// Desktop HUD corner "手机连接" popover (WorkBuddy-style card):
//   - Top: pairing QR code (5-min single-use, auto-refreshes when expired, regenerated on open)
//   - Middle: "允许移动设备远程连接" switch (default OFF)
//   - Channel readiness guide when switch is ON but remote tunnel is not ready
//   - Bottom: paired devices list with per-device "停止授权" + expandable audit records

(() => {
  const btn = document.getElementById("btnMobileRemote");
  const popover = document.getElementById("mobileConnectPopover");
  if (!btn || !popover) return;

  let isOpen = false;
  let state = null;
  let countdownTimer = null;
  let copyResetTimer = null;
  let showAudit = false;

  function tokenHeader() {
    return {
      "Content-Type": "application/json",
      "X-Cooperation-Token": window.__COOPERATION_TOKEN__ || "",
    };
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function fmtTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function updateCornerDot() {
    const dot = document.getElementById("mobileRemoteDot");
    if (!dot) return;
    if (state && state.enabled) {
      dot.style.display = "inline-block";
      dot.className = "mobile-corner-dot " + (state.device_count > 0 ? "active" : "ready");
    } else {
      dot.style.display = "none";
    }
  }

  async function fetchStatus({ withQr = false } = {}) {
    const resp = await fetch(`/api/cooperation/mobile/status${withQr ? "?qr=1" : ""}`);
    const data = await resp.json().catch(() => ({}));
    if (data && data.ok) {
      state = data;
      updateCornerDot();
      if (isOpen) render();
    }
  }

  function stopCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
  }

  async function copyPairingLink() {
    const pairUrl = String(state?.pairing?.pair_url || "").trim();
    if (!pairUrl) return;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(pairUrl);
        copied = true;
      }
    } catch {}
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = pairUrl;
        ta.setAttribute("readonly", "readonly");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {}
    }
    const btnEl = document.getElementById("mobBtnCopyLink");
    const hintEl = document.getElementById("mobCopyHint");
    if (copied) {
      if (btnEl) btnEl.textContent = "已复制链接";
      if (hintEl) {
        hintEl.textContent = "已复制配对链接（含一次性配对码，请勿外传）";
        hintEl.classList.add("copied");
      }
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        const b = document.getElementById("mobBtnCopyLink");
        if (b) b.textContent = "复制配对链接";
      }, 2500);
    } else if (hintEl) {
      hintEl.textContent = "复制失败，请检查剪贴板权限或刷新二维码后重试";
      hintEl.classList.remove("copied");
    }
  }

  function startCountdownIfNeeded() {
    stopCountdown();
    if (!isOpen || !state?.enabled || !state?.pairing?.expires_at) return;
    const tick = () => {
      const el = document.getElementById("mobQrCountdown");
      if (!el || !state?.pairing?.expires_at) return;
      const leftMs = Date.parse(state.pairing.expires_at) - Date.now();
      if (leftMs <= 0) {
        stopCountdown();
        refreshQrOnly();
        return;
      }
      const sec = Math.ceil(leftMs / 1000);
      const mm = Math.floor(sec / 60);
      const ss = String(sec % 60).padStart(2, "0");
      el.textContent = `有效期 ${mm}:${ss}（单次有效，过期自动刷新）`;
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  async function refreshQrOnly() {
    try {
      const resp = await fetch("/api/cooperation/mobile/pairing/refresh", {
        method: "POST",
        headers: tokenHeader(),
        body: "{}",
      });
      const data = await resp.json().catch(() => ({}));
      if (data.ok && data.pairing) {
        state.pairing = data.pairing;
        state.channel = data.channel || state.channel;
        render();
      }
    } catch {}
  }

  async function toggleMaster(enabled) {
    try {
      const resp = await fetch("/api/cooperation/mobile/toggle", {
        method: "POST",
        headers: tokenHeader(),
        body: JSON.stringify({ enabled: Boolean(enabled) }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data.ok) {
        state = Object.assign({}, state || {}, data);
        updateCornerDot();
        render();
      }
    } catch {}
  }

  async function revokeDevice(deviceId) {
    try {
      const resp = await fetch("/api/cooperation/mobile/devices/revoke", {
        method: "POST",
        headers: tokenHeader(),
        body: JSON.stringify({ device_id: deviceId }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data.ok) {
        state.devices = data.devices || [];
        state.device_count = state.devices.length;
        updateCornerDot();
        render();
      }
    } catch {}
  }

  let enableBusy = false;
  let enableStatusMsg = "";
  let enableErrorMsg = "";

  async function enableChannelInPlace(mode = "auto") {
    if (enableBusy) return;
    enableBusy = true;
    enableErrorMsg = "";
    enableStatusMsg = mode === "local_tailscale" ? "正在开启本机 Tailscale…" : "正在开启远程通道…";
    render();
    try {
      const resp = await fetch("/api/cooperation/mobile/channel/enable", {
        method: "POST",
        headers: tokenHeader(),
        body: JSON.stringify({ mode }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data.channel) {
        state = Object.assign({}, state || {}, { channel: data.channel });
      }
      if (data.ok && data.channel && data.channel.ready) {
        if (data.pairing) state.pairing = data.pairing;
        enableStatusMsg = "已开启，扫码配对";
        enableErrorMsg = "";
        enableBusy = false;
        render();
        if (!state.pairing) await fetchStatus({ withQr: true });
        return;
      }
      enableStatusMsg = "";
      enableErrorMsg = data.error || "开启失败，请重试或换一种方式。";
    } catch (err) {
      enableStatusMsg = "";
      enableErrorMsg = `开启失败：${err?.message || "网络异常"}。可以重试，或换一种方式。`;
    } finally {
      enableBusy = false;
      render();
    }
  }

  function openNetworkSettingsWithGuide() {
    if (typeof window.__gcOpenSettingsPage === "function") {
      window.__gcOpenSettingsPage("network");
    } else {
      const syncBtn = document.getElementById("btnOpenSync");
      if (syncBtn) syncBtn.click();
    }
    closePopover();
    setTimeout(() => {
      const netCard =
        document.getElementById("tunnelCard") ||
        document.querySelector("[data-settings-section='network']") ||
        document.getElementById("syncModal");
      if (netCard) {
        netCard.scrollIntoView?.({ behavior: "smooth", block: "center" });
        let banner = document.getElementById("mobNetGuideBanner");
        if (!banner) {
          banner = document.createElement("div");
          banner.id = "mobNetGuideBanner";
          banner.style.cssText =
            "margin:0 0 10px;padding:8px 12px;border-radius:8px;background:rgba(139,92,246,0.12);border:1px solid rgba(139,92,246,0.35);font-size:12px;font-weight:500;";
          banner.textContent = "在这里开启后，回到手机连接扫码";
          netCard.prepend(banner);
          setTimeout(() => banner?.remove(), 12000);
        }
      }
    }, 120);
  }

  function render() {
    stopCountdown();
    if (!state) {
      popover.innerHTML = `<div class="mob-pop-body"><div class="card-meta">正在读取手机连接状态…</div></div>`;
      return;
    }

    const enabled = Boolean(state.enabled);
    const channel = state.channel || { ready: false };
    const devices = Array.isArray(state.devices) ? state.devices : [];
    const audit = Array.isArray(state.audit) ? state.audit : [];

    let topBlock = "";
    if (!enabled) {
      topBlock = `
        <div class="mob-qr-placeholder">
          <div class="mob-qr-placeholder-title">手机远程连接已关闭</div>
          <div class="mob-qr-placeholder-sub">开启下方开关后生成配对二维码；关闭期间所有手机均无法访问本机，已配对记录会保留。</div>
        </div>
      `;
    } else if (!channel.ready) {
      const hasLocalTs = Boolean(channel.local_tailscale_installed);
      const errText = enableErrorMsg || (channel.embedded_error && !hasLocalTs ? channel.embedded_error : "");
      topBlock = `
        <div class="mob-channel-guide">
          <div class="mob-qr-placeholder-title">还没有可用的远程通道</div>
          <div class="mob-qr-placeholder-sub">选一种开启，手机才能连上这台电脑：</div>
          ${enableStatusMsg ? `<div class="mob-qr-copy-hint" style="color:var(--accent,#7c3aed);font-weight:600;">${esc(enableStatusMsg)}</div>` : ""}
          ${errText ? `<div class="mob-qr-copy-hint" style="color:var(--danger,#dc2626);">${esc(errText)}${hasLocalTs && errText.includes("下载失败") ? " 已检测到本机装有 Tailscale，可以直接用它，不用下载。" : ""}</div>` : ""}
          <div class="mob-guide-actions">
            ${hasLocalTs
              ? `<button id="mobChannelLocalTsBtn" class="btn xs primary" type="button" ${enableBusy ? "disabled" : ""}>${enableBusy ? "正在开启…" : "使用本机已装的 Tailscale"}</button>
                 <button id="mobChannelEmbeddedBtn" class="btn xs" type="button" ${enableBusy ? "disabled" : ""}>内嵌直连（免装软件）</button>`
              : `<button id="mobChannelEmbeddedBtn" class="btn xs primary" type="button" ${enableBusy ? "disabled" : ""}>${enableBusy ? "正在开启…" : "一键开启内嵌直连（免装软件）"}</button>`
            }
            <button id="mobOpenNetSettingsBtn" class="btn xs ghost" type="button">去网络设置</button>
          </div>
        </div>
      `;
    } else if (state.pairing && state.pairing.qr_svg) {
      const pairCodeFormatted = state.pairing.pair_code
        ? String(state.pairing.pair_code).replace(/(\d{3})(\d{3})/, "$1 $2")
        : "";
      topBlock = `
        <div class="mob-qr-box">
          <div class="mob-qr-channel">当前通道：${esc(channel.provider_label || channel.provider)}（已连接）· 手机扫码即可配对</div>
          <div class="mob-qr-svg">${state.pairing.qr_svg}</div>
          ${pairCodeFormatted ? `
            <div class="mob-pair-code-row" style="margin:6px 0 4px;padding:6px 10px;border-radius:8px;background:rgba(128,128,128,0.1);display:flex;align-items:center;justify-content:center;gap:8px;font-size:12px;">
              <span style="opacity:0.75;">主屏幕 6 位配对码</span>
              <strong style="font-size:16px;letter-spacing:2px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${esc(pairCodeFormatted)}</strong>
            </div>
          ` : ""}
          <div class="mob-qr-tip">手机相机扫码即用；添加到主屏幕后可在手机端输入上方 6 位配对码</div>
          <div class="mob-qr-meta">
            <span id="mobQrCountdown">有效期 5:00</span>
          </div>
          <div class="mob-qr-actions">
            <button id="mobBtnRefreshQr" class="btn xs ghost" type="button">刷新二维码</button>
            ${state.pairing.pair_url ? `<button id="mobBtnCopyLink" class="btn xs" type="button">复制配对链接</button>` : ""}
          </div>
          ${state.pairing.pair_url ? `<div id="mobCopyHint" class="mob-qr-copy-hint">含一次性配对码，请勿外传</div>` : ""}
          <div class="mob-qr-copy-hint" style="opacity:0.72;margin-top:4px;">手机图标已更新：如主屏幕还是旧图标，删掉旧图标后重新添加到主屏幕。</div>
        </div>
      `;
    } else {
      topBlock = `
        <div class="mob-qr-placeholder">
          <button id="mobBtnRefreshQr" class="btn xs primary" type="button">生成配对二维码</button>
        </div>
      `;
    }

    const devicesHtml = devices.length
      ? devices.map((d) => `
          <div class="mob-dev-row">
            <div class="mob-dev-info">
              <div class="mob-dev-name">${esc(d.name)}</div>
              <div class="mob-dev-meta">配对 ${esc(fmtTime(d.paired_at))} · 最近 ${esc(fmtTime(d.last_seen_at))}</div>
            </div>
            <button class="btn xs danger-ghost" type="button" data-mob-revoke="${esc(d.id)}">停止授权</button>
          </div>
        `).join("")
      : `<div class="mob-empty">暂无已配对手机</div>`;

    const actionLabels = {
      pair: "扫码配对",
      revoke: "停止授权",
      dispatch: "立即分发",
      enqueue: "加入队列",
      schedule: "单次定时",
      pause: "暂停消息",
      resume: "恢复消息",
      cancel: "取消消息",
      move_up: "上移队列",
      move_down: "下移队列",
    };
    const auditHtml = showAudit
      ? (audit.length
          ? `<div class="mob-audit-list">${audit.slice(0, 12).map((a) => `
              <div class="mob-audit-row">
                <span>${esc(a.device_name || "手机")} · ${esc(actionLabels[a.action] || a.action)}</span>
                <span class="mob-audit-time">${esc(fmtTime(a.created_at))}</span>
              </div>
              ${a.summary ? `<div class="mob-audit-sum">${esc(a.summary)}</div>` : ""}
            `).join("")}</div>`
          : `<div class="mob-empty">暂无手机操作记录</div>`)
      : "";

    popover.innerHTML = `
      <div class="mob-pop-head">
        <span class="mob-pop-title">手机连接</span>
        <span class="mob-pop-badge">队列 · 额度 · 热点</span>
      </div>
      <div class="mob-pop-body">
        ${topBlock}
        <label class="mob-switch-row">
          <span>允许移动设备远程连接</span>
          <input id="mobMasterSwitch" type="checkbox" ${enabled ? "checked" : ""} />
        </label>
        <div class="mob-section-title">已连接手机 (${devices.length})</div>
        <div class="mob-dev-list">${devicesHtml}</div>
        <button id="mobToggleAuditBtn" class="mob-audit-toggle" type="button">
          ${showAudit ? "收起操作记录 ▴" : `查看手机操作记录 (${audit.length}) ▾`}
        </button>
        ${auditHtml}
      </div>
    `;

    const sw = document.getElementById("mobMasterSwitch");
    if (sw) sw.addEventListener("change", () => toggleMaster(sw.checked));
    const refBtn = document.getElementById("mobBtnRefreshQr");
    if (refBtn) refBtn.addEventListener("click", () => refreshQrOnly());
    const copyBtn = document.getElementById("mobBtnCopyLink");
    if (copyBtn) copyBtn.addEventListener("click", () => copyPairingLink());
    const localTsBtn = document.getElementById("mobChannelLocalTsBtn");
    if (localTsBtn) localTsBtn.addEventListener("click", () => enableChannelInPlace("local_tailscale"));
    const embBtn = document.getElementById("mobChannelEmbeddedBtn");
    if (embBtn) embBtn.addEventListener("click", () => enableChannelInPlace("embedded"));
    const netBtn = document.getElementById("mobOpenNetSettingsBtn");
    if (netBtn) netBtn.addEventListener("click", () => openNetworkSettingsWithGuide());
    const audBtn = document.getElementById("mobToggleAuditBtn");
    if (audBtn) {
      audBtn.addEventListener("click", () => {
        showAudit = !showAudit;
        render();
      });
    }
    popover.querySelectorAll("[data-mob-revoke]").forEach((el) => {
      el.addEventListener("click", () => revokeDevice(el.dataset.mobRevoke));
    });

    startCountdownIfNeeded();
  }

  function openPopover() {
    isOpen = true;
    popover.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    render();
    fetchStatus({ withQr: true });
  }

  function closePopover() {
    isOpen = false;
    popover.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    stopCountdown();
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (isOpen) closePopover();
    else openPopover();
  });

  document.addEventListener("click", (e) => {
    if (!isOpen) return;
    if (popover.contains(e.target) || btn.contains(e.target)) return;
    closePopover();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) closePopover();
  });

  // Initial lightweight status check for corner indicator dot
  fetchStatus({ withQr: false }).catch(() => {});
})();
