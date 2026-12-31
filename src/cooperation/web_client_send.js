// Cooperation Panel client script part: send flow, preview (extracted from web_html.js, P1-2).
// Concatenated verbatim inside a single <script> by web_html.js; order matters.
export const CLIENT_SCRIPT_PART = `  // ===== STREAMLINED GEMINI SEND + IMAGE PASTE + BUSY AUTO-QUEUE =====

  const QUEUE_STATUS_META = {
    in_progress: { label: "执行中", icon: "▶" },
    pending: { label: "排队中", icon: "" },
    done: { label: "已完成", icon: "✓" },
    sent: { label: "已发送", icon: "✓" },
    failed: { label: "失败", icon: "!" },
  };
  const Q_COPY_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="8" width="11" height="12" rx="2.5"/><path d="M8 8V6.5A2.5 2.5 0 0 1 10.5 4h7A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H15"/></svg>';
  const Q_ARROW_UP_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="6 11 12 5 18 11"/></svg>';
  const Q_ARROW_DOWN_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="18 13 12 19 6 13"/></svg>';
  const Q_PAUSE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
  const Q_PLAY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
  const Q_SEND_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';
  const Q_CANCEL_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  const Q_CLOCK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';
  const Q_REQUEUE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>';

  let pendingImageAttachments = []; // Array<{ name, base64, dataUrl }>
  const activeDispatchingIds = new Set(); // queue item IDs actively in-flight in sendPayloadToGemini
  const MAX_QUEUE_IMAGES = 10;
  // Non-image file attachments: Gemini's paste channels only carry text +
  // images, so text-like files are inlined into the message at send time and
  // binary files (PDF/Office/zip) are rejected with guidance. Keep these
  // limits in sync with src/cooperation/queue_attachments.js.
  let pendingFileAttachments = []; // Array<{ name, size, text }>
  const MAX_QUEUE_FILES = 5;
  const MAX_QUEUE_FILE_BYTES = 512 * 1024;
  const MAX_QUEUE_FILES_TOTAL_BYTES = 1536 * 1024;
  const QUEUE_FILE_EXTS = new Set(("txt text md markdown mdx rst org json jsonl ndjson csv tsv log xml yaml yml toml ini cfg conf properties js mjs cjs ts tsx jsx vue svelte py rb php java kt kts swift go rs c h cc cpp cxx hpp cs m mm sh bash zsh fish ps1 bat html htm css scss less sql graphql gql proto r lua pl scala hs ex exs erl clj dart diff patch gitignore dockerignore editorconfig").split(" "));
  const QUEUE_FILE_BASENAMES = new Set(["dockerfile", "makefile", "readme", "license", "licence", "changelog", ".gitignore", ".dockerignore", ".editorconfig"]);
  function queueFileExt(name) {
    const base = String(name || "").split(/[\\/]/).pop() || "";
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  }
  function isSupportedQueueFile(name) {
    const base = (String(name || "").split(/[\\/]/).pop() || "").trim().toLowerCase();
    return QUEUE_FILE_BASENAMES.has(base) || QUEUE_FILE_EXTS.has(queueFileExt(base));
  }
  function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }
  function buildFileAttachmentSection(name, text) {
    const body = String(text || "").replace(/\\r\\n/g, "\\n");
    let fence = "\x60\x60\x60";
    while (body.includes(fence)) fence += "\x60";
    return "### File: \x60" + name + "\x60\\n" + fence + queueFileExt(name) + "\\n" + body + (body.endsWith("\\n") ? "" : "\\n") + fence;
  }
  function composeWithFileAttachments(text, files) {
    const parts = [String(text || "").trim()];
    for (const f of files || []) parts.push(buildFileAttachmentSection(f.name, f.text));
    return parts.filter(Boolean).join("\\n\\n");
  }

  const nativeCopyWaiters = new Map();
  window.__onNativeCopyResult = (reqId, payload) => {
    const fn = nativeCopyWaiters.get(reqId);
    if (fn) {
      nativeCopyWaiters.delete(reqId);
      fn(payload || { ok: false });
    }
  };

  const nativeReadRichWaiters = new Map();
  window.__onNativeReadClipboardRichResult = (reqId, payload) => {
    const fn = nativeReadRichWaiters.get(reqId);
    if (fn) {
      nativeReadRichWaiters.delete(reqId);
      fn(payload || { ok: false });
    }
  };

  function callNativeReadClipboardRich() {
    const handler = window.webkit?.messageHandlers?.readClipboardRich;
    if (!handler) return Promise.resolve(null);
    const reqId = "rcr_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        nativeReadRichWaiters.delete(reqId);
        resolve(null);
      }, 2500);
      nativeReadRichWaiters.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      handler.postMessage({ reqId });
    });
  }

  function callNativeCopyToClipboard(payload) {
    const handler = window.webkit?.messageHandlers?.copyToClipboard;
    if (!handler) return Promise.resolve(null);
    const reqId = "cpy_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        nativeCopyWaiters.delete(reqId);
        resolve({ ok: false, timeout: true });
      }, 6000);
      nativeCopyWaiters.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      handler.postMessage({ reqId, ...payload });
    });
  }

  async function urlToPngDataUrlAndBlob(url) {
    const res = await fetch(url);
    const blob = await res.blob();
    const pngBlob = blob.type === "image/png"
      ? blob
      : await new Promise((resolve) => {
          const img = new Image();
          const objUrl = URL.createObjectURL(blob);
          img.onload = () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth || img.width || 1;
              canvas.height = img.naturalHeight || img.height || 1;
              canvas.getContext("2d")?.drawImage(img, 0, 0);
              canvas.toBlob((b) => { URL.revokeObjectURL(objUrl); resolve(b || blob); }, "image/png");
            } catch {
              URL.revokeObjectURL(objUrl);
              resolve(blob);
            }
          };
          img.onerror = () => { URL.revokeObjectURL(objUrl); resolve(blob); };
          img.src = objUrl;
        });
    const dataUrl = await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => resolve("");
      fr.readAsDataURL(pngBlob);
    });
    return { blob: pngBlob, dataUrl };
  }

  async function copySingleImageToClipboard({ url = "", name = "图片" } = {}) {
    if (!url) return;
    try {
      const { blob, dataUrl } = await urlToPngDataUrlAndBlob(url);
      if (window.webkit?.messageHandlers?.copyToClipboard && dataUrl) {
        const r = await callNativeCopyToClipboard({ mode: "images", imageBase64List: [dataUrl] });
        if (r?.ok) {
          toast("✓ 已复制图片（可直接 ⌘V 粘贴）");
          return;
        }
      }
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined" && blob) {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
        toast("✓ 已复制图片（可直接 ⌘V 粘贴）");
        return;
      }
      toast("当前环境暂不支持复制图片");
    } catch (err) {
      toast("复制图片失败：" + (err?.message || err));
    }
  }

  async function copyQueueItemToClipboard(itemId, requestedMode = "auto") {
    if (!itemId) return;
    try {
      const res = await api("/api/cooperation/queue/" + encodeURIComponent(itemId) + "/copy-payload");
      if (!res?.ok) throw new Error(res?.error || "获取队列内容失败");
      const fullText = String(res.fullText || res.text || "");
      const imgPaths = Array.isArray(res.imagePaths) ? res.imagePaths : [];
      const imgList = Array.isArray(res.images) ? res.images : [];
      const hasText = Boolean(fullText.trim());
      const hasImgs = imgPaths.length > 0 || imgList.length > 0;
      const mode = requestedMode === "auto"
        ? (hasImgs && hasText ? "mixed" : (hasImgs ? "images" : "text"))
        : requestedMode;

      if (mode === "images" && !hasImgs) {
        toast("该队列项没有可复制的图片");
        return;
      }
      if (mode === "text" && !hasText) {
        toast("该队列项没有可复制的文字");
        return;
      }

      if (window.webkit?.messageHandlers?.copyToClipboard) {
        const r = await callNativeCopyToClipboard({
          mode,
          text: fullText,
          imagePaths: imgPaths,
        });
        if (r?.ok) {
          if (mode === "images") {
            toast(imgPaths.length > 1
              ? (r.smartPasteArmed ? ("✓ 已复制全部 " + imgPaths.length + " 张图片（⌘V 无感一次粘贴全部）") : ("✓ 已复制全部 " + imgPaths.length + " 张图片（⌘V 可一次粘贴）"))
              : "✓ 已复制图片（可直接 ⌘V 粘贴）");
          } else if (mode === "mixed") {
            toast(r.smartPasteArmed
              ? ("✓ 已复制全部文字与 " + imgPaths.length + " 张图片（⌘V 无感一次粘贴全部）")
              : ("✓ 已复制文字与 " + imgPaths.length + " 张图片（授予辅助功能权限可 ⌘V 无感一次全贴，或在 ⋯ 分别复制）"));
          } else {
            toast(res.attachmentCount > 0 ? ("✓ 已复制文字及 " + res.attachmentCount + " 个文本附件") : "✓ 已复制文字");
          }
          return;
        }
      }

      // Windows native system clipboard via local server (supports multi-image FileDrop & mixed)
      try {
        const winRes = await api(
          "/api/cooperation/queue/" + encodeURIComponent(itemId) + "/copy-clipboard",
          { method: "POST", body: JSON.stringify({ mode }) },
        );
        if (winRes?.ok) {
          const imgCount = Number(winRes.imageCount || imgPaths.length || 0);
          if (mode === "images") {
            toast(imgCount > 1 ? ("✓ 已复制全部 " + imgCount + " 张图片（Ctrl+V 可一次粘贴）") : "✓ 已复制图片（可直接 Ctrl+V 粘贴）");
          } else if (mode === "mixed") {
            toast("✓ 已复制文字与 " + imgCount + " 张图片（聊天框若仅支持单类型，可在 ⋯ 分别复制文字或全部图片）");
          } else {
            toast(res.attachmentCount > 0 ? ("✓ 已复制文字及 " + res.attachmentCount + " 个文本附件") : "✓ 已复制文字");
          }
          return;
        }
      } catch {
        // Fall through to browser clipboard API when unsupported or unavailable
      }

      // Browser fallback when running outside native macOS app / Windows local server
      if (mode === "images" && imgList.length) {
        await copySingleImageToClipboard(imgList[0]);
        return;
      }
      await copyText(fullText || "");
      toast(hasImgs ? "✓ 已复制文字（浏览器环境图片请点开大图单独复制）" : "✓ 已复制文字");
    } catch (err) {
      toast("复制失败：" + (err?.message || err));
    }
  }

  function closeQueueAttachmentPreview() {
    const existing = document.getElementById("gcAttachmentPreviewModal");
    if (existing) existing.remove();
    if (window.__gcPreviewKeyHandler) {
      document.removeEventListener("keydown", window.__gcPreviewKeyHandler);
      window.__gcPreviewKeyHandler = null;
    }
  }

  function openQueueImagePreview(images, startIndex = 0) {
    const list = (Array.isArray(images) ? images : []).filter((im) => im && im.url);
    if (!list.length) return;
    closeQueueAttachmentPreview();
    let idx = Math.max(0, Math.min(list.length - 1, Number(startIndex) || 0));
    const backdrop = document.createElement("div");
    backdrop.id = "gcAttachmentPreviewModal";
    backdrop.className = "gc-preview-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");

    const render = () => {
      const cur = list[idx];
      const countText = list.length > 1 ? ((idx + 1) + " / " + list.length) : "";
      backdrop.innerHTML =
        '<div class="gc-preview-topbar">' +
          '<div class="gc-preview-title">' + esc(cur.name || "附带图片") + (countText ? '<span class="gc-preview-meta">' + esc(countText) + '</span>' : '') + '</div>' +
          '<div class="gc-preview-actions">' +
            '<button type="button" class="gc-preview-btn" data-preview-copy-img="1" aria-label="复制图片">复制图片</button>' +
            '<button type="button" class="gc-preview-btn" data-preview-close="1" aria-label="关闭预览">关闭 (Esc)</button>' +
          '</div>' +
        '</div>' +
        '<div class="gc-preview-stage">' +
          '<img class="gc-preview-img" src="' + esc(cur.url) + '" alt="' + esc(cur.name || "附带图片") + '" />' +
        '</div>' +
        (list.length > 1
          ? '<button type="button" class="gc-preview-nav is-prev" data-preview-prev="1" aria-label="上一张">‹</button>' +
            '<button type="button" class="gc-preview-nav is-next" data-preview-next="1" aria-label="下一张">›</button>'
          : '');
      backdrop.querySelector("[data-preview-close]")?.addEventListener("click", closeQueueAttachmentPreview);
      backdrop.querySelector("[data-preview-copy-img]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        copySingleImageToClipboard(cur);
      });
      backdrop.querySelector("[data-preview-prev]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        idx = (idx - 1 + list.length) % list.length;
        render();
      });
      backdrop.querySelector("[data-preview-next]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        idx = (idx + 1) % list.length;
        render();
      });
    };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop || e.target.classList.contains("gc-preview-stage")) {
        closeQueueAttachmentPreview();
      }
    });
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeQueueAttachmentPreview();
      } else if (list.length > 1 && e.key === "ArrowLeft") {
        e.preventDefault();
        idx = (idx - 1 + list.length) % list.length;
        render();
      } else if (list.length > 1 && e.key === "ArrowRight") {
        e.preventDefault();
        idx = (idx + 1) % list.length;
        render();
      }
    };
    window.__gcPreviewKeyHandler = onKey;
    document.addEventListener("keydown", onKey);
    render();
    document.body.appendChild(backdrop);
  }

  async function openQueueFilePreview({ name = "附件", size = 0, text = null, url = "" } = {}) {
    closeQueueAttachmentPreview();
    const backdrop = document.createElement("div");
    backdrop.id = "gcAttachmentPreviewModal";
    backdrop.className = "gc-preview-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    let loadedText = typeof text === "string" ? text : null;

    const render = (bodyText, isError = false) => {
      backdrop.innerHTML =
        '<div class="gc-preview-topbar">' +
          '<div class="gc-preview-title">' + esc(name) + (size ? '<span class="gc-preview-meta">' + esc(formatFileSize(size)) + '</span>' : '') + '</div>' +
          '<div class="gc-preview-actions">' +
            (!isError && typeof loadedText === "string" ? '<button type="button" class="gc-preview-btn" data-preview-copy="1">复制内容</button>' : '') +
            '<button type="button" class="gc-preview-btn" data-preview-close="1" aria-label="关闭预览">关闭 (Esc)</button>' +
          '</div>' +
        '</div>' +
        '<div class="gc-preview-file-card">' +
          '<pre class="gc-preview-file-pre">' + esc(bodyText) + '</pre>' +
        '</div>';
      backdrop.querySelector("[data-preview-close]")?.addEventListener("click", closeQueueAttachmentPreview);
      backdrop.querySelector("[data-preview-copy-img]")?.addEventListener("click", (e) => {
        e.stopPropagation();
        copySingleImageToClipboard(cur);
      });
      backdrop.querySelector("[data-preview-copy]")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(loadedText || "");
          toast("✓ 已复制文件内容");
        } catch {
          toast("复制失败");
        }
      });
    };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeQueueAttachmentPreview();
    });
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeQueueAttachmentPreview();
      }
    };
    window.__gcPreviewKeyHandler = onKey;
    document.addEventListener("keydown", onKey);
    document.body.appendChild(backdrop);

    if (typeof loadedText === "string") {
      render(loadedText, false);
      return;
    }
    if (!url) {
      render("暂无可预览的文本内容", true);
      return;
    }
    render("正在加载文件内容…", false);
    try {
      const res = await api(url);
      if (res?.ok && typeof res.text === "string") {
        loadedText = res.text;
        render(loadedText, false);
      } else {
        render(res?.error || "附件不存在或已随发送自动清理", true);
      }
    } catch (err) {
      render("加载失败：" + (err?.message || err), true);
    }
  }

  function renderQueueImagesBar() {
    const bar = document.getElementById("queueImagePreviewBar");
    const hint = document.getElementById("queueImageCountHint");
    if (!bar) return;
    if (!pendingImageAttachments.length && !pendingFileAttachments.length) {
      bar.style.display = "none";
      bar.innerHTML = "";
      if (hint) { hint.style.display = "none"; hint.textContent = ""; }
      return;
    }
    bar.style.display = "flex";
    bar.innerHTML = pendingImageAttachments.map((img, idx) => (
      '<div class="unified-img-tile" data-preview-pending-img="' + idx + '" title="' + esc(img.name) + '（点击查看大图）">' +
        '<img src="' + esc(img.dataUrl || img.url || "") + '" alt="' + esc(img.name) + '" />' +
        '<button class="unified-img-rm" type="button" data-rm-img="' + idx + '" aria-label="移除此图">×</button>' +
      '</div>'
    )).join("") + pendingFileAttachments.map((f, idx) => (
      '<span class="queue-file-chip is-clickable" data-preview-pending-file="' + idx + '" title="' + esc(f.name) + '（点击查看内容）">' +
        '<span class="queue-file-chip-name">' + esc(f.name) + '</span>' +
        '<span class="card-meta">' + esc(formatFileSize(f.size)) + '</span>' +
        '<button class="queue-file-chip-rm" type="button" data-rm-file="' + idx + '" aria-label="移除此附件">×</button>' +
      '</span>'
    )).join("");
    bar.querySelectorAll("[data-preview-pending-img]").forEach((tile) => {
      tile.onclick = (e) => {
        if (e.target.closest("button")) return;
        const idx = Number(tile.dataset.previewPendingImg);
        openQueueImagePreview(pendingImageAttachments.map((im) => ({ url: im.dataUrl || im.url || "", name: im.name })), idx);
      };
    });
    bar.querySelectorAll("[data-preview-pending-file]").forEach((chip) => {
      chip.onclick = (e) => {
        if (e.target.closest("button")) return;
        const idx = Number(chip.dataset.previewPendingFile);
        const f = pendingFileAttachments[idx];
        if (f) {
          if (f.isExisting && f.url) openQueueFilePreview({ name: f.name, size: f.size, url: f.url });
          else openQueueFilePreview({ name: f.name, size: f.size, text: f.text });
        }
      };
    });
    bar.querySelectorAll("[data-rm-file]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.rmFile);
        if (Number.isInteger(idx) && idx >= 0 && idx < pendingFileAttachments.length) {
          pendingFileAttachments.splice(idx, 1);
          renderQueueImagesBar();
        }
      };
    });
    bar.querySelectorAll("[data-rm-img]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.rmImg);
        if (Number.isInteger(idx) && idx >= 0 && idx < pendingImageAttachments.length) {
          pendingImageAttachments.splice(idx, 1);
          renderQueueImagesBar();
        }
      };
    });
    if (hint) {
      hint.style.display = "inline";
      const parts = [];
      if (pendingImageAttachments.length) parts.push(pendingImageAttachments.length + " 张图");
      if (pendingFileAttachments.length) parts.push(pendingFileAttachments.length + " 个文件");
      hint.textContent = "已附 " + parts.join(" · ");
    }
  }

  function clearQueueImages() {
    pendingImageAttachments = [];
    pendingFileAttachments = [];
    renderQueueImagesBar();
  }

  function compressQueueImageDataUrl(rawDataUrl, { maxEdge = 1440, jpegQuality = 0.84, minConvertBytes = 160_000 } = {}) {
    return new Promise((resolve) => {
      const fallback = () => {
        const commaIdx = rawDataUrl.indexOf(",");
        const base64 = commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : "";
        const bytes = Math.round(base64.length * 0.75);
        resolve({ dataUrl: rawDataUrl, base64, origBytes: bytes, finalBytes: bytes, width: 0, height: 0, compressed: false });
      };
      if (!rawDataUrl || typeof Image === "undefined" || typeof document === "undefined") return fallback();
      const commaIdx = rawDataUrl.indexOf(",");
      const origBase64 = commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : "";
      const origBytes = Math.round(origBase64.length * 0.75);
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 0;
          const nh = img.naturalHeight || img.height || 0;
          if (!nw || !nh) return fallback();
          const longest = Math.max(nw, nh);
          const needsResize = longest > maxEdge;
          if (!needsResize && origBytes <= minConvertBytes) {
            return resolve({ dataUrl: rawDataUrl, base64: origBase64, origBytes, finalBytes: origBytes, width: nw, height: nh, compressed: false });
          }
          const scale = needsResize ? (maxEdge / longest) : 1;
          const w = Math.max(1, Math.round(nw * scale));
          const h = Math.max(1, Math.round(nh * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) return fallback();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, w, h);
          let hasAlpha = false;
          try {
            const px = ctx.getImageData(0, 0, w, h).data;
            for (let i = 3; i < px.length; i += 16) {
              if (px[i] < 250) { hasAlpha = true; break; }
            }
          } catch {
            hasAlpha = false;
          }
          let bestDataUrl = canvas.toDataURL("image/png");
          if (!hasAlpha) {
            const jpgUrl = canvas.toDataURL("image/jpeg", jpegQuality);
            if (jpgUrl.length < bestDataUrl.length) bestDataUrl = jpgUrl;
          }
          const nextComma = bestDataUrl.indexOf(",");
          const nextBase64 = nextComma >= 0 ? bestDataUrl.slice(nextComma + 1) : "";
          const finalBytes = Math.round(nextBase64.length * 0.75);
          if (!needsResize && finalBytes >= origBytes) {
            return resolve({ dataUrl: rawDataUrl, base64: origBase64, origBytes, finalBytes: origBytes, width: nw, height: nh, compressed: false });
          }
          resolve({ dataUrl: bestDataUrl, base64: nextBase64, origBytes, finalBytes, width: w, height: h, compressed: finalBytes < origBytes || needsResize });
        } catch {
          fallback();
        }
      };
      img.onerror = fallback;
      img.src = rawDataUrl;
    });
  }
  window.__compressQueueImageDataUrl = compressQueueImageDataUrl;

  async function appendQueueImageDataUrl(rawDataUrl, origName = "") {
    if (!rawDataUrl) return;
    if (pendingImageAttachments.length >= MAX_QUEUE_IMAGES) {
      toast("单条最多附带 " + MAX_QUEUE_IMAGES + " 张图片");
      return;
    }
    const out = await compressQueueImageDataUrl(rawDataUrl);
    if (!out.base64) return toast("图片读取失败");
    if (pendingImageAttachments.length >= MAX_QUEUE_IMAGES) return;
    const isJpeg = out.dataUrl.startsWith("data:image/jpeg");
    const fallbackName = origName || ("image-" + (pendingImageAttachments.length + 1) + ".png");
    const finalName = isJpeg ? fallbackName.replace(/\\.png$/i, ".jpg") : fallbackName;
    pendingImageAttachments.push({
      name: finalName,
      base64: out.base64,
      dataUrl: out.dataUrl,
    });
    renderQueueImagesBar();
    if (out.compressed && out.origBytes > out.finalBytes + 20_000) {
      toast("已自动压缩图片 " + formatFileSize(out.origBytes) + " → " + formatFileSize(out.finalBytes) + "（省视觉 Token）");
    }
  }

  function appendQueueImageFile(file) {
    if (!file) return;
    if (pendingImageAttachments.length >= MAX_QUEUE_IMAGES) {
      toast("单条最多附带 " + MAX_QUEUE_IMAGES + " 张图片");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const rawDataUrl = String(reader.result || "");
      if (!rawDataUrl) return toast("图片读取失败");
      await appendQueueImageDataUrl(rawDataUrl, file.name || "");
    };
    reader.readAsDataURL(file);
  }

  function setQueueImageAttachment(file) {
    if (!file) {
      clearQueueImages();
      return;
    }
    appendQueueImageFile(file);
  }

  function appendQueueFileAttachment(file) {
    if (!file) return;
    const name = file.name || "attachment.txt";
    if (!isSupportedQueueFile(name)) {
      toast("暂不支持「" + name + "」：只能附图片与文本类文件（txt/md/json/csv/代码等）；PDF/Office/压缩包请先转文本、截图，或在 Gemini 里手动上传");
      return;
    }
    if (pendingFileAttachments.length >= MAX_QUEUE_FILES) {
      toast("单条最多附带 " + MAX_QUEUE_FILES + " 个文件");
      return;
    }
    if (file.size > MAX_QUEUE_FILE_BYTES) {
      toast("「" + name + "」超过 " + Math.round(MAX_QUEUE_FILE_BYTES / 1024) + " KB 上限（当前 " + formatFileSize(file.size) + "）");
      return;
    }
    const totalBytes = pendingFileAttachments.reduce((sum, f) => sum + Number(f.size || 0), 0) + file.size;
    if (totalBytes > MAX_QUEUE_FILES_TOTAL_BYTES) {
      toast("文件附件总大小超过 " + Math.round(MAX_QUEUE_FILES_TOTAL_BYTES / 1024) + " KB 上限");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      if (text.includes("\\u0000")) {
        toast("「" + name + "」看起来是二进制文件，暂不支持随队列发送");
        return;
      }
      if (pendingFileAttachments.length >= MAX_QUEUE_FILES) return;
      pendingFileAttachments.push({ name, size: file.size, text });
      renderQueueImagesBar();
    };
    reader.onerror = () => toast("读取「" + name + "」失败");
    reader.readAsText(file);
  }

  function appendQueueAttachmentFile(file) {
    if (!file) return;
    if (String(file.type || "").startsWith("image/")) appendQueueImageFile(file);
    else appendQueueFileAttachment(file);
  }

  const btnAddQueueImagesEl = document.getElementById("btnAddQueueImages");
  const queueImageFileInputEl = document.getElementById("queueImageFileInput");
  if (btnAddQueueImagesEl && queueImageFileInputEl) {
    btnAddQueueImagesEl.onclick = () => queueImageFileInputEl.click();
    queueImageFileInputEl.onchange = () => {
      const files = Array.from(queueImageFileInputEl.files || []);
      for (const f of files) appendQueueAttachmentFile(f);
      queueImageFileInputEl.value = "";
    };
  }

  const queueInputEl = document.getElementById("queueInput");
  const unifiedComposerBoxEl = document.getElementById("unifiedComposerBox") || queueInputEl;
  const btnExpandQueueInputEl = document.getElementById("btnExpandQueueInput");
  if (btnExpandQueueInputEl && unifiedComposerBoxEl) {
    const EXPAND_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
    const COLLAPSE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
    btnExpandQueueInputEl.addEventListener("click", () => {
      const isExpanded = unifiedComposerBoxEl.classList.toggle("expanded");
      btnExpandQueueInputEl.setAttribute("aria-pressed", isExpanded ? "true" : "false");
      btnExpandQueueInputEl.title = isExpanded ? "收起输入框" : "放大输入框";
      btnExpandQueueInputEl.setAttribute("aria-label", isExpanded ? "收起输入框" : "放大输入框");
      btnExpandQueueInputEl.innerHTML = isExpanded ? COLLAPSE_SVG : EXPAND_SVG;
      if (queueInputEl) queueInputEl.focus();
    });
  }
  function extractHtmlDataImageUrls(htmlStr) {
    if (!htmlStr || typeof htmlStr !== "string" || !/<img\\b/i.test(htmlStr)) return [];
    const out = [];
    const seen = new Set();
    const re = /<img\\b[^>]*\\bsrc\\s*=\\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
    let m;
    while ((m = re.exec(htmlStr)) !== null) {
      const src = String(m[1] || m[2] || "").trim();
      if (!src || !/^data:image\\//i.test(src)) continue;
      const sig = src.length + ":" + src.slice(0, 64);
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(src);
      if (out.length >= MAX_QUEUE_IMAGES) break;
    }
    return out;
  }

  function insertTextIntoTextareaAtCaret(ta, rawText) {
    if (!ta) return;
    const clean = String(rawText || "").replace(/\\uFFFC/g, "");
    if (!clean) return;
    const val = String(ta.value || "");
    const start = typeof ta.selectionStart === "number" ? ta.selectionStart : val.length;
    const end = typeof ta.selectionEnd === "number" ? ta.selectionEnd : val.length;
    ta.value = val.slice(0, start) + clean + val.slice(end);
    const nextPos = start + clean.length;
    try {
      ta.focus();
      ta.setSelectionRange(nextPos, nextPos);
    } catch {}
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function isPureImageFilenameEcho(plainText, imgNames) {
    const clean = String(plainText || "").replace(/\\uFFFC/g, "").trim();
    if (!clean || !imgNames || !imgNames.length) return false;
    const nameSet = new Set(imgNames.map((n) => String(n || "").trim().toLowerCase()).filter(Boolean));
    if (!nameSet.size) return false;
    const lines = clean.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
    return lines.length > 0 && lines.every((line) => {
      const low = line.toLowerCase();
      const base = low.split(/[\\\\/]/).pop() || low;
      return nameSet.has(low) || nameSet.has(base);
    });
  }

  function collectClipboardFiles(dt) {
    const imgFiles = [];
    const otherFiles = [];
    const seen = new Set();
    const pushFile = (f) => {
      if (!f) return;
      const key = String(f.name || "") + "|" + Number(f.size || 0) + "|" + String(f.type || "");
      if (f.size > 0 && seen.has(key)) return;
      if (f.size > 0) seen.add(key);
      if (String(f.type || "").startsWith("image/")) imgFiles.push(f);
      else otherFiles.push(f);
    };
    if (dt.files && dt.files.length) {
      for (const f of dt.files) pushFile(f);
    }
    if (dt.items) {
      for (const it of dt.items) {
        if (it.kind === "file") pushFile(it.getAsFile());
      }
    }
    return { imgFiles, otherFiles };
  }

  function handleRichComposerPaste(e, { inputEl, onImageFile, onImageDataUrl, onOtherFile }) {
    const dt = e.clipboardData;
    if (!dt) return;
    const { imgFiles, otherFiles } = collectClipboardFiles(dt);
    const plainTextRaw = String(dt.getData("text/plain") || "");
    const htmlText = String(dt.getData("text/html") || "");
    const htmlDataImages = extractHtmlDataImageUrls(htmlText);
    const hasHtmlImgTag = /<img\\b/i.test(htmlText);
    const hasObjPlaceholder = plainTextRaw.includes("\\uFFFC");
    const hasNativeRichReader = Boolean(window.webkit?.messageHandlers?.readClipboardRich);

    const hasAnyMediaSignal = imgFiles.length > 0 || otherFiles.length > 0 || hasHtmlImgTag || hasObjPlaceholder;
    if (!hasAnyMediaSignal) return;

    e.preventDefault();

    const applyWebFallback = () => {
      const useHtmlImgs = htmlDataImages.length > imgFiles.length;
      const imgNames = useHtmlImgs ? [] : imgFiles.map((f) => f.name || "");
      const textToInsert = isPureImageFilenameEcho(plainTextRaw, imgNames) ? "" : plainTextRaw;
      if (textToInsert) insertTextIntoTextareaAtCaret(inputEl, textToInsert);
      if (useHtmlImgs) {
        for (let i = 0; i < htmlDataImages.length; i++) {
          onImageDataUrl(htmlDataImages[i], "pasted-image-" + (i + 1) + ".png");
        }
      } else {
        for (const f of imgFiles) onImageFile(f);
      }
      if (onOtherFile) {
        for (const f of otherFiles) onOtherFile(f);
      }
    };

    // In macOS WKWebView, NSPasteboard often holds multiple fileURL images or file:// HTML <img>
    // tags that WebKit truncates to 1 image in DataTransfer; read all images + text natively.
    if (hasNativeRichReader && (imgFiles.length > 0 || hasHtmlImgTag || hasObjPlaceholder)) {
      callNativeReadClipboardRich().then((res) => {
        const nativeImages = Array.isArray(res?.images) ? res.images : [];
        const nativeText = typeof res?.text === "string" ? res.text : "";
        if (res?.ok && (nativeImages.length > 0 || nativeText)) {
          const textToInsert = nativeText || (isPureImageFilenameEcho(plainTextRaw, nativeImages.map((im) => im.name || "")) ? "" : plainTextRaw);
          if (textToInsert) insertTextIntoTextareaAtCaret(inputEl, textToInsert);
          if (nativeImages.length >= Math.max(imgFiles.length, htmlDataImages.length)) {
            for (const im of nativeImages) {
              if (im?.dataUrl) onImageDataUrl(im.dataUrl, im.name || "");
            }
          } else if (htmlDataImages.length > imgFiles.length) {
            for (let i = 0; i < htmlDataImages.length; i++) {
              onImageDataUrl(htmlDataImages[i], "pasted-image-" + (i + 1) + ".png");
            }
          } else {
            for (const f of imgFiles) onImageFile(f);
          }
          if (onOtherFile) {
            for (const f of otherFiles) onOtherFile(f);
          }
          return;
        }
        applyWebFallback();
      }).catch(applyWebFallback);
      return;
    }

    applyWebFallback();
  }

  queueInputEl.addEventListener("paste", (e) => {
    handleRichComposerPaste(e, {
      inputEl: queueInputEl,
      onImageFile: (f) => appendQueueImageFile(f),
      onImageDataUrl: (url, name) => appendQueueImageDataUrl(url, name),
      onOtherFile: (f) => appendQueueFileAttachment(f),
    });
  });
  const RECENT_MENTIONS_KEY = "cooperation_recent_mentions_v1";
  const BUILTIN_GEMINI_MENTIONS = [
    { name: "Google Drive", desc: "云端硬盘检索与文件", kind: "扩展" },
    { name: "Gmail", desc: "邮件查询与草稿", kind: "扩展" },
    { name: "Google Docs", desc: "文档读写", kind: "扩展" },
    { name: "YouTube", desc: "视频检索与总结", kind: "扩展" },
    { name: "Google Calendar", desc: "日程与提醒", kind: "扩展" },
    { name: "Google Maps", desc: "地点与路线", kind: "扩展" },
    { name: "Google Workspace", desc: "Workspace 套件", kind: "扩展" },
    { name: "Antigravity", desc: "本地 Agent 协作", kind: "扩展" },
  ];

  function loadRecentMentions() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_MENTIONS_KEY) || "[]");
      return Array.isArray(arr) ? arr.map((s) => String(s || "").trim()).filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function rememberMention(name) {
    const clean = String(name || "").trim().replace(/^@+/, "");
    if (!clean || clean.length > 48) return;
    const prev = loadRecentMentions().filter((x) => x.toLowerCase() !== clean.toLowerCase());
    prev.unshift(clean);
    try {
      localStorage.setItem(RECENT_MENTIONS_KEY, JSON.stringify(prev.slice(0, 20)));
    } catch {}
  }

  const liveGeminiMentionsCache = new Map(); // queryLow -> { ts, items }
  let liveMentionFetchTimer = null;
  let liveMentionFetching = false;

  function callNativeFetchGeminiMentions(query = "") {
    if (!window.webkit?.messageHandlers?.fetchGeminiMentions) {
      return Promise.resolve({ ok: false, items: [] });
    }
    return new Promise((resolve) => {
      const reqId = "gm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      const timer = setTimeout(() => {
        nativeMentionsWaitersGlobal.delete(reqId);
        resolve({ ok: false, items: [] });
      }, 2500);
      nativeMentionsWaitersGlobal.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: false, items: [] });
      });
      window.webkit.messageHandlers.fetchGeminiMentions.postMessage({ reqId, query: String(query || "") });
    });
  }

  async function refreshLiveGeminiMentions(query = "", force = false) {
    const qLow = String(query || "").trim().toLowerCase();
    const cached = liveGeminiMentionsCache.get(qLow);
    if (!force && cached && Date.now() - cached.ts < 45000 && cached.items.length > 0) {
      return cached.items;
    }
    if (liveMentionFetching) return cached?.items || [];
    liveMentionFetching = true;
    try {
      const res = await callNativeFetchGeminiMentions(query);
      const items = Array.isArray(res?.items) ? res.items : [];
      if (items.length > 0) {
        liveGeminiMentionsCache.set(qLow, { ts: Date.now(), items });
        if (composerCmdState.open && composerCmdState.trigger === "@") {
          updateComposerCmdAutocomplete(true);
        }
      }
      return items;
    } finally {
      liveMentionFetching = false;
    }
  }

  function getAllKnownMentions(query = "") {
    const out = [];
    const seen = new Set();
    const push = (name, desc, kind) => {
      const clean = String(name || "").trim().replace(/^@+/, "");
      if (!clean) return;
      const k = clean.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ name: clean, desc: desc || "", kind: kind || "Gemini" });
    };
    const qLow = String(query || "").trim().toLowerCase();
    // 1. Exact live items mirrored from Gemini.app's real @ popover (query-specific first, then base @ list)
    const exactLive = liveGeminiMentionsCache.get(qLow)?.items || [];
    for (const it of exactLive) push(it.name, it.desc, it.kind || "Gemini");
    const baseLive = liveGeminiMentionsCache.get("")?.items || [];
    for (const it of baseLive) push(it.name, it.desc, it.kind || "Gemini");
    // 2. Local custom MCP name & user's recent @ mentions
    const mcpName = String(window.__mcpEffectiveServerName || "").trim();
    if (mcpName) push(mcpName, "本机 MCP 服务", "MCP");
    for (const r of loadRecentMentions()) push(r, "最近使用", "常用");
    // 3. Fallback built-ins only if Gemini.app hasn't returned a live list yet
    if (!exactLive.length && !baseLive.length) {
      for (const b of BUILTIN_GEMINI_MENTIONS) push(b.name, b.desc, b.kind);
    }
    return out;
  }

  // Do NOT probe Gemini.app's composer on app launch/refresh: injecting "@" into
  // Gemini.app's input box pops open Gemini's @ autocomplete menu every time the
  // Cooperation UI loads. Live @ mentions are fetched strictly on demand when the
  // user types "@" inside the Cooperation composer.

  function detectLeadingMention(text) {
    const s = String(text || "").trimStart();
    if (!s.startsWith("@")) return "";
    // First match longest known multi-word or single-word mention (e.g. "@Ry Mac ", "@Google Drive ")
    const known = getAllKnownMentions().sort((a, b) => b.name.length - a.name.length);
    for (const m of known) {
      const prefix = "@" + m.name;
      if (s.toLowerCase().startsWith(prefix.toLowerCase())) {
        const nextCh = s.charAt(prefix.length);
        if (!nextCh || /\\s/.test(nextCh)) {
          return s.slice(1, 1 + m.name.length);
        }
      }
    }
    // Fallback: single-token @mention followed by whitespace (e.g. "@mac-mcp-server 帮我...")
    const match = s.match(/^@([^\\s@]{1,36})(?=\\s)/);
    return match ? match[1] : "";
  }

  const composerCmdPopEl = document.getElementById("composerCmdPopover");
  let composerCmdState = { open: false, trigger: "", startIdx: -1, endIdx: -1, items: [], groups: [], activeIdx: 0 };
  let composerCmdDismissed = null; // { trigger, startIdx }

  function closeComposerCmdPopover({ dismissCurrent = false } = {}) {
    if (dismissCurrent && composerCmdState.open && composerCmdState.startIdx >= 0) {
      composerCmdDismissed = { trigger: composerCmdState.trigger, startIdx: composerCmdState.startIdx };
    }
    composerCmdState = { open: false, trigger: "", startIdx: -1, endIdx: -1, items: [], groups: [], activeIdx: 0 };
    if (composerCmdPopEl) {
      composerCmdPopEl.classList.remove("open");
      composerCmdPopEl.innerHTML = "";
    }
  }

  let _selfHandoffPollTimer = null;
  let _activeHandoffInspect = null; // { source, data }

  function cancelActiveHandoffSummarize() {
    if (_selfHandoffPollTimer) {
      clearInterval(_selfHandoffPollTimer);
      _selfHandoffPollTimer = null;
    }
  }
  window.__cancelUnifiedHandoffSummarize = cancelActiveHandoffSummarize;

  async function fetchSessionHandoffData({ session_key = "", conv_id = "", title = "", mode = "auto" } = {}) {
    const qs = new URLSearchParams();
    if (session_key) qs.set("session_key", session_key);
    if (conv_id) qs.set("conv_id", conv_id);
    if (title) qs.set("title", title);
    if (mode && mode !== "auto") qs.set("mode", mode);
    return api("/api/cooperation/sessions/handoff?" + qs.toString());
  }

  function buildCapsuleFromServerData(res, overrideSourceType = "") {
    const sourceType = overrideSourceType || res.source_type || "assembled_local";
    const structured = sourceType === "assembled_local"
      ? (res.assembled_structured || res.structured)
      : res.structured;
    const text = sourceType === "assembled_local"
      ? (res.assembled_text || res.text)
      : res.text;
    if (window.__gcHandoffCapsule?.createHandoffCapsule) {
      return window.__gcHandoffCapsule.createHandoffCapsule({
        session_key: res.session_key || "",
        conv_id: res.conv_id || "",
        gemini_conv_id: res.gemini_conv_id || "",
        title: res.title || "历史会话",
        source_type: sourceType,
        status: "ready",
        freshness: res.freshness || "missing",
        freshness_reason: res.freshness_reason || "",
        freshness_label: res.freshness_label || "",
        structured,
        text,
        summary_updated_at: res.summary_updated_at || "",
      });
    }
    return {
      kind: "session_handoff",
      session_key: res.session_key || "",
      conv_id: res.conv_id || "",
      gemini_conv_id: res.gemini_conv_id || "",
      title: res.title || "历史会话",
      label: res.label || ("续接：" + (res.title || "历史会话")),
      source_type: sourceType,
      source_badge: res.source_badge || "现有记录拼装",
      source_quota_hint: res.source_quota_hint || "0 额度",
      status: "ready",
      structured: structured || {},
      text: text || "",
    };
  }

  function closeHandoffPickerDialog() {
    const dlg = document.getElementById("handoffPickerDialog");
    if (dlg?.open) dlg.close();
  }

  function renderHandoffSourceChoiceStep(source, data) {
    const dlg = document.getElementById("handoffPickerDialog");
    const stepSel = document.getElementById("handoffPickerStepSelect");
    const stepChoice = document.getElementById("handoffPickerStepChoice");
    const body = document.getElementById("handoffChoiceBody");
    if (!dlg || !stepSel || !stepChoice || !body) return;

    stepSel.style.display = "none";
    stepChoice.style.display = "block";

    const isFresh = data.freshness === "fresh";
    const freshnessTitle = isFresh ? "本地已有新鲜总结" : (data.freshness === "stale" ? "本地总结已过期" : "本地暂无总结");
    const freshnessPillCls = isFresh ? "is-ready" : "is-warn";
    const freshnessReason = data.freshness_label || (
      isFresh
        ? "可直接 0 额度复用已有总结，也可再花 1 轮向旧会话重新现总结"
        : (data.freshness === "stale" ? "该会话已有较新对话或总结时间较久" : "该会话尚未保存过结构化总结")
    );
    const previewBits = [];
    if (data.has_summary) previewBits.push(isFresh ? "本地新鲜总结" : "已有旧总结");
    if (data.prompt_count > 0) previewBits.push(data.prompt_count + " 条近期提问");
    if (data.has_git) previewBits.push("当前工作区 Git 状态");

    const zeroQuotaTitle = isFresh ? "复用本地新鲜总结（立即生成）" : "用现有记录拼装（立即生成）";
    const zeroQuotaDesc = isFresh
      ? "不向旧会话发消息，直接复用本地已保存的新鲜总结，生成可编辑续接全文。"
      : ("不向旧会话发消息，直接拼装本地记录" + (previewBits.length ? ("（" + esc(previewBits.join("、")) + "、HANDOFF.md）") : "（已有总结、备注、HANDOFF、近期提问与 Git 状态）") + "生成可编辑续接全文。");
    const liveTitle = isFresh ? "重新现总结（再花 1 轮刷新）" : "现总结（推荐，结构化完整）";

    body.innerHTML =
      '<div class="handoff-choice-banner">' +
        '<div class="handoff-choice-source-title">来源会话：<strong>' + esc(data.title || source.title || "历史会话") + '</strong></div>' +
        '<div class="handoff-choice-reason"><span class="handoff-status-pill ' + freshnessPillCls + '">' + esc(freshnessTitle) + '</span> ' + esc(freshnessReason) + '</div>' +
      '</div>' +
      '<div class="handoff-choice-grid">' +
        '<button type="button" class="handoff-choice-card' + (isFresh ? '' : ' is-primary') + '" id="btnHandoffChooseLive">' +
          '<div class="handoff-choice-card-head"><strong>' + liveTitle + '</strong><span class="handoff-meta-pill">花 1 轮</span></div>' +
          '<div class="card-meta">向旧会话发送结构化总结命令（目标 / 已完成 / 进行中 / 关键文件与决策 / 报错 / 下一步），完成后自动回显全文到队列胶囊，可预览编辑后再发新会话。</div>' +
        '</button>' +
        '<button type="button" class="handoff-choice-card' + (isFresh ? ' is-primary' : '') + '" id="btnHandoffChooseAssemble">' +
          '<div class="handoff-choice-card-head"><strong>' + zeroQuotaTitle + '</strong><span class="handoff-meta-pill">0 额度</span></div>' +
          '<div class="card-meta">' + zeroQuotaDesc + '</div>' +
        '</button>' +
      '</div>' +
      '<div class="handoff-choice-foot">' +
        '<button type="button" class="btn xs" id="btnHandoffBackToSelect">← 重选来源会话</button>' +
      '</div>';

    document.getElementById("btnHandoffBackToSelect")?.addEventListener("click", () => {
      stepChoice.style.display = "none";
      stepSel.style.display = "block";
    });
    document.getElementById("btnHandoffChooseAssemble")?.addEventListener("click", () => {
      const cap = buildCapsuleFromServerData(data, isFresh ? "fresh_summary" : "assembled_local");
      closeHandoffPickerDialog();
      window.__COOPERATION_HUD__?.setHandoffCapsule?.(cap, { autoExpand: true });
      toast(isFresh
        ? ("✓ 已复用「" + cap.title + "」本地新鲜总结（0 额度，可直接编辑）")
        : "✓ 已用现有记录拼装续接胶囊（0 额度，可直接编辑）");
      document.getElementById("queueInput")?.focus();
    });
    document.getElementById("btnHandoffChooseLive")?.addEventListener("click", () => {
      closeHandoffPickerDialog();
      runStructuredLiveSummarize(source, data).catch((err) => {
        toast("现总结启动失败：" + (err?.message || err));
      });
    });

    if (!dlg.open) dlg.showModal();
  }

  async function inspectAndAttachHandoffSource(source = {}, { forceAssemble = false } = {}) {
    try {
      const data = await fetchSessionHandoffData({
        session_key: source.session_key || "",
        conv_id: source.conv_id || "",
        title: source.title || "",
        mode: forceAssemble ? "assemble" : "auto",
      });
      if (!data?.ok) {
        toast("未能读取该会话的续接上下文");
        return null;
      }
      _activeHandoffInspect = { source, data };

      if (forceAssemble) {
        const cap = buildCapsuleFromServerData(data, "assembled_local");
        closeHandoffPickerDialog();
        window.__COOPERATION_HUD__?.setHandoffCapsule?.(cap, { autoExpand: true });
        toast("✓ 已改用现有记录拼装续接胶囊（0 额度）");
        return cap;
      }

      // Always let the user choose between 0-quota (reuse/assemble) and 1-turn live summarize
      // so switching strategy on a repeated /handoff is always possible.
      renderHandoffSourceChoiceStep(source, data);
      return data;
    } catch (err) {
      toast("加载会话续接信息失败：" + (err?.message || err));
      return null;
    }
  }

  async function runStructuredLiveSummarize(source = {}, handoffData = null) {
    cancelActiveHandoffSummarize();
    document.querySelector('.tab-btn[data-tab="queue"]')?.click();

    const data = handoffData || await fetchSessionHandoffData({
      session_key: source.session_key || "",
      conv_id: source.conv_id || "",
      title: source.title || "",
    }).catch(() => null);

    const srcKey = String(data?.session_key || source.session_key || "").trim();
    const srcConvId = String(data?.conv_id || source.conv_id || "").trim();
    const srcGeminiConvId = String(data?.gemini_conv_id || source.gemini_conv_id || "").trim();
    const safeTitle = String(data?.title || source.title || srcKey || "历史会话").trim();
    const prevSummary = String(data?.summary || "").trim();
    const prevSummaryUpdatedAt = String(data?.summary_updated_at || "").trim();

    const summarizePrompt = data?.summarize_prompt || (window.__gcHandoffCapsule?.buildStructuredSummarizePrompt
      ? window.__gcHandoffCapsule.buildStructuredSummarizePrompt({ title: safeTitle, session_key: srcKey, gemini_conv_id: srcGeminiConvId })
      : "请按目标、已完成、进行中、关键文件与决策、报错、下一步生成结构化总结。");

    // Put visible "总结中" capsule above queue WITHOUT touching queueInput!
    const summarizingCap = window.__gcHandoffCapsule?.createHandoffCapsule
      ? window.__gcHandoffCapsule.createHandoffCapsule({
          session_key: srcKey,
          conv_id: srcConvId,
          gemini_conv_id: srcGeminiConvId,
          title: safeTitle,
          source_type: "live_summary",
          status: "summarizing",
          freshness: data?.freshness || "missing",
          freshness_label: data?.freshness_label || "",
          progress_text: "正在向「" + safeTitle + "」发送结构化总结命令，等待回显…",
        })
      : { kind: "session_handoff", session_key: srcKey, conv_id: srcConvId, gemini_conv_id: srcGeminiConvId, title: safeTitle, label: "续接：" + safeTitle, source_type: "live_summary", status: "summarizing", text: "" };
    window.__COOPERATION_HUD__?.setHandoffCapsule?.(summarizingCap, { autoExpand: true });

    const markFailed = (reason) => {
      cancelActiveHandoffSummarize();
      window.__COOPERATION_HUD__?.updateHandoffCapsule?.({
        status: "failed",
        error: reason || "向旧会话发送结构化总结命令失败",
      }, { autoExpand: true });
      toast("⚠ 现总结失败（用户输入已保留），可重试或改用现有记录拼装");
    };

    // Send structured summarize command to the source session (Web or Gemini.app)
    let sendOk = false;
    try {
      const isWebSource = srcKey.startsWith("web:");
      if (isWebSource) {
        const webTargetId = srcGeminiConvId || srcKey.slice(4);
        const webRes = await api("/api/cooperation/research/jobs", {
          method: "POST",
          body: JSON.stringify({
            title: "结构化续接总结：" + safeTitle.slice(0, 32),
            prompt: summarizePrompt,
            target: "gemini_web",
            target_url: webTargetId ? ("https://gemini.google.com/app/" + webTargetId) : "",
            mode: "chat",
            wait_for_claim: true,
            claim_timeout_ms: 12000,
          }),
        });
        sendOk = Boolean(webRes?.ok);
        if (!sendOk) {
          markFailed(webRes?.error || "网页版扩展未连接或发送总结命令失败");
          return;
        }
      } else {
        let sendRes = await sendPayloadToGemini({
          text: summarizePrompt,
          auto_send: true,
          targetSessionKey: srcKey,
          targetSessionTitle: safeTitle,
          targetConvId: srcGeminiConvId,
          checkBusyAfterSwitch: false,
          silentBackground: true,
          bypassIdleGate: true,
        });
        if (!sendRes?.pasted && (sendRes?.waiting_user_idle || sendRes?.background_deferred)) {
          window.__COOPERATION_HUD__?.updateHandoffCapsule?.({
            status: "summarizing",
            progress_text: "正在切往「" + safeTitle + "」发送结构化总结命令…",
          }, { autoExpand: true });
          sendRes = await sendPayloadToGemini({
            text: summarizePrompt,
            auto_send: true,
            targetSessionKey: srcKey,
            targetSessionTitle: safeTitle,
            targetConvId: srcGeminiConvId,
            checkBusyAfterSwitch: false,
            silentBackground: false,
            bypassIdleGate: true,
          });
        }
        sendOk = Boolean(sendRes?.pasted);
        if (!sendOk) {
          markFailed(sendRes?.hint || "未能将总结命令发到旧会话（请确认 Gemini.app 已打开或改用现有记录拼装）");
          return;
        }
      }
    } catch (err) {
      markFailed("发送总结命令异常：" + (err?.message || err));
      return;
    }

    toast("⏳ 已向「" + safeTitle + "」发送结构化总结命令，完成后将自动回显到胶囊…");
    const startedAt = Date.now();
    let sawBusy = false;
    let idleStreak = 0;

    _selfHandoffPollTimer = setInterval(async () => {
      try {
        const hRes = await fetchSessionHandoffData({
          session_key: srcKey,
          conv_id: srcConvId || srcGeminiConvId,
          title: safeTitle,
        });
        const newSummary = String(hRes?.summary || "").trim();
        const newUpdatedAt = String(hRes?.summary_updated_at || "").trim();
        const summaryUpdated = Boolean(newSummary) && (
          newSummary !== prevSummary || (newUpdatedAt && newUpdatedAt !== prevSummaryUpdatedAt)
        );
        if (summaryUpdated) {
          cancelActiveHandoffSummarize();
          try { await loadState(); } catch {}
          const parsedStruct = window.__gcHandoffCapsule?.parseStructuredSummary
            ? window.__gcHandoffCapsule.parseStructuredSummary(newSummary)
            : (hRes.structured || {});
          const readyCap = window.__gcHandoffCapsule?.createHandoffCapsule
            ? window.__gcHandoffCapsule.createHandoffCapsule({
                session_key: srcKey,
                conv_id: hRes.conv_id || srcConvId,
                gemini_conv_id: hRes.gemini_conv_id || srcGeminiConvId,
                title: safeTitle,
                source_type: "live_summary",
                status: "ready",
                freshness: "fresh",
                structured: parsedStruct,
                summary_updated_at: newUpdatedAt,
              })
            : buildCapsuleFromServerData(hRes, "live_summary");
          window.__COOPERATION_HUD__?.setHandoffCapsule?.(readyCap, { autoExpand: true });
          toast("✓ 结构化总结已回显到续接胶囊！请预览确认后带去新会话发送");
          return;
        }
        const elapsed = Date.now() - startedAt;
        if (elapsed >= 4000) {
          const busyInfo = await getDispatchBusyState({ includeSidebar: false }).catch(() => null);
          if (busyInfo?.busy) {
            sawBusy = true;
            idleStreak = 0;
          } else if (sawBusy || elapsed >= 18000) {
            idleStreak += 1;
            if (idleStreak >= 3 && elapsed >= 20000) {
              markFailed("旧会话已完成回复，但未检测到 conv_organize 回写总结（可重试或改用现有记录拼装）");
              return;
            }
          }
        }
        if (elapsed >= 55000) {
          markFailed("等待结构化总结回显超时（可重试现总结或改用现有记录拼装）");
        }
      } catch {}
    }, 1500);
  }

  window.__retryUnifiedHandoffSummarize = (chip) => {
    if (!chip) return;
    runStructuredLiveSummarize({
      session_key: chip.session_key || "",
      conv_id: chip.conv_id || "",
      gemini_conv_id: chip.gemini_conv_id || "",
      title: chip.title || "",
    }).catch((err) => toast("重试失败：" + (err?.message || err)));
  };

  window.__fallbackUnifiedHandoffAssemble = (chip) => {
    cancelActiveHandoffSummarize();
    if (!chip) return;
    inspectAndAttachHandoffSource({
      session_key: chip.session_key || "",
      conv_id: chip.conv_id || "",
      gemini_conv_id: chip.gemini_conv_id || "",
      title: chip.title || "",
    }, { forceAssemble: true }).catch((err) => toast("本地拼装失败：" + (err?.message || err)));
  };

  function collectHandoffCandidateSessions(qLow = "") {
    const seenKeys = new Set();
    const seenTitles = new Set();
    const list = [];
    const genericTitles = new Set(["默认会话", "当前会话", "新会话", "Gemini", "Google Gemini"]);
    const convByKey = new Map();
    for (const c of (state.conversations || [])) {
      if (c.session_key) convByKey.set(c.session_key, c);
    }

    const pushCandidate = ({ session_key, conv_id, gemini_conv_id, title, summary, summary_updated_at, latest_activity_at, folder_name, is_open, busy }) => {
      const t = String(title || "").trim();
      if (!t || genericTitles.has(t)) return;
      if ((session_key && seenKeys.has(session_key)) || seenTitles.has(t.toLowerCase())) return;
      const hay = (t + " " + (summary || "") + " " + (folder_name || "")).toLowerCase();
      if (qLow && !hay.includes(qLow)) return;
      if (session_key) seenKeys.add(session_key);
      seenTitles.add(t.toLowerCase());
      const freshInfo = window.__gcHandoffCapsule?.evaluateHandoffSummaryFreshness
        ? window.__gcHandoffCapsule.evaluateHandoffSummaryFreshness({
            summary: summary || "",
            summaryUpdatedAt: summary_updated_at || "",
            latestActivityAt: latest_activity_at || "",
          })
        : { freshness: summary ? "fresh" : "missing" };
      const kindLabel = freshInfo.freshness === "fresh"
        ? "新鲜总结 · 0额度"
        : freshInfo.freshness === "stale"
          ? "总结已过期"
          : (is_open ? (busy ? "已打开 · 回复中" : "已打开") : "历史会话");
      list.push({
        action: "session_handoff",
        session_key: session_key || "",
        conv_id: conv_id || "",
        gemini_conv_id: gemini_conv_id || "",
        title: t,
        label: t,
        freshness: freshInfo.freshness,
        desc: summary ? String(summary).replace(/\\s+/g, " ").slice(0, 68) : (folder_name ? ("目录：" + folder_name) : "点击选择「现总结」或「现有记录拼装」"),
        kind: kindLabel,
      });
    };

    for (const s of [...openGeminiSessions.values()]) {
      if (!s?.session_key || s.session_key === "sess_default") continue;
      const matchedConv = convByKey.get(s.session_key);
      pushCandidate({
        session_key: s.session_key,
        conv_id: matchedConv?.id || "",
        gemini_conv_id: matchedConv?.gemini_conv_id || s.gemini_conv_id || "",
        title: s.session_title,
        summary: matchedConv?.summary || "",
        summary_updated_at: matchedConv?.summary_updated_at || (matchedConv?.summary ? matchedConv?.updated_at : ""),
        latest_activity_at: matchedConv?.last_reply_at || matchedConv?.updated_at || "",
        folder_name: matchedConv?.folder_name || "",
        is_open: true,
        busy: Boolean(s.busy),
      });
    }

    const convs = [...(state.conversations || [])].sort((a, b) =>
      String(b.last_reply_at || b.updated_at || b.created_at || "").localeCompare(String(a.last_reply_at || a.updated_at || a.created_at || "")),
    );
    for (const c of convs) {
      pushCandidate({
        session_key: c.session_key || "",
        conv_id: c.id || "",
        gemini_conv_id: c.gemini_conv_id || "",
        title: c.title,
        summary: c.summary || "",
        summary_updated_at: c.summary_updated_at || (c.summary ? c.updated_at : ""),
        latest_activity_at: c.last_reply_at || c.updated_at || "",
        folder_name: c.folder_name || "",
        is_open: false,
        busy: false,
      });
      if (list.length >= 24) break;
    }
    return list.slice(0, 24);
  }

  function renderHandoffPickerList(query = "") {
    const listEl = document.getElementById("handoffPickerList");
    if (!listEl) return;
    const candidates = collectHandoffCandidateSessions(String(query || "").trim().toLowerCase());
    if (!candidates.length) {
      listEl.innerHTML = '<div class="empty" style="padding:18px;">未找到可续接的历史会话 · 请先在 Gemini 打开会话或点「同步会话」</div>';
      return;
    }
    listEl.innerHTML = candidates.map((c, idx) => {
      const fCls = c.freshness === "fresh" ? "is-ready" : c.freshness === "stale" ? "is-warn" : "";
      return (
        '<button type="button" class="handoff-picker-row" data-hp-idx="' + idx + '" role="option">' +
          '<div class="handoff-picker-row-main">' +
            '<div class="handoff-picker-row-title">' + esc(c.title) + '</div>' +
            '<div class="card-meta handoff-picker-row-desc">' + esc(c.desc) + '</div>' +
          '</div>' +
          '<span class="handoff-status-pill ' + fCls + '">' + esc(c.kind) + '</span>' +
        '</button>'
      );
    }).join("");
    listEl.querySelectorAll("[data-hp-idx]").forEach((btn) => {
      btn.onclick = () => {
        const chosen = candidates[Number(btn.dataset.hpIdx)];
        if (chosen) inspectAndAttachHandoffSource(chosen);
      };
    });
  }

  function openUnifiedHandoffPicker({ preselectQuery = "" } = {}) {
    document.querySelector('.tab-btn[data-tab="queue"]')?.click();
    const dlg = document.getElementById("handoffPickerDialog");
    const stepSel = document.getElementById("handoffPickerStepSelect");
    const stepChoice = document.getElementById("handoffPickerStepChoice");
    const searchEl = document.getElementById("handoffPickerSearch");
    if (!dlg || !stepSel || !stepChoice) return;
    stepChoice.style.display = "none";
    stepSel.style.display = "block";
    if (searchEl) {
      searchEl.value = String(preselectQuery || "");
    }
    renderHandoffPickerList(preselectQuery);
    if (!dlg.open) dlg.showModal();
    setTimeout(() => searchEl?.focus(), 0);
  }
  window.__openUnifiedHandoffPicker = openUnifiedHandoffPicker;
  window.__runGeminiSelfHandoffFlow = () => openUnifiedHandoffPicker();

  document.getElementById("btnCloseHandoffPicker")?.addEventListener("click", () => {
    closeHandoffPickerDialog();
  });
  document.getElementById("handoffPickerSearch")?.addEventListener("input", (e) => {
    renderHandoffPickerList(e.currentTarget.value || "");
  });

  function applyComposerCmdItem(item) {
    if (!item || !queueInputEl) return;
    const val = queueInputEl.value || "";
    const before = val.slice(0, composerCmdState.startIdx);
    const after = val.slice(composerCmdState.endIdx);
    composerCmdDismissed = null;
    closeComposerCmdPopover();

    if (item.action === "new_chat") {
      queueInputEl.value = (before + after).trimStart();
      window.__gcSaveQueueDraft?.(queueInputEl.value);
      selectNewChatTarget({ toggle: false, focusInput: true });
      return;
    }
    if (item.action === "handoff_summarize") {
      queueInputEl.value = (before + after).trimStart();
      window.__gcSaveQueueDraft?.(queueInputEl.value);
      openUnifiedHandoffPicker();
      return;
    }
    if (item.action === "session_handoff") {
      const cleaned = (before + after.replace(/^\\s+/, "")).replace(/\\s{2,}/g, " ");
      queueInputEl.value = cleaned;
      window.__gcSaveQueueDraft?.(queueInputEl.value);
      const pos = Math.min(before.length, cleaned.length);
      queueInputEl.setSelectionRange(pos, pos);
      queueInputEl.focus();
      inspectAndAttachHandoffSource({
        session_key: item.session_key || "",
        conv_id: item.conv_id || "",
        gemini_conv_id: item.gemini_conv_id || "",
        title: item.title || "",
      }).catch((err) => {
        toast("加载历史会话上下文失败：" + (err?.message || err));
      });
      return;
    }
    if (item.action === "clear_input") {
      queueInputEl.value = "";
      window.__gcClearQueueDraft?.();
      clearQueueImages();
      queueInputEl.focus();
      return;
    }
    if (item.action === "prompt") {
      const p = item.prompt;
      const vars = typeof extractTemplateVars === "function" ? extractTemplateVars(p.content || "") : [];
      queueInputEl.value = before + after;
      if (vars.length && typeof openVarDialog === "function") {
        window.__gcSaveQueueDraft?.(queueInputEl.value);
        openVarDialog(p);
      } else {
        const inserted = String(p.content || "");
        queueInputEl.value = before + inserted + after;
        window.__gcSaveQueueDraft?.(queueInputEl.value);
        const pos = before.length + inserted.length;
        queueInputEl.setSelectionRange(pos, pos);
        queueInputEl.focus();
      }
      return;
    }
    if (item.action === "mention") {
      rememberMention(item.name);
      const inserted = "@" + item.name + " ";
      queueInputEl.value = before + inserted + after.replace(/^\\s+/, "");
      window.__gcSaveQueueDraft?.(queueInputEl.value);
      const pos = before.length + inserted.length;
      queueInputEl.setSelectionRange(pos, pos);
      queueInputEl.focus();
    }
  }

  function getComposerCmdIconHtml(item, trigger) {
    const kind = String(item?.kind || "").trim();
    const kindLow = kind.toLowerCase();
    const nameLow = String(item?.name || item?.label || "").toLowerCase();
    if (trigger === "@") {
      if (kindLow === "mcp" || kind === "本机 MCP") {
        return '<span class="composer-cmd-ico is-mcp" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/></svg></span>';
      }
      if (kindLow === "skill" || kindLow === "skills") {
        return '<span class="composer-cmd-ico is-skill" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v3h4"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/></svg></span>';
      }
      if (kind === "自定义" || kindLow === "custom") {
        return '<span class="composer-cmd-ico is-custom" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></span>';
      }
      if (kind === "常用" || kind === "最近使用") {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg></span>';
      }
      if (kind === "桌面版 Gemini") {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/></svg></span>';
      }
      if (nameLow.includes("gmail") || nameLow.includes("mail")) {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></svg></span>';
      }
      if (nameLow.includes("calendar") || nameLow.includes("日历")) {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></span>';
      }
      if (nameLow.includes("youtube")) {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg></span>';
      }
      if (nameLow.includes("map")) {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg></span>';
      }
      if (nameLow.includes("drive") || nameLow.includes("docs")) {
        return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></span>';
      }
      return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 3a15 15 0 0 1 4 9 15 15 0 0 1-4 9 15 15 0 0 1-4-9 15 15 0 0 1 4-9z"/></svg></span>';
    }
    return '<span class="composer-cmd-ico" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></span>';
  }

  function renderComposerCmdPopover() {
    if (!composerCmdPopEl) return;
    const { open, trigger, items, groups, activeIdx } = composerCmdState;
    if (!open || !items.length) {
      closeComposerCmdPopover();
      return;
    }
    const renderGroups = Array.isArray(groups) && groups.length
      ? groups
      : [{ id: "all", title: "", items: items.map((it, idx) => ({ ...it, flatIdx: idx })) }];
    const bodyHtml = renderGroups.map((grp) => {
      const titleHtml = grp.title
        ? '<div class="composer-cmd-group-label">' + esc(grp.title) + '</div>'
        : '';
      const rowsHtml = grp.items.map((it) => {
        const idx = it.flatIdx;
        const isActive = idx === activeIdx;
        const displayTitle = trigger === "@" && it.action === "mention" && it.kind !== "自定义"
          ? (it.name || it.label)
          : it.label;
        return (
          '<div class="composer-cmd-item' + (isActive ? " active" : "") + '" data-cmd-idx="' + idx + '" role="option" aria-selected="' + (isActive ? "true" : "false") + '">' +
            getComposerCmdIconHtml(it, trigger) +
            '<div class="composer-cmd-item-main">' +
              '<span class="composer-cmd-name">' + esc(displayTitle) + '</span>' +
              (it.desc ? '<span class="composer-cmd-desc">' + esc(it.desc) + '</span>' : '') +
            '</div>' +
            (trigger !== "@" && it.kind ? '<span class="composer-cmd-tag">' + esc(it.kind) + '</span>' : '') +
          '</div>'
        );
      }).join("");
      return '<div class="composer-cmd-group">' + titleHtml + rowsHtml + '</div>';
    }).join("");
    const footLeft = trigger === "@"
      ? "@ 输入内容即可搜索更多"
      : "/ 模板与快捷指令";
    composerCmdPopEl.innerHTML =
      '<div class="composer-cmd-list">' + bodyHtml + '</div>' +
      '<div class="composer-cmd-foot"><span>' + esc(footLeft) + '</span><span class="composer-cmd-foot-keys">↑↓ 选择 · ↵/Tab 填入 · Esc 关闭</span></div>';
    composerCmdPopEl.classList.add("open");
    composerCmdPopEl.querySelectorAll(".composer-cmd-item").forEach((el) => {
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const idx = Number(el.getAttribute("data-cmd-idx"));
        if (composerCmdState.items[idx]) applyComposerCmdItem(composerCmdState.items[idx]);
      });
    });
    const activeEl = composerCmdPopEl.querySelector(".composer-cmd-item.active");
    activeEl?.scrollIntoView?.({ block: "nearest" });
  }

  function updateComposerCmdAutocomplete(skipLiveFetch = false) {
    if (!queueInputEl || !composerCmdPopEl) return;
    const val = String(queueInputEl.value || "");
    const cursorStart = typeof queueInputEl.selectionStart === "number" ? queueInputEl.selectionStart : val.length;
    const cursorEnd = typeof queueInputEl.selectionEnd === "number" ? queueInputEl.selectionEnd : cursorStart;

    // Clear sticky Esc/outside dismissal once the dismissed trigger character is deleted
    if (composerCmdDismissed && val.charAt(composerCmdDismissed.startIdx) !== composerCmdDismissed.trigger) {
      composerCmdDismissed = null;
    }

    const knownMentions = getAllKnownMentions("");
    const preRes = __gcComposerState.resolveComposerCmdState({
      text: val,
      cursorStart,
      cursorEnd,
      knownMentions,
      dismissedAt: composerCmdDismissed,
    });

    if (!preRes.keepDismissed && preRes.open && composerCmdDismissed && preRes.startIdx !== composerCmdDismissed.startIdx) {
      composerCmdDismissed = null;
    }

    if (preRes.reason === "mention_completed" && preRes.completedMention) {
      rememberMention(preRes.completedMention);
      if (composerCmdState.open) closeComposerCmdPopover();
      return;
    }

    if (!preRes.open) {
      if (composerCmdState.open) closeComposerCmdPopover();
      return;
    }

    const { trigger, startIdx, endIdx, query } = preRes;
    const qLow = String(query || "").toLowerCase();
    const rawItems = [];

    if (trigger === "@") {
      // Trigger live mirror fetch from Gemini.app's real @ popover (debounced) so user sees exact Gemini options
      if (!skipLiveFetch && window.webkit?.messageHandlers?.fetchGeminiMentions) {
        const cachedEntry = liveGeminiMentionsCache.get(qLow);
        if (!cachedEntry || Date.now() - cachedEntry.ts >= 45000) {
          if (liveMentionFetchTimer) clearTimeout(liveMentionFetchTimer);
          liveMentionFetchTimer = setTimeout(() => {
            refreshLiveGeminiMentions(query, false).catch(() => {});
          }, query ? 180 : 40);
        }
      }
      const queryMentions = getAllKnownMentions(query);
      const res = __gcComposerState.resolveComposerCmdState({
        text: val,
        cursorStart,
        cursorEnd,
        knownMentions: queryMentions,
        dismissedAt: composerCmdDismissed,
      });
      if (res.reason === "mention_completed" && res.completedMention) {
        rememberMention(res.completedMention);
        if (composerCmdState.open) closeComposerCmdPopover();
        return;
      }
      if (!res.open) {
        if (composerCmdState.open) closeComposerCmdPopover();
        return;
      }
      for (const x of (res.matchedMentions || []).slice(0, 18)) {
        rawItems.push({ action: "mention", name: x.name, label: "@" + x.name, desc: x.desc, kind: x.kind });
      }
      if (res.allowCustom && res.customName) {
        rawItems.push({
          action: "mention",
          name: res.customName,
          label: "使用并记住 @" + res.customName,
          desc: "自定义 MCP / 扩展名称",
          kind: "自定义",
        });
      }
    } else if (trigger === "/") {
      const builtins = [
        { action: "handoff_summarize", label: "/handoff", desc: "续接历史会话（统一入口：选来源会话生成可编辑续接胶囊）", kind: "续接" },
        { action: "new_chat", label: "/new", desc: "新建独立 Gemini 会话", kind: "指令" },
        { action: "clear_input", label: "/clear", desc: "清空当前输入框与附件", kind: "指令" },
      ];
      for (const b of builtins) {
        if (!qLow || b.label.includes(qLow) || b.desc.toLowerCase().includes(qLow)) rawItems.push(b);
      }
      const prompts = (state.prompts || []).filter((p) => {
        if (!qLow) return true;
        const hay = ((p.title || "") + " " + (p.category || "") + " " + (p.tags || []).join(" ")).toLowerCase();
        return hay.includes(qLow);
      });
      for (const p of prompts.slice(0, 14)) {
        rawItems.push({
          action: "prompt",
          prompt: p,
          label: "/" + (p.title || "未命名模板"),
          desc: p.category || "",
          kind: "模板",
        });
      }
    }

    if (!rawItems.length) {
      closeComposerCmdPopover();
      return;
    }
    const grouped = __gcComposerState.groupComposerCmdItems(trigger, rawItems);
    const sameContext = composerCmdState.open && composerCmdState.trigger === trigger && composerCmdState.startIdx === startIdx;
    composerCmdState = {
      open: true,
      trigger,
      startIdx,
      endIdx,
      items: grouped.orderedItems,
      groups: grouped.groups,
      activeIdx: sameContext ? Math.min(composerCmdState.activeIdx || 0, grouped.orderedItems.length - 1) : 0,
    };
    renderComposerCmdPopover();
  }

  function buildComposerShortcutPlaceholder() {
    const customShortcuts = [...(state.prompts || [])]
      .sort((a, b) => {
        if (Boolean(b.is_pinned) !== Boolean(a.is_pinned)) return b.is_pinned ? 1 : -1;
        const uDiff = Number(b.usage_count || 0) - Number(a.usage_count || 0);
        if (uDiff !== 0) return uDiff;
        return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
      })
      .map((p) => String(p?.title || "").trim())
      .filter(Boolean);
    const previewNames = customShortcuts.slice(0, 4).map((t) => "/" + t);
    const moreCount = Math.max(0, customShortcuts.length - previewNames.length);
    const isEn = window.__gcI18n?.getLang?.() === "en";
    if (isEn) {
      const customPart = previewNames.length
        ? (" · Custom: " + previewNames.join(", ") + (moreCount > 0 ? (" +" + moreCount) : ""))
        : "";
      return "Message Gemini… / shortcuts (/handoff, /new, /clear" + customPart + "), @ mention, ⌘V paste image (↵ send, ⇧↵ newline)";
    }
    const customPart = previewNames.length
      ? (" · 自定义：" + previewNames.join("、") + (moreCount > 0 ? (" 等" + customShortcuts.length + "项") : ""))
      : "";
    return "输入消息，输入 / 唤起快捷指令（/handoff 续接、/new 新会话、/clear 清空" + customPart + "），@ 提及扩展/MCP，⌘V 粘贴图片…（↵ 发送，⇧↵ 换行）";
  }

  function refreshComposerShortcutPlaceholder() {
    if (!queueInputEl) return;
    queueInputEl.placeholder = buildComposerShortcutPlaceholder();
  }
  window.__gcRefreshComposerPlaceholder = refreshComposerShortcutPlaceholder;
  refreshComposerShortcutPlaceholder();

  let _composerInputRaf = 0;
  function scheduleComposerCmdCheck() {
    if (_composerInputRaf) cancelAnimationFrame(_composerInputRaf);
    _composerInputRaf = requestAnimationFrame(() => {
      _composerInputRaf = 0;
      updateComposerCmdAutocomplete();
    });
  }
  queueInputEl.addEventListener("input", (e) => {
    // Never block Chinese/Japanese IME composition keystrokes
    if (e && e.isComposing) return;
    const val = queueInputEl.value || "";
    if (!composerCmdState.open && !composerCmdDismissed && !val.includes("@") && !val.includes("&") && !val.includes("/")) return;
    scheduleComposerCmdCheck();
  });
  queueInputEl.addEventListener("compositionend", () => {
    const val = queueInputEl.value || "";
    if (composerCmdState.open || composerCmdDismissed || val.includes("@") || val.includes("&") || val.includes("/")) {
      updateComposerCmdAutocomplete();
    }
  });
  // Close popover promptly when caret moves out of the active @/&// token range
  queueInputEl.addEventListener("keyup", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Enter" || e.key === "Tab" || e.key === "Escape") return;
    if (composerCmdState.open) updateComposerCmdAutocomplete(true);
  });
  queueInputEl.addEventListener("mouseup", () => {
    if (composerCmdState.open) updateComposerCmdAutocomplete(true);
  });
  queueInputEl.addEventListener("click", () => {
    if (composerCmdState.open) updateComposerCmdAutocomplete(true);
  });
  document.addEventListener("mousedown", (e) => {
    if (!composerCmdState.open) return;
    const target = e.target;
    if (target instanceof Node && (composerCmdPopEl?.contains(target) || queueInputEl.contains(target))) return;
    closeComposerCmdPopover({ dismissCurrent: true });
  });
  queueInputEl.addEventListener("blur", () => {
    setTimeout(() => {
      if (document.activeElement !== queueInputEl && composerCmdState.open) {
        closeComposerCmdPopover({ dismissCurrent: true });
      }
    }, 140);
  });
  queueInputEl.addEventListener("keydown", (e) => {
    if (composerCmdState.open && composerCmdState.items.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopImmediatePropagation();
        composerCmdState.activeIdx = (composerCmdState.activeIdx + 1) % composerCmdState.items.length;
        renderComposerCmdPopover();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        composerCmdState.activeIdx = (composerCmdState.activeIdx - 1 + composerCmdState.items.length) % composerCmdState.items.length;
        renderComposerCmdPopover();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopImmediatePropagation();
        applyComposerCmdItem(composerCmdState.items[composerCmdState.activeIdx]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeComposerCmdPopover({ dismissCurrent: true });
        return;
      }
    }
    if (e.key === "Escape" && queueEditState.mode === "edit_queue") {
      e.preventDefault();
      cancelQueueItemEdit({ hasOpenPopup: false });
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
      if (document.getElementById("atFilePopover")?.classList.contains("open")) return;
      e.preventDefault();
      submitQueueInput();
    }
  });
  unifiedComposerBoxEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    unifiedComposerBoxEl.classList.add("drag-over");
  });
  unifiedComposerBoxEl.addEventListener("dragleave", () => {
    unifiedComposerBoxEl.classList.remove("drag-over");
  });
  unifiedComposerBoxEl.addEventListener("drop", (e) => {
    unifiedComposerBoxEl.classList.remove("drag-over");
    const files = e.dataTransfer?.files;
    if (!files || !files.length) return;
    e.preventDefault();
    for (const f of files) appendQueueAttachmentFile(f);
  });

  let currentGeminiSession = { key: "", title: "", running: false, hasActiveWindow: false, trusted: true };
  let openGeminiSessions = new Map(); // session_key -> { session_key, session_title, busy, is_focused }
  let selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
  const sessionDrainState = new Map(); // session_key -> { lastSentAt, seenBusyAfterSend, consecutiveIdle, nextCheckAt }
  let editingQueueItemId = null;
  let editingQueueDraft = null;
  let queueEditState = __gcComposerState.createQueueEditComposerState();
  let isSavingQueueEdit = false;

  function captureMainComposerSnapshot() {
    const inputEl = document.getElementById("queueInput");
    const skipMcpEl = document.getElementById("chkQueueSkipMcp");
    return {
      text: String(inputEl?.value || ""),
      images: pendingImageAttachments.map((im) => ({ ...im })),
      files: pendingFileAttachments.map((f) => ({ ...f })),
      target: { ...selectedQueueTarget },
      skipMcp: Boolean(skipMcpEl?.checked),
      channel: queueSendChannel === "web" ? "web" : "app",
      timingMode: queueSendTimingMode === "scheduled" ? "scheduled" : "now",
      scheduledAt: queueSendTimingMode === "scheduled"
        ? (typeof syncSchedulePickerHiddenValue === "function" ? syncSchedulePickerHiddenValue("queueSchedule") : "")
        : "",
    };
  }

  function applyComposerSnapshotToUi(snap, { focus = false } = {}) {
    if (!snap) return;
    const inputEl = document.getElementById("queueInput");
    const skipMcpEl = document.getElementById("chkQueueSkipMcp");
    if (inputEl) {
      inputEl.value = String(snap.text || "");
      if (queueEditState.mode === "compose") {
        window.__gcSaveQueueDraft?.(inputEl.value);
      }
    }
    pendingImageAttachments = Array.isArray(snap.images) ? snap.images.map((im) => ({ ...im })) : [];
    pendingFileAttachments = Array.isArray(snap.files) ? snap.files.map((f) => ({ ...f })) : [];
    renderQueueImagesBar();
    if (skipMcpEl) skipMcpEl.checked = Boolean(snap.skipMcp);
    if (snap.target && typeof snap.target === "object") {
      selectedQueueTarget = {
        mode: snap.target.mode || "auto",
        session_key: snap.target.session_key || "",
        session_title: snap.target.session_title || "",
        gemini_conv_id: snap.target.gemini_conv_id || "",
      };
    }
    const nextCh = snap.channel === "web" ? "web" : "app";
    if (queueSendChannel !== nextCh) {
      queueSendChannel = nextCh;
      try { applyQueueChannelUi(); } catch {}
    }
    const nextTiming = snap.timingMode === "scheduled" ? "scheduled" : "now";
    queueSendTimingMode = nextTiming;
    if (nextTiming === "scheduled" && snap.scheduledAt && typeof setSchedulePickerFromDate === "function") {
      setSchedulePickerFromDate("queueSchedule", new Date(snap.scheduledAt));
    } else if (nextTiming === "scheduled" && typeof resetSchedulePicker === "function") {
      resetSchedulePicker("queueSchedule");
    }
    if (typeof updateQueueScheduleBarUi === "function") {
      try { updateQueueScheduleBarUi(); } catch {}
    }
    renderQueueTargetSelect(true);
    updateSendButtonLabel();
    if (focus && inputEl) {
      inputEl.focus();
      try { inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length); } catch {}
    }
  }

  function syncQueueEditModeBarUi(task = null) {
    const bar = document.getElementById("queueEditModeBar");
    const textEl = document.getElementById("queueEditModeText");
    const box = document.getElementById("unifiedComposerBox");
    const isEd = queueEditState.mode === "edit_queue" && Boolean(queueEditState.editingTaskId);
    editingQueueItemId = isEd ? queueEditState.editingTaskId : null;
    if (box) box.classList.toggle("is-editing-queue", isEd);
    if (bar) bar.style.display = isEd ? "flex" : "none";
    if (isEd && textEl) {
      const targetItem = task || (state.queue || []).find((x) => x.id === queueEditState.editingTaskId);
      const preview = String(targetItem?.content || "").replace(/\\s+/g, " ").trim();
      const shortPreview = preview.length > 26 ? preview.slice(0, 26) + "…" : preview;
      textEl.textContent = shortPreview
        ? ("正在编辑待发送消息：「" + shortPreview + "」")
        : "正在编辑待发送消息";
    }
    updateSendButtonLabel();
  }

  function openQueueItemInMainComposer(id) {
    const targetItem = (state.queue || []).find((x) => x.id === id);
    if (!targetItem) return;
    const res = __gcComposerState.enterQueueEditState(queueEditState, {
      currentComposer: captureMainComposerSnapshot(),
      task: targetItem,
    });
    if (!res.ok) {
      toast("该消息已开始发送或已完成，无法编辑");
      return;
    }
    window.__gcStopVoiceInputIfActive?.();
    composerCmdDismissed = null;
    closeComposerCmdPopover();
    queueEditState = res.nextState;
    editingQueueDraft = null;
    applyComposerSnapshotToUi(res.editorState, { focus: true });
    syncQueueEditModeBarUi(targetItem);
    renderQueue(true);
    try {
      document.getElementById("unifiedComposerBox")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch {}
  }

  function cancelQueueItemEdit({ hasOpenPopup = false, silent = false } = {}) {
    const res = __gcComposerState.cancelQueueEditState(queueEditState, { hasOpenPopup });
    if (res.effects?.closePopups) {
      composerCmdDismissed = null;
      closeComposerCmdPopover();
    }
    if (!res.exited) return;
    window.__gcStopVoiceInputIfActive?.();
    queueEditState = res.nextState;
    editingQueueDraft = null;
    applyComposerSnapshotToUi(res.restoreComposer, { focus: true });
    syncQueueEditModeBarUi();
    renderQueue(true);
    if (!silent) toast("已取消编辑，原草稿已还原");
    if (res.effects?.scheduleDrain && autoDrainEnabled) autoDrainStep();
  }

  async function saveQueueItemEdit() {
    if (isSavingQueueEdit) return;
    const res = __gcComposerState.commitQueueEditState(queueEditState, captureMainComposerSnapshot());
    if (!res.ok) {
      if (res.reason === "EMPTY_CONTENT") toast("内容、图片和附件不能同时为空");
      return;
    }
    window.__gcStopVoiceInputIfActive?.();
    composerCmdDismissed = null;
    closeComposerCmdPopover();
    const { payload } = res;
    const origItem = (state.queue || []).find((x) => x.id === payload.taskId);
    const body = {
      content: payload.content,
      updated_by: "User",
      keep_image_indices: payload.keep_image_indices,
      images: payload.images,
      keep_attachment_indices: payload.keep_attachment_indices,
      attachments: payload.attachments,
      skip_mcp: Boolean(payload.skipMcp),
      target_channel: payload.channel === "web" ? "web" : "app",
    };
    if (payload.timingMode === "scheduled") {
      const rawDt = String(syncSchedulePickerHiddenValue("queueSchedule") || payload.scheduledAt || "").trim();
      const targetDate = new Date(rawDt);
      if (!rawDt || !Number.isFinite(targetDate.getTime())) {
        toast("请先输入或选择完整的日期和时间（YYYY-MM-DD HH:mm:ss）");
        return;
      }
      if (targetDate.getTime() <= Date.now() + 1000) {
        toast("定时发送时间需晚于当前时间");
        return;
      }
      const okEnabled = await enableScheduledSendWithWarningIfNeeded();
      if (!okEnabled) return;
      body.scheduled_at = targetDate.toISOString();
      body.schedule_status = "scheduled";
      body.status = "pending";
      body.is_paused = false;
      body.failure_reason = "";
    } else if (origItem?.scheduled_at) {
      body.scheduled_at = "";
      body.schedule_status = "";
      body.failure_reason = "";
    }
    let sessionChanged = false;
    if (payload.target) {
      let nextSessKey = origItem?.session_key || "sess_default";
      let nextSessTitle = origItem?.session_title || "默认会话";
      let nextConvId = origItem?.gemini_conv_id || "";
      if (payload.target.mode === "new") {
        nextSessKey = "sess_new_" + Date.now();
        nextSessTitle = "新会话";
        nextConvId = "";
      } else if (payload.target.mode === "session" || payload.target.mode === "web_session") {
        nextSessKey = payload.target.session_key || nextSessKey;
        nextSessTitle = payload.target.session_title || nextSessTitle;
        nextConvId = payload.target.gemini_conv_id || "";
      }
      sessionChanged = nextSessKey !== (origItem?.session_key || "sess_default");
      body.session_key = nextSessKey;
      body.session_title = nextSessTitle;
      body.gemini_conv_id = nextConvId;
      if (sessionChanged) body.append_to_tail = true;
    }
    isSavingQueueEdit = true;
    try {
      await api("/api/cooperation/queue/" + encodeURIComponent(payload.taskId), {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      queueEditState = res.nextState;
      editingQueueDraft = null;
      applyComposerSnapshotToUi(res.restoreComposer, { focus: true });
      syncQueueEditModeBarUi();
      toast(sessionChanged ? ("已保存并移至「" + body.session_title + "」队列") : "已更新待发送消息（顺序不变）");
      await loadState();
      if (autoDrainEnabled) autoDrainStep();
    } catch (err) {
      toast("保存失败：" + (err?.message || err));
    } finally {
      isSavingQueueEdit = false;
    }
  }

  document.getElementById("btnCancelQueueEditMode")?.addEventListener("click", () => {
    cancelQueueItemEdit({ hasOpenPopup: false });
  });
  let isSubmittingQueue = false;
  let inFlightNewChatPromise = null;
  let _staleInProgressNotified = false;
  let lastAutoTrackKey = "";

  function getOrCreateDrainState(sessionKey) {
    const k = sessionKey || "sess_default";
    let st = sessionDrainState.get(k);
    if (!st) {
      st = { lastSentAt: 0, lastSentContent: "", seenBusyAfterSend: false, consecutiveIdle: 0, nextCheckAt: 0, crossIdleSince: 0, mismatchCount: 0, targetBusyCount: 0, waitReason: "", deferredToastItemId: "" };
      sessionDrainState.set(k, st);
    }
    return st;
  }

  function findConversationMetaForSession(sessionKey, sessionTitle = "") {
    const convs = state.conversations || [];
    if (sessionKey) {
      const byKey = convs.find((c) => c.session_key && c.session_key === sessionKey);
      if (byKey) return byKey;
    }
    if (sessionTitle) {
      const low = String(sessionTitle).trim().toLowerCase();
      const byTitle = convs.find((c) => String(c.title || "").trim().toLowerCase() === low);
      if (byTitle) return byTitle;
    }
    return null;
  }

  function selectNewChatTarget({ toggle = false, focusInput = true, silent = false } = {}) {
    if (toggle && selectedQueueTarget.mode === "new") {
      selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
      renderQueueTargetSelect(true);
      window.__COOPERATION_HUD__?.onQueueTargetChanged?.();
      if (!silent) toast("已切回跟随当前会话");
      return;
    }
    selectedQueueTarget = { mode: "new", session_key: "", session_title: "新会话", gemini_conv_id: "" };
    renderQueueTargetSelect(true);
    window.__COOPERATION_HUD__?.onQueueTargetChanged?.();
    if (focusInput) document.getElementById("queueInput")?.focus();
    if (!silent) toast("已填入目标会话：新建独立会话");
  }

  function selectQueueTargetConversation(conv) {
    if (!conv) {
      selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
    } else {
      selectedQueueTarget = {
        mode: "session",
        session_key: conv.session_key || "",
        session_title: conv.title || conv.session_title || "",
        gemini_conv_id: conv.gemini_conv_id || "",
      };
    }
    renderQueueTargetSelect();
    window.__COOPERATION_HUD__?.onQueueTargetChanged?.();
  }

  let _lastQueueTargetHtml = "";
  let _lastQueueTargetVal = "";
  let _queueTargetInteracting = false;
  let _queueTargetRenderPending = false;
  let _queueTargetInteractTimer = null;
  const NON_REAL_SESSION_TITLES = new Set([
    "", "默认会话", "当前会话", "gemini", "google gemini",
    "新会话", "新对话", "新建对话", "发起新对话", "new chat",
    "hi! how can i help you today?", "how can i help you today?", "how can i help you?",
    "where should we start?", "你好！今天我能帮你什么？", "有什么可以帮你？",
    "quick look", "快速查看", "任务设置", "常规", "通用", "扩展程序", "已关联的应用", "关联的应用",
    "用量限额", "用量", "使用限额", "设置", "偏好设置", "快捷键", "账号", "帐户", "隐私", "关于", "外观", "通知", "权限", "调试",
    "general", "extensions", "usage", "usage limits", "settings", "preferences",
    "shortcuts", "account", "privacy", "about", "appearance", "notifications",
    "tasks", "connected apps", "connectors", "computer use",
  ]);
  function isNonRealSessionTitle(rawTitle) {
    const t = String(rawTitle || "").trim().toLowerCase();
    return !t || NON_REAL_SESSION_TITLES.has(t);
  }

  let _queueTargetOptions = [];
  let _queueTargetMenuOpen = false;
  let webSessionsCache = [];
  const WEB_GENERIC_TITLES = new Set(["", "gemini 网页版", "gemini 网页版（新会话）", "gemini web", "gemini web (new chat)", "新对话", "新建对话", "新会话", "google gemini", "gemini"]);
  let _webNewChatWait = null;

  function setWebNewChatComposerLock(locked, placeholderText = "") {
    const inp = document.getElementById("queueInput");
    const btn = document.getElementById("btnQueueAdd");
    if (!inp) return;
    if (locked) {
      if (!inp.dataset.prevPlaceholder) inp.dataset.prevPlaceholder = inp.placeholder || "";
      inp.disabled = true;
      inp.placeholder = placeholderText || "正在等待网页版生成并回显会话标题，回显后自动解锁输入…";
      if (btn) btn.disabled = true;
    } else {
      inp.disabled = false;
      if (inp.dataset.prevPlaceholder !== undefined) {
        inp.placeholder = inp.dataset.prevPlaceholder;
        delete inp.dataset.prevPlaceholder;
      }
      if (btn) btn.disabled = false;
    }
  }

  function tryResolveWebNewChatFromList(list) {
    if (!_webNewChatWait || !Array.isArray(list) || !list.length) return false;
    const { gotConvId, prevConvId } = _webNewChatWait;
    const hit = (gotConvId ? list.find((c) => c && c.id === gotConvId) : null)
      || list.find((c) => c && c.active && (!prevConvId || c.id !== prevConvId))
      || list.find((c) => c && c.active);
    const hitTitle = String(hit?.title || "").trim();
    if (hit && hit.id && hitTitle && !WEB_GENERIC_TITLES.has(hitTitle.toLowerCase())) {
      const done = _webNewChatWait.resolve;
      _webNewChatWait = null;
      done({ id: hit.id, title: hitTitle, url: hit.url || ("https://gemini.google.com/app/" + hit.id) });
      return true;
    }
    return false;
  }

  function unlockComposerIfTargetSwitched() {
    if (!_webNewChatWait) return;
    const switchedToSpecific =
      queueSendChannel !== "web" ||
      selectedQueueTarget.mode === "web_session" ||
      selectedQueueTarget.mode === "session";
    if (switchedToSpecific) {
      _webNewChatWait.userSwitchedAway = true;
      setWebNewChatComposerLock(false);
    }
  }

  async function waitForWebNewChatTitleAndUnlock({ gotConvId = "", prevConvId = "", fallbackUrl = "", fallbackTitle = "Gemini 网页版（新会话）" } = {}) {
    setWebNewChatComposerLock(true);
    let waitObj = null;
    let resolvedChat = null;
    try {
      resolvedChat = await new Promise((resolve) => {
        const deadline = Date.now() + 45000;
        let timer = null;
        const finish = (chat) => {
          if (timer) { clearInterval(timer); timer = null; }
          if (_webNewChatWait && _webNewChatWait.resolve === finish) _webNewChatWait = null;
          resolve(chat);
        };
        waitObj = { gotConvId, prevConvId, userSwitchedAway: false, resolve: finish };
        _webNewChatWait = waitObj;
        if (tryResolveWebNewChatFromList(webSessionsCache)) return;
        const pollOnce = async () => {
          if (!_webNewChatWait || _webNewChatWait.resolve !== finish) return;
          if (Date.now() >= deadline) { finish(null); return; }
          const sRes = await api("/api/cooperation/research/bridge/sessions").catch(() => null);
          const list = Array.isArray(sRes?.conversations) ? sRes.conversations : [];
          if (list.length) webSessionsCache = list;
          tryResolveWebNewChatFromList(list);
        };
        pollOnce();
        timer = setInterval(pollOnce, 900);
      });
      const stillOnNewChat = !waitObj?.userSwitchedAway && queueSendChannel === "web" && selectedQueueTarget.mode === "new";
      if (resolvedChat) {
        if (stillOnNewChat) {
          selectedQueueTarget = {
            mode: "web_session",
            session_key: "web:" + resolvedChat.id,
            session_title: resolvedChat.title,
            gemini_conv_id: resolvedChat.id,
            web_url: resolvedChat.url,
          };
          renderQueueTargetSelect(true);
          toast("✓ 新网页会话已回显标题：「" + resolvedChat.title + "」");
        }
        await loadQueueOnly();
      } else if (stillOnNewChat) {
        const finalWebKey = gotConvId ? ("web:" + gotConvId) : "";
        selectedQueueTarget = gotConvId
          ? { mode: "web_session", session_key: finalWebKey, session_title: fallbackTitle, gemini_conv_id: gotConvId, web_url: fallbackUrl || ("https://gemini.google.com/app/" + gotConvId) }
          : { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
        renderQueueTargetSelect(true);
        toast("等待网页版标题超时，已解锁输入（如刚更新扩展请在 chrome://extensions 点刷新）");
      }
    } finally {
      if (!waitObj?.userSwitchedAway) {
        setWebNewChatComposerLock(false);
        document.getElementById("queueInput")?.focus();
      }
    }
  }

  async function refreshWebSessions(reopenMenu = false) {
    try {
      const res = await api("/api/cooperation/research/bridge/sessions");
      if (res?.ok && Array.isArray(res.conversations)) {
        const prevSig = webSessionsCache.map((c) => c.id + ":" + c.title + ":" + (c.active ? 1 : 0)).join(";");
        const nextSig = res.conversations.map((c) => c.id + ":" + c.title + ":" + (c.active ? 1 : 0)).join(";");
        webSessionsCache = res.conversations;
        tryResolveWebNewChatFromList(webSessionsCache);
        // Backfill selectedQueueTarget title if it was bound to a new web chat before title arrived
        if (selectedQueueTarget.mode === "web_session" && selectedQueueTarget.gemini_conv_id) {
          const matched = webSessionsCache.find((c) => c && c.id === selectedQueueTarget.gemini_conv_id);
          const mTitle = String(matched?.title || "").trim();
          if (mTitle && !WEB_GENERIC_TITLES.has(mTitle.toLowerCase()) && selectedQueueTarget.session_title !== mTitle) {
            selectedQueueTarget.session_title = mTitle;
            renderQueueTargetSelect(true);
          }
        }
        if (prevSig !== nextSig) {
          renderQueueTargetSelect(reopenMenu);
          if (_queueTargetMenuOpen) {
            const sel = document.getElementById("queueTargetSelect");
            renderQueueTargetMenu(sel?.value || "");
          }
        }
      }
    } catch {}
  }

  function renderQueueTargetSelect(force = false) {
    const sel = document.getElementById("queueTargetSelect");
    if (!sel) return;
    // Never mutate <select> DOM while user is clicking/opening the native popup menu in WKWebView!
    if (!force && (_queueTargetInteracting || document.activeElement === sel)) {
      _queueTargetRenderPending = true;
      return;
    }
    _queueTargetRenderPending = false;

    const activeWeb = Array.isArray(webSessionsCache) ? (webSessionsCache.find((c) => c && c.active) || null) : null;
    const curWebTitle = activeWeb?.title && !isNonRealSessionTitle(activeWeb.title)
      ? activeWeb.title
      : "";
    const curTitle = currentGeminiSession.title && !isNonRealSessionTitle(currentGeminiSession.title)
      ? currentGeminiSession.title
      : "";
    const autoLabel = queueSendChannel === "web"
      ? (curWebTitle
          ? ("✦ 跟随当前：" + (curWebTitle.length > 18 ? curWebTitle.slice(0, 18) + "…" : curWebTitle))
          : "✦ 跟随当前网页会话")
      : (curTitle
          ? ("✦ 跟随当前：" + (curTitle.length > 18 ? curTitle.slice(0, 18) + "…" : curTitle))
          : (currentGeminiSession.hasActiveWindow ? "✦ 跟随当前 Gemini 会话" : "✦ 跟随当前（无窗口将自动新建）"));

    const openArr = [...openGeminiSessions.values()].filter(
      (s) => s.session_key && s.session_key !== "sess_default" && !isNonRealSessionTitle(s.session_title),
    );
    const openKeySet = new Set(openArr.map((s) => s.session_key));
    const syncedConvs = (state.conversations || []).filter(
      (c) => c.title && !openKeySet.has(c.session_key) && (c.gemini_conv_id || !isNonRealSessionTitle(c.title)),
    );

    const options = [{ val: "new", label: "✦ 新建独立会话", group: "" }, { val: "auto", label: autoLabel, group: "" }];
    if (queueSendChannel === "web" && webSessionsCache.length) {
      for (const wc of webSessionsCache.slice(0, 40)) {
        options.push({ val: "web:" + wc.id, label: (wc.active ? "● " : "") + wc.title, group: "Gemini 网页版会话" });
      }
    }
    for (const s of openArr) {
      options.push({ val: "sess:" + s.session_key, label: s.session_title + (s.busy ? " · 回复中" : " · 空闲"), group: "已打开的 Gemini 窗口" });
    }
    for (const c of syncedConvs.slice(0, 50)) {
      options.push({ val: "conv:" + c.id, label: c.title, group: "已同步会话" });
    }
    if (queueSendChannel !== "web" && webSessionsCache.length) {
      for (const wc of webSessionsCache.slice(0, 40)) {
        options.push({ val: "web:" + wc.id, label: (wc.active ? "● " : "") + wc.title, group: "Gemini 网页版会话" });
      }
    }
    _queueTargetOptions = options;
    const html = options.map((o) => o.val + "|" + o.label).join(";;");

    let nextVal = "auto";
    if (selectedQueueTarget.mode === "new") {
      nextVal = "new";
    } else if (selectedQueueTarget.mode === "web_session") {
      const wHit = webSessionsCache.find((wc) => ("web:" + wc.id) === selectedQueueTarget.session_key);
      if (wHit) {
        nextVal = "web:" + wHit.id;
      } else {
        nextVal = "auto";
        selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
      }
    } else if (selectedQueueTarget.mode === "session") {
      const openVal = "sess:" + selectedQueueTarget.session_key;
      const convMatch = (state.conversations || []).find((c) =>
        (selectedQueueTarget.session_key && c.session_key === selectedQueueTarget.session_key) ||
        (selectedQueueTarget.gemini_conv_id && c.gemini_conv_id === selectedQueueTarget.gemini_conv_id) ||
        (selectedQueueTarget.session_title && c.title === selectedQueueTarget.session_title)
      );
      if (openKeySet.has(selectedQueueTarget.session_key)) {
        nextVal = openVal;
      } else if (convMatch) {
        nextVal = "conv:" + convMatch.id;
      } else {
        nextVal = "auto";
        selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
      }
    }

    if (html !== _lastQueueTargetHtml) {
      _lastQueueTargetHtml = html;
      _lastQueueTargetVal = "";
    }
    const nextLabel = options.find((o) => o.val === nextVal)?.label || autoLabel;
    if (document.activeElement !== sel && sel.value !== nextLabel) sel.value = nextLabel;
    _lastQueueTargetVal = nextVal;
    if (!_queueTargetMenuOpen) renderQueueTargetMenu("");
    updateQueueNewChatButton();
    updateSendButtonLabel();
  }

  function updateQueueNewChatButton() {
    const newChatBtn = document.getElementById("btnQueueNewChat");
    if (!newChatBtn) return;
    const isNew = selectedQueueTarget.mode === "new";
    newChatBtn.classList.toggle("primary", isNew);
    newChatBtn.setAttribute("aria-pressed", String(isNew));
  }

  function updateSendButtonLabel() {
    const labelEl = document.getElementById("btnAddQueueLabel");
    if (!labelEl) return;
    if (queueEditState.mode === "edit_queue") {
      labelEl.textContent = "保存修改 · ↵";
      return;
    }
    if (queueSendTimingMode === "scheduled") {
      labelEl.textContent = "加入定时队列 · ↵";
      return;
    }
    if (queueSendChannel === "web") {
      labelEl.textContent = selectedQueueTarget.mode === "new" ? "新建网页会话并发送 · ↵" : "发到网页版 · ↵";
      return;
    }
    if (selectedQueueTarget.mode === "new") {
      labelEl.textContent = "新建会话并发送 · ↵";
      return;
    }
    const targetKey = selectedQueueTarget.mode === "session"
      ? selectedQueueTarget.session_key
      : currentGeminiSession.key;
    const openSess = targetKey ? openGeminiSessions.get(targetKey) : null;
    const hasPendingAhead = targetKey
      ? (state.queue || []).some((x) => (x.status === "pending" || x.status === "in_progress") && x.session_key === targetKey)
      : false;
    if (openSess?.busy || hasPendingAhead) {
      labelEl.textContent = "加入此会话队列 · ↵";
    } else {
      labelEl.textContent = "发送到 Gemini · ↵";
    }
  }


  function fuzzyMatchQueueTarget(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return _queueTargetOptions.slice();
    const scored = [];
    for (const o of _queueTargetOptions) {
      const label = o.label.toLowerCase();
      let score = -1;
      if (label === q) score = 0;
      else if (label.startsWith(q)) score = 1;
      else if (label.includes(q)) score = 2;
      else {
        let i = 0;
        for (const ch of label) { if (ch === q[i]) i += 1; if (i === q.length) break; }
        if (i === q.length) score = 3;
      }
      if (score >= 0) scored.push({ o, score });
    }
    return scored.sort((a, b) => a.score - b.score).map((x) => x.o);
  }

  function renderQueueTargetMenu(query) {
    const menu = document.getElementById("queueTargetMenu");
    if (!menu) return;
    const matches = fuzzyMatchQueueTarget(query);
    if (!matches.length) {
      menu.innerHTML = '<div class="queue-target-empty">没有匹配的会话</div>';
      return;
    }
    let lastGroup = null;
    menu.innerHTML = matches.map((o, idx) => {
      const groupHtml = o.group && o.group !== lastGroup ? '<div class="queue-target-group">' + esc(o.group) + '</div>' : "";
      lastGroup = o.group;
      return groupHtml + '<button type="button" role="option" class="queue-target-item' + (idx === 0 && query ? " is-first" : "") +
        '" data-val="' + esc(o.val) + '">' + esc(o.label) + '</button>';
    }).join("");
    menu.querySelectorAll(".queue-target-item").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => { e.preventDefault(); applyQueueTargetValue(btn.dataset.val); });
    });
  }

  function applyQueueTargetValue(val) {
    _lastQueueTargetVal = val;
    if (val === "auto") {
      selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
    } else if (val === "new") {
      selectedQueueTarget = { mode: "new", session_key: "", session_title: "新会话", gemini_conv_id: "" };
    } else if (val.startsWith("sess:")) {
      const sKey = val.slice(5);
      const openSess = openGeminiSessions.get(sKey);
      const meta = findConversationMetaForSession(sKey, openSess?.session_title || "");
      selectedQueueTarget = { mode: "session", session_key: sKey, session_title: openSess?.session_title || meta?.title || sKey, gemini_conv_id: meta?.gemini_conv_id || "" };
      if (queueSendChannel !== "app") {
        queueSendChannel = "app";
        try { localStorage.setItem(QUEUE_CHANNEL_KEY, "app"); } catch {}
        applyQueueChannelUi();
      }
    } else if (val.startsWith("web:")) {
      const wid = val.slice(4);
      const wc = webSessionsCache.find((x) => x.id === wid);
      if (wc) {
        selectedQueueTarget = { mode: "web_session", session_key: "web:" + wc.id, session_title: wc.title, gemini_conv_id: wc.id, web_url: wc.url };
        if (queueSendChannel !== "web") {
          queueSendChannel = "web";
          try { localStorage.setItem(QUEUE_CHANNEL_KEY, "web"); } catch {}
          applyQueueChannelUi();
        }
      }
    } else if (val.startsWith("conv:")) {
      const c = (state.conversations || []).find((x) => x.id === val.slice(5));
      if (c) selectedQueueTarget = { mode: "session", session_key: c.session_key || "", session_title: c.title || "", gemini_conv_id: c.gemini_conv_id || "" };
    }
    unlockComposerIfTargetSwitched();
    const sel = document.getElementById("queueTargetSelect");
    const menu = document.getElementById("queueTargetMenu");
    if (sel) sel.value = _queueTargetOptions.find((o) => o.val === val)?.label || sel.value;
    if (menu) menu.hidden = true;
    _queueTargetMenuOpen = false;
    updateQueueNewChatButton();
    updateSendButtonLabel();
    window.__COOPERATION_HUD__?.onQueueTargetChanged?.();
  }

  const queueTargetSelectEl = document.getElementById("queueTargetSelect");
  if (queueTargetSelectEl) {
    const markQueueTargetInteracting = () => {
      _queueTargetInteracting = true;
      if (_queueTargetInteractTimer) clearTimeout(_queueTargetInteractTimer);
      // Safety unlock in case macOS native NSPopUpButton dismisses without firing blur/change
      _queueTargetInteractTimer = setTimeout(() => {
        _queueTargetInteracting = false;
        if (_queueTargetRenderPending && document.activeElement !== queueTargetSelectEl) {
          renderQueueTargetSelect(true);
        }
      }, 6000);
    };
    const releaseQueueTargetInteracting = () => {
      _queueTargetInteracting = false;
      if (_queueTargetInteractTimer) {
        clearTimeout(_queueTargetInteractTimer);
        _queueTargetInteractTimer = null;
      }
      if (_queueTargetRenderPending) {
        setTimeout(() => {
          if (!_queueTargetInteracting) renderQueueTargetSelect(true);
        }, 60);
      }
    };
    const openMenu = (query) => {
      const menu = document.getElementById("queueTargetMenu");
      renderQueueTargetMenu(query);
      if (menu) menu.hidden = false;
      _queueTargetMenuOpen = true;
    };
    const closeMenuAndRevert = () => {
      const menu = document.getElementById("queueTargetMenu");
      if (menu) menu.hidden = true;
      _queueTargetMenuOpen = false;
      queueTargetSelectEl.value = _queueTargetOptions.find((o) => o.val === _lastQueueTargetVal)?.label || queueTargetSelectEl.value;
      releaseQueueTargetInteracting();
    };
    queueTargetSelectEl.addEventListener("focus", () => {
      markQueueTargetInteracting();
      queueTargetSelectEl.value = "";
      openMenu("");
      refreshWebSessions(true);
    });
    queueTargetSelectEl.addEventListener("input", () => { markQueueTargetInteracting(); openMenu(queueTargetSelectEl.value); });
    queueTargetSelectEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const first = fuzzyMatchQueueTarget(queueTargetSelectEl.value)[0];
        if (first) { applyQueueTargetValue(first.val); queueTargetSelectEl.blur(); }
      } else if (e.key === "Escape") {
        closeMenuAndRevert(); queueTargetSelectEl.blur();
      }
    });
    queueTargetSelectEl.addEventListener("blur", () => {
      const typed = queueTargetSelectEl.value.trim();
      const exact = _queueTargetOptions.find((o) => o.label === typed);
      if (exact && exact.val !== _lastQueueTargetVal) applyQueueTargetValue(exact.val);
      closeMenuAndRevert();
    });
  }

  function resolveQueueTargetSession(busyState = null) {
    if (selectedQueueTarget.mode === "session" && (selectedQueueTarget.session_key || selectedQueueTarget.session_title)) {
      return {
        session_key: selectedQueueTarget.session_key || "sess_default",
        session_title: selectedQueueTarget.session_title || "默认会话",
        gemini_conv_id: selectedQueueTarget.gemini_conv_id || "",
      };
    }
    const curKey = String(busyState?.sessionKey || currentGeminiSession.key || "").trim();
    const curTitle = String(busyState?.sessionTitle || currentGeminiSession.title || "").trim();
    const meta = findConversationMetaForSession(curKey, curTitle);
    return {
      session_key: curKey || "sess_default",
      session_title: curTitle || "默认会话",
      gemini_conv_id: meta?.gemini_conv_id || "",
    };
  }

  function callNativeOpenGeminiAccountSwitcher() {
    if (!window.webkit?.messageHandlers?.openGeminiAccountSwitcher) {
      return Promise.resolve({ ok: false, no_native_bridge: true, hint: "请在原生 ChouChouPaw 浮窗中点击，或在 Gemini.app 左下角头像菜单切换账号" });
    }
    return new Promise((resolve) => {
      const reqId = "asw_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const timer = setTimeout(() => {
        nativeAccountSwitchWaitersGlobal.delete(reqId);
        resolve({ ok: false, hint: "呼出 Gemini.app 账号菜单超时" });
      }, 4500);
      nativeAccountSwitchWaitersGlobal.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: false });
      });
      window.webkit.messageHandlers.openGeminiAccountSwitcher.postMessage({ reqId });
    });
  }

  function callNativeSyncGeminiAppQuota({ silentOnly = true } = {}) {
    if (!window.webkit?.messageHandlers?.syncGeminiAppQuota) {
      return Promise.resolve({ ok: false, no_native_bridge: true, hint: "请在原生 ChouChouPaw 浮窗中使用通道 B，或在 Chrome 加载扩展使用通道 A" });
    }
    return new Promise((resolve) => {
      const reqId = "gquota_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const timer = setTimeout(() => {
        nativeGeminiQuotaWaitersGlobal.delete(reqId);
        resolve({ ok: false, hint: "同步官方用量超时" });
      }, silentOnly ? 7500 : 12000);
      nativeGeminiQuotaWaitersGlobal.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: false });
      });
      window.webkit.messageHandlers.syncGeminiAppQuota.postMessage({ reqId, silentOnly: Boolean(silentOnly) });
    });
  }

  function callNativeDeleteConversation({ targetSessionKey = "", targetSessionTitle = "", targetConvId = "", onLateResult = null } = {}) {
    if (!window.webkit?.messageHandlers?.deleteGeminiConversation) {
      return Promise.resolve({ ok: false, deleted_remote: false, hint: "需要在原生协作浮窗中执行" });
    }
    return new Promise((resolve) => {
      const reqId = "del_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        if (typeof onLateResult === "function") {
          const lateExpire = setTimeout(() => { nativeDeleteConvWaitersGlobal.delete(reqId); }, 30000);
          nativeDeleteConvWaitersGlobal.set(reqId, (lateRes) => {
            clearTimeout(lateExpire);
            try { onLateResult(lateRes); } catch {}
          });
        } else {
          nativeDeleteConvWaitersGlobal.delete(reqId);
        }
        resolve({ ok: false, deleted_remote: false, timeout: true, hint: "远程删除超时，请检查 Gemini.app 是否有弹窗待确认" });
      }, 14000);
      nativeDeleteConvWaitersGlobal.set(reqId, (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res || { ok: false, deleted_remote: false });
      });
      window.webkit.messageHandlers.deleteGeminiConversation.postMessage({
        reqId,
        targetSessionKey,
        targetSessionTitle,
        targetConvId,
      });
    });
  }

  // Track local keyboard/IME/pointer activity inside Cooperation's own panel so
  // held-key repeats (e.g. "111111111") and Chinese IME composition — which macOS
  // CGEventSource.secondsSinceLastEventType(.keyDown) does not refresh — still
  // block foreground-stealing media dispatches until 2.5s of true inactivity.
  let lastLocalUserInputAt = 0;
  let localUserComposing = false;
  const markLocalUserInput = () => { lastLocalUserInputAt = Date.now(); };
  window.addEventListener("keydown", markLocalUserInput, true);
  window.addEventListener("keyup", markLocalUserInput, true);
  window.addEventListener("input", markLocalUserInput, true);
  window.addEventListener("pointerdown", markLocalUserInput, true);
  window.addEventListener("wheel", markLocalUserInput, { capture: true, passive: true });
  window.addEventListener("compositionstart", () => { localUserComposing = true; markLocalUserInput(); }, true);
  window.addEventListener("compositionupdate", () => { localUserComposing = true; markLocalUserInput(); }, true);
  window.addEventListener("compositionend", () => { localUserComposing = false; markLocalUserInput(); }, true);
  const getLocalUserIdleSeconds = () => (lastLocalUserInputAt ? (Date.now() - lastLocalUserInputAt) / 1000 : 999);

  function callNativeSwitchConversation({ targetSessionKey = "", targetSessionTitle = "", targetConvId = "", createNewChat = false, silentBackground = false, verifyAfterSwitch = false } = {}) {
    if (!window.webkit?.messageHandlers?.switchGeminiConversation) {
      return Promise.resolve({ switched: false, reason: "no_native_bridge" });
    }
    return new Promise((resolve) => {
      const reqId = "sw_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const timer = setTimeout(() => {
        nativeSwitchWaitersGlobal.delete(reqId);
        resolve({ switched: false, reason: "timeout" });
      }, 3500);
      nativeSwitchWaitersGlobal.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { switched: false });
      });
      window.webkit.messageHandlers.switchGeminiConversation.postMessage({
        reqId,
        targetSessionKey,
        targetSessionTitle,
        targetConvId,
        createNewChat: Boolean(createNewChat),
        silentBackground: Boolean(silentBackground),
        verifyAfterSwitch: Boolean(verifyAfterSwitch),
      });
    });
  }

  function callNativeBusyCheck({ includeSidebar = false, fullScroll = false } = {}) {
    const hasBusyBridge = Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.checkGeminiBusy);
    if (!hasBusyBridge) {
      return Promise.resolve({ ok: true, busy: false, trusted: true, running: false, has_active_window: false, session_key: "", session_title: "", sessions: [], sidebar_conversations: [], sidebar_titles: [], reason: "no_native_bridge" });
    }
    return new Promise((resolve) => {
      const reqId = "nb_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const timer = setTimeout(() => {
        nativeBusyWaitersGlobal.delete(reqId);
        resolve({ ok: true, busy: false, trusted: currentGeminiSession.trusted, running: currentGeminiSession.running, has_active_window: currentGeminiSession.hasActiveWindow, session_key: currentGeminiSession.key, session_title: currentGeminiSession.title, sessions: [], sidebar_conversations: [], sidebar_titles: [], reason: "timeout" });
      }, fullScroll ? 12000 : (includeSidebar ? 5000 : 1800));
      nativeBusyWaitersGlobal.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: true, busy: false, trusted: true, running: false, has_active_window: false, session_key: "", session_title: "", sessions: [], sidebar_conversations: [], sidebar_titles: [] });
      });
      window.webkit.messageHandlers.checkGeminiBusy.postMessage({ reqId, includeSidebar: Boolean(includeSidebar), fullScroll: Boolean(fullScroll) });
    });
  }

  async function getDispatchBusyState({ includeSidebar = false, fullScroll = false, forceSync = false } = {}) {
    const nativeRes = await callNativeBusyCheck({ includeSidebar, fullScroll });
    const trusted = nativeRes?.trusted !== false;
    const axBanner = document.getElementById("axWarningBanner");
    if (axBanner) {
      const showWarn = Boolean(window.webkit?.messageHandlers?.checkGeminiBusy && !trusted);
      axBanner.style.display = showWarn ? "flex" : "none";
      if (showWarn) window.__startAxPermissionWatch?.();
    }

    const sessionKey = String(nativeRes?.session_key || "").trim();
    const sessionTitle = String(nativeRes?.session_title || "").trim();
    const sidebarConversations = Array.isArray(nativeRes?.sidebar_conversations) ? nativeRes.sidebar_conversations : [];
    const sidebarTitles = Array.isArray(nativeRes?.sidebar_titles) ? nativeRes.sidebar_titles : [];
    const rawSessions = Array.isArray(nativeRes?.sessions) ? nativeRes.sessions : [];

    const syncSignature = sessionTitle + "|" + sidebarConversations.slice(0, 30).map((c) => c.conv_id || c.title).join(",");
    const hasMeaningfulTitle = Boolean(sessionTitle && !["默认会话", "当前会话", "Gemini", "Google Gemini", "新对话"].includes(sessionTitle));
    let trackResult = null;
    let trackError = "";
    const shouldCallAutoTrack = trusted && (forceSync || ((hasMeaningfulTitle || sidebarConversations.length > 0) && syncSignature !== lastAutoTrackKey));
    if (shouldCallAutoTrack) {
      if (hasMeaningfulTitle || sidebarConversations.length > 0) lastAutoTrackKey = syncSignature;
      const trackPromise = api("/api/cooperation/conversations/auto-track", {
        method: "POST",
        body: JSON.stringify({
          title: sessionTitle,
          session_key: sessionKey,
          sidebar_conversations: sidebarConversations,
          sidebar_titles: sidebarTitles,
          active_sessions: rawSessions.map((s) => ({
            session_key: s.session_key || "",
            session_title: s.session_title || "",
          })),
        }),
      }).then((r) => {
        trackResult = r;
        if (!forceSync && r && (r.created || r.created_count > 0 || r.updated_count > 0)) loadState();
        return r;
      }).catch((err) => {
        trackError = String(err?.message || err || "auto-track failed");
        return null;
      });
      if (forceSync) {
        await trackPromise;
      }
    }

    const nextOpen = new Map();
    for (const s of rawSessions) {
      const k = String(s?.session_key || "").trim();
      if (!k) continue;
      nextOpen.set(k, {
        session_key: k,
        session_title: String(s?.session_title || "").trim() || "默认会话",
        busy: Boolean(s?.busy),
        awaiting_approval: Boolean(s?.awaiting_approval),
        composer_has_text: Boolean(s?.composer_has_text),
        is_focused: Boolean(s?.is_focused),
      });
    }
    if (!nextOpen.size && sessionKey) {
      nextOpen.set(sessionKey, {
        session_key: sessionKey,
        session_title: sessionTitle || "默认会话",
        busy: Boolean(nativeRes?.busy),
        awaiting_approval: Boolean(nativeRes?.awaiting_approval),
        composer_has_text: Boolean(nativeRes?.composer_has_text),
        is_focused: true,
      });
    }
    const prevOpen = openGeminiSessions;
    openGeminiSessions = nextOpen;

    // Detect busy -> idle transition on any visible Gemini session so normal
    // non-Verify-Gate queue items & free-form coding turns auto-record progress
    // into HANDOFF.md (change-aware rolling 5-entry block; 0 tokens, no-op if no git changes).
    if (nativeRes?.reason !== "paste_in_flight" && nativeRes?.reason !== "timeout") {
      for (const [k, cur] of nextOpen.entries()) {
        const prev = prevOpen.get(k);
        if (prev?.busy && !cur.busy && !cur.awaiting_approval) {
          const hasPendingVerify = (state.queue || []).some(
            (x) => x.status === "sent" && x.verify_cmd && x.verify_status === "pending" && (x.session_key || "sess_default") === k,
          );
          if (!hasPendingVerify) {
            const st = sessionDrainState.get(k);
            api("/api/cooperation/handoff/auto-record", {
              method: "POST",
              body: JSON.stringify({
                session_key: k,
                session_title: cur.session_title || "",
                task: st?.lastSentContent || cur.session_title || "",
              }),
            }).catch(() => {});
          }
        }
      }
    }

    const prevKey = currentGeminiSession.key;
    const prevTitle = currentGeminiSession.title;
    currentGeminiSession = {
      key: sessionKey,
      title: sessionTitle,
      running: Boolean(nativeRes?.running),
      hasActiveWindow: Boolean(nativeRes?.has_active_window),
      trusted,
    };
    const changed = sessionKey !== prevKey || sessionTitle !== prevTitle;
    if (changed && prevKey) {
      lastFocusedSessionChangeAt = Date.now();
    }
    renderQueueTargetSelect();
    if (changed) {
      renderQueue();
      window.__COOPERATION_HUD__?.onSessionChanged?.(sessionKey);
    }

    const localRunning = (state.queue || []).some(
      (x) => x.status === "in_progress" && (!sessionKey || !x.session_key || x.session_key === sessionKey),
    );
    const geminiBusy = Boolean(nativeRes && nativeRes.busy);
    const geminiComposerHasText = Boolean(nativeRes && nativeRes.composer_has_text);
    if (nativeRes && nativeRes.reason !== "no_native_bridge" && nativeRes.reason !== "timeout") {
      const snapSig = JSON.stringify({
        b: geminiBusy,
        c: geminiComposerHasText,
        k: sessionKey || "",
        s: [...nextOpen.values()].map((v) => [
          v.session_key || "",
          Boolean(v.busy),
          Boolean(v.awaiting_approval),
          Boolean(v.composer_has_text),
        ]),
      });
      const nowSnapMs = Date.now();
      if (snapSig !== window.__gcLastBusySnapSig || nowSnapMs - (window.__gcLastBusySnapAt || 0) > 10000) {
        window.__gcLastBusySnapSig = snapSig;
        window.__gcLastBusySnapAt = nowSnapMs;
        api("/api/cooperation/session-busy-snapshot", {
          method: "POST",
          body: JSON.stringify({
            busy: geminiBusy,
            composer_has_text: geminiComposerHasText,
            active_session_key: sessionKey || "",
            awaiting_approval: Boolean(nativeRes?.awaiting_approval),
            sessions: [...nextOpen.values()].map((v) => ({
              session_key: v.session_key || "",
              busy: Boolean(v.busy),
              awaiting_approval: Boolean(v.awaiting_approval),
              composer_has_text: Boolean(v.composer_has_text),
            })),
          }),
        }).catch(() => {});
      }
    }
    return {
      busy: localRunning || geminiBusy,
      localRunning,
      geminiBusy,
      trusted,
      running: Boolean(nativeRes?.running),
      hasActiveWindow: Boolean(nativeRes?.has_active_window),
      geminiFrontmost: Boolean(nativeRes?.gemini_frontmost),
      cooperationKey: Boolean(nativeRes?.cooperation_key),
      userIdleSeconds: typeof nativeRes?.user_idle_seconds === "number" ? nativeRes.user_idle_seconds : 999,
      sessionKey,
      sessionTitle,
      sessions: [...nextOpen.values()],
      sidebarConversations,
      sidebarTitles,
      trackResult,
      trackError,
      nativeReason: nativeRes?.reason || "",
      matchedLabel: nativeRes?.matched_label || "",
      reason: !trusted ? "no_accessibility" : (geminiBusy ? "gemini_generating" : (localRunning ? "local_in_progress" : "idle")),
    };
  }

  async function refreshDispatchStatusIndicator() {
    await getDispatchBusyState();
    if ((state.queue || []).some((x) => x.status === "pending" || x.status === "in_progress" || (x.status === "sent" && x.verify_status === "pending")) && !autoDrainEnabled) {
      startAutoDrainLoop();
    }
  }

  function parseQueueItemDisplay(rawContent) {
    const text = String(rawContent || "");
    const badges = [];
    const fileMatches = [...text.matchAll(/(?:^|\\n)(?:参考文件(?:\\/目录)?：|### File: )\`([^\`]+)\`/g)];
    if (fileMatches.length) {
      badges.push(fileMatches.length === 1 ? fileMatches[0][1].split("/").pop() : fileMatches.length + " files");
    }
    if (/\`\`\`diff\\n/.test(text)) badges.push("diff");
    if (/# Terminal output|\`\`\`text\\n/.test(text)) badges.push("终端");
    if (/### RepoMap/.test(text)) badges.push("RepoMap");
    if (/### HANDOFF\\.md/.test(text)) badges.push("HANDOFF");
    if (/### PLAN\\.md/.test(text)) badges.push("PLAN");
    if (/### RESEARCH_NOTE\\.md/.test(text)) badges.push("调研笔记");
    if (/\\[项目上下文/.test(text)) badges.push("项目规则");
    const handoffMatch = text.match(/\\[续接历史会话：([^\\]]+)\\]/);
    if (handoffMatch) {
      const hTitle = String(handoffMatch[1] || "").trim();
      badges.push("续接：" + (hTitle.length > 14 ? hTitle.slice(0, 14) + "…" : hTitle));
    }

    let cleaned = text
      .replace(/^\\[续接历史会话：[^\\]]+\\][\\s\\S]*?(?:\\n\\n(?![-•])|$)/, "")
      .replace(/### File: \`[^\`]+\`[^\\n]*\\n(\`{3,})[^\\n]*\\n[\\s\\S]*?\\1\\n*/g, "")
      .replace(/参考文件(?:\\/目录)?：\`[^\`]+\`[^\\n]*\\n*/g, "")
      .replace(/\`\`\`diff\\n[\\s\\S]*?\`\`\`\\n*/g, "")
      .replace(/\`\`\`text\\n# Terminal output[\\s\\S]*?\`\`\`\\n*/g, "")
      .replace(/### (?:HANDOFF|PLAN|RESEARCH_NOTE)\\.md[^\\n]*\\n[\\s\\S]*?(?=\\n\\n[^\\n#\\-*]|$)/g, "")
      .trim();
    if (!cleaned) {
      cleaned = badges.length ? "（附带 " + badges.join(" · ") + "）" : text.trim();
    }
    const firstLine = cleaned.split("\\n").find((l) => l.trim()) || cleaned;
    return { badges, displayText: cleaned, firstLine: firstLine.slice(0, 120) };
  }

  // Queue sub-tabs (待发送 / 已完成) + per-session collapse:
  // - 待发送: default EXPANDED (track manually collapsed groups in collapsedPendingGroups)
  // - 已完成: default COLLAPSED (track manually expanded groups in expandedQueueGroups)
  const QUEUE_SUBTAB_KEY = "cooperation_queue_subtab_v1";
  const QUEUE_EXPANDED_KEY = "cooperation_queue_expanded_v1";
  const QUEUE_COLLAPSED_PENDING_KEY = "cooperation_queue_collapsed_pending_v1";
  let queueSubTab = (() => {
    try { return localStorage.getItem(QUEUE_SUBTAB_KEY) === "done" ? "done" : "pending"; } catch { return "pending"; }
  })();
  let expandedQueueGroups = (() => {
    try {
      const arr = JSON.parse(localStorage.getItem(QUEUE_EXPANDED_KEY) || "[]");
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
    } catch { return new Set(); }
  })();
  let collapsedPendingGroups = (() => {
    try {
      const arr = JSON.parse(localStorage.getItem(QUEUE_COLLAPSED_PENDING_KEY) || "[]");
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
    } catch { return new Set(); }
  })();
  function persistQueueViewState() {
    try {
      localStorage.setItem(QUEUE_SUBTAB_KEY, queueSubTab);
      localStorage.setItem(QUEUE_EXPANDED_KEY, JSON.stringify([...expandedQueueGroups].slice(-200)));
      localStorage.setItem(QUEUE_COLLAPSED_PENDING_KEY, JSON.stringify([...collapsedPendingGroups].slice(-200)));
    } catch {}
  }
  function isQueueDoneItem(x) {
    if (x.scheduled_at && x.schedule_status) {
      if (x.schedule_status === "sent" || x.schedule_status === "late_sent" || x.schedule_status === "cancelled") {
        return true;
      }
      // scheduled, due, sending, failed, expired stay in 待发送 so countdown / failure reason / retry / reschedule are visible
      return false;
    }
    if (x.status === "done" || x.status === "sent") return true;
    // Historical / retried / dismissed Verify Gate failures belong in 已完成,
    // never cluttering 待发送; only an actively-blocked gate stays in 待发送 until unblocked.
    if (x.status === "failed" && x.verify_status !== "blocked") return true;
    return false;
  }

  // ===== STAGE 2: ONE-SHOT SCHEDULED SEND HELPERS & DIALOGS =====
  const SCHEDULE_STATUS_META = {
    scheduled: { label: "待定时", cls: "is-scheduled" },
    due: { label: "待定时", cls: "is-scheduled" },
    sending: { label: "发送中", cls: "is-sending" },
    sent: { label: "已发送", cls: "is-sent" },
    late_sent: { label: "迟发", cls: "is-late" },
    expired: { label: "已作废", cls: "is-expired" },
    cancelled: { label: "已取消", cls: "is-cancelled" },
    failed: { label: "失败", cls: "is-failed" },
  };
  let queueSendTimingMode = "now"; // "now" | "scheduled"
  let latestScheduleSummary = { enabled: false, acknowledged: false, daily_limit: 10, today_count: 0 };

  function toLocalDatetimeInputValue(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (!Number.isFinite(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return (
      d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())
    );
  }

  const schedulePickerValues = {
    queueSchedule: { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0, viewYear: 0, viewMonth: 0, hasValue: false },
    reschedule: { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0, viewYear: 0, viewMonth: 0, hasValue: false },
  };

  function pad2Num(n) {
    return String(Number(n) || 0).padStart(2, "0");
  }

  function formatPickerDisplay(st) {
    if (!st || !st.hasValue) return "";
    return (
      String(st.year).padStart(4, "0") + "-" + pad2Num(st.month) + "-" + pad2Num(st.day) +
      " " + pad2Num(st.hour) + ":" + pad2Num(st.minute) + ":" + pad2Num(st.second)
    );
  }

  function formatPickerIsoLocal(st) {
    if (!st || !st.hasValue) return "";
    return (
      String(st.year).padStart(4, "0") + "-" + pad2Num(st.month) + "-" + pad2Num(st.day) +
      "T" + pad2Num(st.hour) + ":" + pad2Num(st.minute) + ":" + pad2Num(st.second)
    );
  }

  function parseFlexibleDateTimeText(raw, fallbackSt = null) {
    const s = String(raw || "").trim().replace(/[年./]/g, "-").replace(/月/g, "-").replace(/日/g, " ").replace(/T/i, " ").replace(/\\s+/g, " ");
    if (!s) return null;
    const now = new Date();
    let y = fallbackSt?.hasValue ? fallbackSt.year : now.getFullYear();
    let mo = fallbackSt?.hasValue ? fallbackSt.month : (now.getMonth() + 1);
    let d = fallbackSt?.hasValue ? fallbackSt.day : now.getDate();
    let hh = fallbackSt?.hasValue ? fallbackSt.hour : now.getHours();
    let mm = fallbackSt?.hasValue ? fallbackSt.minute : now.getMinutes();
    let ss = 0;

    let m = s.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:\\s+(\\d{1,2}):(\\d{1,2})(?::(\\d{1,2}))?)?$/);
    if (m) {
      y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]);
      if (m[4] !== undefined) {
        hh = Number(m[4]); mm = Number(m[5]); ss = m[6] !== undefined ? Number(m[6]) : 0;
      }
    } else if ((m = s.match(/^(\\d{1,2})-(\\d{1,2})(?:\\s+(\\d{1,2}):(\\d{1,2})(?::(\\d{1,2}))?)?$/))) {
      mo = Number(m[1]); d = Number(m[2]);
      if (m[3] !== undefined) {
        hh = Number(m[3]); mm = Number(m[4]); ss = m[5] !== undefined ? Number(m[5]) : 0;
      }
    } else if ((m = s.match(/^(\\d{1,2}):(\\d{1,2})(?::(\\d{1,2}))?$/))) {
      hh = Number(m[1]); mm = Number(m[2]); ss = m[3] !== undefined ? Number(m[3]) : 0;
    } else {
      return null;
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
    const dt = new Date(y, mo - 1, d, hh, mm, ss);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return { year: y, month: mo, day: d, hour: hh, minute: mm, second: ss };
  }

  function closeAllScheduleTimeMenus(exceptPop = null) {
    document.querySelectorAll(".gc-dt-popover").forEach((pop) => {
      if (pop === exceptPop) return;
      pop.hidden = true;
      const wrap = pop.closest(".gc-dt-picker");
      wrap?.classList.remove("is-open");
      const btn = wrap?.querySelector(".gc-dt-trigger");
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
  }

  function applySchedulePickerToInputs(prefix, { syncText = true } = {}) {
    const st = schedulePickerValues[prefix];
    const hiddenId = prefix === "reschedule" ? "rescheduleDatetimeInput" : "queueScheduleInput";
    const hiddenEl = document.getElementById(hiddenId);
    const textEl = document.getElementById(prefix + "Text");
    if (!st) return "";
    const isoLocal = formatPickerIsoLocal(st);
    if (hiddenEl) hiddenEl.value = isoLocal;
    if (syncText && textEl) textEl.value = formatPickerDisplay(st);
    return isoLocal;
  }

  function syncSchedulePickerHiddenValue(prefix) {
    const st = schedulePickerValues[prefix];
    if (!st) return "";
    const textEl = document.getElementById(prefix + "Text");
    if (textEl) {
      const raw = String(textEl.value || "").trim();
      if (!raw) {
        st.hasValue = false;
        return applySchedulePickerToInputs(prefix, { syncText: false });
      }
      const parsed = parseFlexibleDateTimeText(raw, st);
      if (parsed) {
        st.year = parsed.year;
        st.month = parsed.month;
        st.day = parsed.day;
        st.hour = parsed.hour;
        st.minute = parsed.minute;
        st.second = parsed.second;
        st.viewYear = parsed.year;
        st.viewMonth = parsed.month;
        st.hasValue = true;
        return applySchedulePickerToInputs(prefix, { syncText: false });
      }
      const hiddenId = prefix === "reschedule" ? "rescheduleDatetimeInput" : "queueScheduleInput";
      const hiddenEl = document.getElementById(hiddenId);
      if (hiddenEl) hiddenEl.value = "";
      return "";
    }
    return applySchedulePickerToInputs(prefix, { syncText: false });
  }

  function setSchedulePickerFromDate(prefix, dateObj) {
    const st = schedulePickerValues[prefix];
    if (!st) return;
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (!Number.isFinite(d.getTime())) {
      resetSchedulePicker(prefix);
      return;
    }
    st.year = d.getFullYear();
    st.month = d.getMonth() + 1;
    st.day = d.getDate();
    st.hour = d.getHours();
    st.minute = d.getMinutes();
    st.second = d.getSeconds();
    st.viewYear = st.year;
    st.viewMonth = st.month;
    st.hasValue = true;
    applySchedulePickerToInputs(prefix, { syncText: true });
    renderScheduleDateTimePopover(prefix, { scrollSelected: false });
  }

  function resetSchedulePicker(prefix, defaultDate = null) {
    const d = defaultDate instanceof Date && Number.isFinite(defaultDate.getTime())
      ? defaultDate
      : (() => {
          const next = new Date(Date.now() + 5 * 60 * 1000);
          next.setSeconds(0, 0);
          return next;
        })();
    setSchedulePickerFromDate(prefix, d);
    closeAllScheduleTimeMenus();
  }

  function renderScheduleDateTimePopover(prefix, { scrollSelected = false } = {}) {
    const pop = document.getElementById(prefix + "Popover");
    const st = schedulePickerValues[prefix];
    if (!pop || !st) return;
    const now = new Date();
    const vy = st.viewYear || st.year || now.getFullYear();
    const vm = st.viewMonth || st.month || (now.getMonth() + 1);
    st.viewYear = vy;
    st.viewMonth = vm;

    const firstDay = new Date(vy, vm - 1, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(vy, vm, 0).getDate();
    const prevMonthDays = new Date(vy, vm - 1, 0).getDate();
    const todayY = now.getFullYear();
    const todayM = now.getMonth() + 1;
    const todayD = now.getDate();

    let dayCells = "";
    for (let i = 0; i < 42; i += 1) {
      let cy = vy;
      let cm = vm;
      let cd = i - startWeekday + 1;
      let other = false;
      if (cd <= 0) {
        other = true;
        cm = vm - 1;
        if (cm < 1) { cm = 12; cy -= 1; }
        cd = prevMonthDays + cd;
      } else if (cd > daysInMonth) {
        other = true;
        cm = vm + 1;
        if (cm > 12) { cm = 1; cy += 1; }
        cd = cd - daysInMonth;
      }
      const isToday = cy === todayY && cm === todayM && cd === todayD;
      const isSel = st.hasValue && cy === st.year && cm === st.month && cd === st.day;
      const cls = "gc-dt-day" + (other ? " is-other-month" : "") + (isToday ? " is-today" : "") + (isSel ? " is-selected" : "");
      dayCells += '<button type="button" class="' + cls + '" data-dt-day="' + cy + '-' + cm + '-' + cd + '">' + cd + '</button>';
    }

    const buildTimeCol = (unit, max, curVal) => {
      let opts = "";
      for (let i = 0; i <= max; i += 1) {
        const sel = st.hasValue && curVal === i ? " is-selected" : "";
        opts += '<button type="button" class="gc-dt-time-opt' + sel + '" data-dt-unit="' + unit + '" data-dt-val="' + i + '">' + pad2Num(i) + '</button>';
      }
      return '<div class="gc-dt-time-col" data-dt-col="' + unit + '">' + opts + '</div>';
    };

    pop.innerHTML =
      '<div class="gc-dt-cal">' +
        '<div class="gc-dt-cal-head">' +
          '<span class="gc-dt-cal-title">' + vy + '年' + pad2Num(vm) + '月</span>' +
          '<div class="gc-dt-cal-nav">' +
            '<button type="button" class="gc-dt-nav-btn" data-dt-nav="prev" aria-label="上个月">‹</button>' +
            '<button type="button" class="gc-dt-nav-btn" data-dt-nav="today">今天</button>' +
            '<button type="button" class="gc-dt-nav-btn" data-dt-nav="next" aria-label="下个月">›</button>' +
          '</div>' +
        '</div>' +
        '<div class="gc-dt-cal-weekdays"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>' +
        '<div class="gc-dt-cal-grid">' + dayCells + '</div>' +
      '</div>' +
      '<div class="gc-dt-time-pane">' +
        '<div class="gc-dt-time-head"><span>时</span><span>分</span><span>秒</span></div>' +
        '<div class="gc-dt-time-cols">' +
          buildTimeCol("hour", 23, st.hour) +
          buildTimeCol("minute", 59, st.minute) +
          buildTimeCol("second", 59, st.second) +
        '</div>' +
      '</div>';

    if (scrollSelected) {
      pop.querySelectorAll(".gc-dt-time-col").forEach((col) => {
        const sel = col.querySelector(".gc-dt-time-opt.is-selected");
        if (sel) sel.scrollIntoView({ block: "center" });
      });
    }
  }

  function openScheduleDateTimePopover(prefix) {
    const pop = document.getElementById(prefix + "Popover");
    const btn = document.getElementById(prefix + "ToggleBtn");
    const wrap = pop?.closest(".gc-dt-picker");
    if (!pop || !wrap) return;
    syncSchedulePickerHiddenValue(prefix);
    closeAllScheduleTimeMenus(pop);
    pop.classList.remove("align-right");
    renderScheduleDateTimePopover(prefix, { scrollSelected: false });
    pop.hidden = false;
    wrap.classList.add("is-open");
    if (btn) btn.setAttribute("aria-expanded", "true");
    const rect = pop.getBoundingClientRect();
    if (rect.right > window.innerWidth - 10) {
      pop.classList.add("align-right");
    }
    pop.querySelectorAll(".gc-dt-time-col").forEach((col) => {
      const sel = col.querySelector(".gc-dt-time-opt.is-selected");
      if (sel) sel.scrollIntoView({ block: "center" });
    });
  }

  function initScheduleTimePicker(prefix) {
    const textEl = document.getElementById(prefix + "Text");
    const btnEl = document.getElementById(prefix + "ToggleBtn");
    const popEl = document.getElementById(prefix + "Popover");
    if (!textEl || !btnEl || !popEl || textEl.dataset.gcBound) return;
    textEl.dataset.gcBound = "1";

    textEl.addEventListener("input", () => {
      const st = schedulePickerValues[prefix];
      const parsed = parseFlexibleDateTimeText(textEl.value, st);
      if (parsed) {
        st.year = parsed.year; st.month = parsed.month; st.day = parsed.day;
        st.hour = parsed.hour; st.minute = parsed.minute; st.second = parsed.second;
        st.viewYear = parsed.year; st.viewMonth = parsed.month; st.hasValue = true;
        applySchedulePickerToInputs(prefix, { syncText: false });
        if (!popEl.hidden) renderScheduleDateTimePopover(prefix, { scrollSelected: false });
      }
    });

    const commitTextEl = () => {
      const st = schedulePickerValues[prefix];
      const raw = String(textEl.value || "").trim();
      if (!raw) {
        st.hasValue = false;
        applySchedulePickerToInputs(prefix, { syncText: true });
        return;
      }
      const parsed = parseFlexibleDateTimeText(raw, st);
      if (parsed) {
        st.year = parsed.year; st.month = parsed.month; st.day = parsed.day;
        st.hour = parsed.hour; st.minute = parsed.minute; st.second = parsed.second;
        st.viewYear = parsed.year; st.viewMonth = parsed.month; st.hasValue = true;
        applySchedulePickerToInputs(prefix, { syncText: true });
        if (!popEl.hidden) renderScheduleDateTimePopover(prefix, { scrollSelected: true });
      } else if (st.hasValue) {
        textEl.value = formatPickerDisplay(st);
      }
    };

    textEl.addEventListener("blur", commitTextEl);
    textEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        commitTextEl();
        closeAllScheduleTimeMenus();
      } else if (e.key === "ArrowDown" && popEl.hidden) {
        e.preventDefault();
        openScheduleDateTimePopover(prefix);
      }
    });

    btnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (popEl.hidden) {
        openScheduleDateTimePopover(prefix);
      } else {
        closeAllScheduleTimeMenus();
      }
    });

    popEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const st = schedulePickerValues[prefix];
      const navBtn = e.target.closest?.("[data-dt-nav]");
      if (navBtn) {
        const nav = navBtn.dataset.dtNav;
        if (nav === "prev") {
          st.viewMonth -= 1;
          if (st.viewMonth < 1) { st.viewMonth = 12; st.viewYear -= 1; }
          renderScheduleDateTimePopover(prefix, { scrollSelected: false });
        } else if (nav === "next") {
          st.viewMonth += 1;
          if (st.viewMonth > 12) { st.viewMonth = 1; st.viewYear += 1; }
          renderScheduleDateTimePopover(prefix, { scrollSelected: false });
        } else if (nav === "today") {
          const now = new Date();
          st.year = now.getFullYear();
          st.month = now.getMonth() + 1;
          st.day = now.getDate();
          st.viewYear = st.year;
          st.viewMonth = st.month;
          st.hasValue = true;
          applySchedulePickerToInputs(prefix, { syncText: true });
          renderScheduleDateTimePopover(prefix, { scrollSelected: false });
        }
        return;
      }
      const dayBtn = e.target.closest?.("[data-dt-day]");
      if (dayBtn) {
        const parts = String(dayBtn.dataset.dtDay || "").split("-").map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
          st.year = parts[0];
          st.month = parts[1];
          st.day = parts[2];
          st.viewYear = parts[0];
          st.viewMonth = parts[1];
          st.hasValue = true;
          applySchedulePickerToInputs(prefix, { syncText: true });
          renderScheduleDateTimePopover(prefix, { scrollSelected: false });
        }
        return;
      }
      const timeBtn = e.target.closest?.("[data-dt-unit]");
      if (timeBtn) {
        const unit = timeBtn.dataset.dtUnit;
        const val = Number(timeBtn.dataset.dtVal);
        if (Number.isFinite(val) && (unit === "hour" || unit === "minute" || unit === "second")) {
          if (!st.hasValue) {
            const now = new Date();
            st.year = now.getFullYear();
            st.month = now.getMonth() + 1;
            st.day = now.getDate();
            st.viewYear = st.year;
            st.viewMonth = st.month;
            st.hasValue = true;
          }
          st[unit] = val;
          applySchedulePickerToInputs(prefix, { syncText: true });
          const col = timeBtn.closest(".gc-dt-time-col");
          col?.querySelectorAll(".gc-dt-time-opt").forEach((el) => {
            el.classList.toggle("is-selected", el === timeBtn);
          });
        }
      }
    });
  }

  initScheduleTimePicker("queueSchedule");
  initScheduleTimePicker("reschedule");
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".gc-dt-picker")) {
      closeAllScheduleTimeMenus();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllScheduleTimeMenus();
  });

  function formatScheduledLocalDisplay(isoStr) {
    const ms = Date.parse(String(isoStr || ""));
    if (!Number.isFinite(ms)) return "";
    const d = new Date(ms);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const hms = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return "今天 " + hms;
    const tom = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    if (d.getFullYear() === tom.getFullYear() && d.getMonth() === tom.getMonth() && d.getDate() === tom.getDate()) {
      return "明天 " + hms;
    }
    return pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + hms;
  }

  function formatCountdownDisplay(isoStr, nowMs = Date.now()) {
    const ms = Date.parse(String(isoStr || ""));
    if (!Number.isFinite(ms)) return "";
    const diff = ms - nowMs;
    if (diff <= 0) {
      const lateMin = Math.floor((-diff) / 60000);
      if (lateMin < 1) return "即将发送";
      if (lateMin < 60) return "已到点 " + lateMin + " 分钟";
      return "已到点 " + (lateMin / 60).toFixed(1) + " 小时";
    }
    const totalSec = Math.ceil(diff / 1000);
    if (totalSec < 60) return totalSec + " 秒后";
    const totalMin = Math.ceil(diff / 60000);
    if (totalMin < 60) return totalMin + " 分钟后";
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h < 24) return m > 0 ? (h + " 小时 " + m + " 分后") : (h + " 小时后");
    const days = Math.floor(h / 24);
    const remH = h % 24;
    return remH > 0 ? (days + " 天 " + remH + " 小时后") : (days + " 天后");
  }

  function openScheduleWarningDialog() {
    return new Promise((resolve) => {
      const dlg = document.getElementById("scheduleWarningDialog");
      const btnOk = document.getElementById("btnScheduleWarnConfirm");
      const btnCancel = document.getElementById("btnScheduleWarnCancel");
      if (!dlg || !btnOk || !btnCancel) {
        resolve(false);
        return;
      }
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        if (dlg.open) dlg.close();
        btnOk.onclick = null;
        btnCancel.onclick = null;
        dlg.oncancel = null;
        resolve(Boolean(val));
      };
      btnOk.onclick = () => done(true);
      btnCancel.onclick = () => done(false);
      dlg.oncancel = (e) => {
        e.preventDefault();
        done(false);
      };
      if (!dlg.open) dlg.showModal();
    });
  }
  window.__openScheduleWarningDialog = openScheduleWarningDialog;

  async function refreshScheduleStatusSummary() {
    try {
      const res = await api("/api/cooperation/queue/schedule/status");
      if (res?.ok) {
        latestScheduleSummary = res;
        updateQueueScheduleBarUi();
      }
    } catch {}
  }
  window.__refreshScheduleStatusSummary = refreshScheduleStatusSummary;

  function updateQueueScheduleBarUi() {
    const limitHint = document.getElementById("queueScheduleLimitHint");
    const btnNow = document.getElementById("btnScheduleModeNow");
    const btnLater = document.getElementById("btnScheduleModeLater");
    const pickerWrap = document.getElementById("queueSchedulePickerWrap");
    const isSched = queueSendTimingMode === "scheduled";
    if (btnNow) {
      btnNow.classList.toggle("active", !isSched);
      btnNow.setAttribute("aria-checked", !isSched ? "true" : "false");
    }
    if (btnLater) {
      btnLater.classList.toggle("active", isSched);
      btnLater.setAttribute("aria-checked", isSched ? "true" : "false");
    }
    if (pickerWrap) {
      pickerWrap.style.display = isSched ? "inline-flex" : "none";
      if (!isSched) {
        closeAllScheduleTimeMenus();
      }
    }
    if (limitHint) {
      if (isSched) {
        const cnt = Number(latestScheduleSummary?.today_count || 0);
        limitHint.textContent = "今日定时 " + cnt;
        limitHint.style.display = "inline";
        limitHint.classList.remove("is-warn");
      } else {
        limitHint.style.display = "none";
      }
    }
    if (typeof applyQueueChannelUi === "function") applyQueueChannelUi();
    if (typeof updateSendButtonLabel === "function") updateSendButtonLabel();
  }

  async function enableScheduledSendWithWarningIfNeeded() {
    const settings = state?.settings || {};
    if (settings.scheduled_send_enabled) return true;
    const acked = Boolean(settings.schedule_ack_at || latestScheduleSummary?.acknowledged);
    if (!acked) {
      const confirmed = await openScheduleWarningDialog();
      if (!confirmed) return false;
    }
    try {
      const res = await api("/api/cooperation/settings", {
        method: "POST",
        body: JSON.stringify({ scheduled_send_enabled: true, schedule_ack_confirm: true }),
      });
      if (res?.settings) {
        state.settings = res.settings;
        if (typeof applyQueueAutomationSettingsUi === "function") {
          applyQueueAutomationSettingsUi(res.settings);
        }
      }
      if (res?.schedule) latestScheduleSummary = res.schedule;
      toast("✓ 已开启队列单次定时发送");
      return true;
    } catch (err) {
      toast("开启定时发送失败：" + (err?.message || err));
      return false;
    }
  }
  window.__enableScheduledSendWithWarningIfNeeded = enableScheduledSendWithWarningIfNeeded;

  function openRescheduleDialog(item) {
    const dlg = document.getElementById("scheduleRescheduleDialog");
    const idEl = document.getElementById("rescheduleItemId");
    const titleEl = document.getElementById("scheduleRescheduleTitle");
    if (!dlg || !idEl || !item) return;
    idEl.value = item.id;
    const isAlreadyScheduled = Boolean(item.scheduled_at && item.schedule_status);
    if (titleEl) {
      titleEl.textContent = isAlreadyScheduled ? "修改定时发送时间" : "转为定时发送";
    }
    const existingMs = Date.parse(String(item.scheduled_at || ""));
    if (Number.isFinite(existingMs) && existingMs > Date.now() + 5000) {
      setSchedulePickerFromDate("reschedule", new Date(existingMs));
    } else {
      resetSchedulePicker("reschedule");
    }
    if (!dlg.open) dlg.showModal();
  }

  document.getElementById("btnScheduleModeNow")?.addEventListener("click", () => {
    queueSendTimingMode = "now";
    updateQueueScheduleBarUi();
  });
  document.getElementById("btnScheduleModeLater")?.addEventListener("click", async () => {
    const ok = await enableScheduledSendWithWarningIfNeeded();
    if (!ok) {
      queueSendTimingMode = "now";
      updateQueueScheduleBarUi();
      return;
    }
    queueSendTimingMode = "scheduled";
    resetSchedulePicker("queueSchedule");
    await refreshScheduleStatusSummary();
    updateQueueScheduleBarUi();
  });
  document.getElementById("btnRescheduleCancel")?.addEventListener("click", () => {
    closeAllScheduleTimeMenus();
    const dlg = document.getElementById("scheduleRescheduleDialog");
    if (dlg?.open) dlg.close();
  });
  document.getElementById("btnRescheduleSave")?.addEventListener("click", async () => {
    const dlg = document.getElementById("scheduleRescheduleDialog");
    const qId = document.getElementById("rescheduleItemId")?.value || "";
    const rawVal = syncSchedulePickerHiddenValue("reschedule") || document.getElementById("rescheduleDatetimeInput")?.value || "";
    const d = new Date(rawVal);
    if (!qId || !rawVal || !Number.isFinite(d.getTime())) {
      toast("请选择完整的日期和时间（时:分:秒）");
      return;
    }
    if (d.getTime() <= Date.now() + 1000) {
      toast("定时发送时间需晚于当前时间");
      return;
    }
    const okEnabled = await enableScheduledSendWithWarningIfNeeded();
    if (!okEnabled) return;
    try {
      await api("/api/cooperation/queue/" + encodeURIComponent(qId) + "/schedule-action", {
        method: "POST",
        body: JSON.stringify({ action: "reschedule", scheduled_at: d.toISOString() }),
      });
      closeAllScheduleTimeMenus();
      if (dlg?.open) dlg.close();
      toast("✓ 已设为定时发送：" + formatScheduledLocalDisplay(d.toISOString()));
      await loadState();
      refreshScheduleStatusSummary();
    } catch (err) {
      toast("设置定时失败：" + (err?.message || err));
    }
  });

  let lastWebSentAt = 0;
  function isWebQueueItem(item) {
    if (item?.target_channel === "web") return true;
    if (item?.target_channel === "app") return false;
    const k = String(item?.session_key || "");
    return k.startsWith("web:") || k === "sess_gemini_web" || k === "web_new";
  }

  async function dispatchPendingItemToWeb(item, { interactive = false, ignoreBusy = false } = {}) {
    if (!item || !item.id) return { ok: false, blocked: true };
    const bridgeCheck = await api("/api/cooperation/research/jobs?limit=1").catch(() => null);
    const wb = bridgeCheck?.web_bridge || {};
    updateQueueChannelDots({ webOnline: Boolean(wb.online), webHasTab: Boolean(wb.online && wb.tab_url) });
    if (!wb.online || !wb.tab_url) {
      if (interactive) {
        toast("⚠ 未检测到已打开的 Gemini 网页版标签页，请先在浏览器打开 gemini.google.com 后再发送");
      }
      return { ok: false, blocked: true };
    }
    if (!ignoreBusy && wb.busy) {
      if (interactive) {
        toast("⏳ Gemini 网页版正在回复上一条，完成后将自动发送");
      }
      return { ok: false, busy: true };
    }
    const claimToken = "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    let prep = null;
    try {
      prep = await api("/api/cooperation/queue/send-to-gemini", {
        method: "POST",
        body: JSON.stringify({ id: item.id, skip_paste: true, claim_token: claimToken }),
      });
    } catch (err) {
      if (interactive) toast("⚠ 发送到网页版失败：" + (err?.message || err));
      return { ok: false, error: err?.message || String(err) };
    }
    if (!prep || prep.paused_blocked || !prep.claimed) {
      if (interactive && prep?.paused_blocked) toast(prep.hint || "该消息或前置消息已暂停");
      return { ok: false, blocked: true };
    }
    const sKey = String(item.session_key || "");
    const convId = String(item.gemini_conv_id || "").trim();
    const targetUrl = convId
      ? ("https://gemini.google.com/app/" + convId)
      : sKey.startsWith("web:")
        ? ("https://gemini.google.com/app/" + sKey.slice(4))
        : (sKey === "web_new" || sKey === "sess_new" ? "https://gemini.google.com/app" : "");
    const rawImgs = Array.isArray(prep.images_base64) && prep.images_base64.length
      ? prep.images_base64
      : (prep.image_base64 ? [prep.image_base64] : []);
    const inlineAtts = rawImgs.slice(0, 4).map((b64, idx) => {
      const m = String(b64 || "").match(/^data:([^;]+);base64,/i);
      const mime = m ? m[1] : "image/png";
      const ext = mime.includes("jpeg") ? "jpg" : (mime.includes("webp") ? "webp" : "png");
      return {
        name: "image-" + (idx + 1) + "." + ext,
        mime,
        base64: String(b64 || "").replace(/^data:[^;]+;base64,/i, ""),
      };
    });
    let webRes = null;
    try {
      webRes = await api("/api/cooperation/research/jobs", {
        method: "POST",
        body: JSON.stringify({
          title: String(prep.text || item.content || "").trim().slice(0, 48) || (inlineAtts.length ? "[图片附件]" : "网页版提问"),
          prompt: String(prep.text || item.content || ""),
          inline_attachments: inlineAtts,
          target: "gemini_web",
          target_url: targetUrl,
          mode: "chat",
          wait_for_claim: true,
          claim_timeout_ms: inlineAtts.length > 0 ? 22000 : 12000,
        }),
      });
    } catch (err) {
      webRes = { ok: false, error: err?.message || String(err) };
    }
    const ok = Boolean(webRes?.ok);
    const isAmbiguous = Boolean(webRes?.ambiguous);
    if (!isAmbiguous) {
      try {
        await api("/api/cooperation/queue/" + encodeURIComponent(item.id) + "/dispatch-result", {
          method: "POST",
          body: JSON.stringify({ claim_token: prep.claim_token || claimToken, outcome: ok ? "sent" : "release" }),
        });
      } catch {}
    }
    if (ok) {
      lastWebSentAt = Date.now();
      const gotConvId = String(webRes?.job?.conv_id || "").trim();
      if (gotConvId && !item.gemini_conv_id) {
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(item.id), {
            method: "PATCH",
            body: JSON.stringify({ gemini_conv_id: gotConvId, session_key: "web:" + gotConvId }),
          });
        } catch {}
      }
      if ((sKey === "web_new" || sKey === "sess_new") && queueSendChannel === "web") {
        const prevActiveWeb = Array.isArray(webSessionsCache) ? (webSessionsCache.find((c) => c && c.active) || null) : null;
        waitForWebNewChatTitleAndUnlock({
          gotConvId,
          prevConvId: prevActiveWeb?.id || "",
          fallbackUrl: webRes?.job?.tab_url || "",
          fallbackTitle: item.session_title || "Gemini 网页版（新会话）",
        }).catch(() => {});
      }
      if (interactive) toast("✓ 已推送到「" + (item.session_title || "Gemini 网页版") + "」（不唤起 Gemini.app）");
      await loadState();
      return { ok: true };
    }
    if (isAmbiguous) {
      if (interactive) toast("⚠ " + (webRes?.error || "网页版仍在上传/处理中，已保留待确认避免重复发送"));
      await loadQueueOnly();
      return { ok: false, ambiguous: true, error: webRes?.error || "web_ambiguous" };
    }
    if (interactive) toast("⚠ " + (webRes?.error || "发送到网页版失败：请检查浏览器扩展是否在线"));
    await loadQueueOnly();
    return { ok: false, error: webRes?.error || "web_send_failed" };
  }

  // Portaled custom session switcher for pending/failed queue items (no native <select>).
  let _qItemSessPopoverEl = null;
  let _qItemSessCleanup = null;
  function closeQueueItemSessionPicker() {
    if (_qItemSessPopoverEl) _qItemSessPopoverEl.hidden = true;
    if (_qItemSessCleanup) {
      _qItemSessCleanup();
      _qItemSessCleanup = null;
    }
  }
  function buildQueueReassignSessionOptions() {
    const opts = [
      {
        session_key: "sess_new",
        session_title: "新会话",
        display_title: "✦ 新建会话",
        gemini_conv_id: "",
        badge: "发送时新建",
        group: "",
      },
    ];
    const webIdSet = new Set();
    const pushWebOpts = () => {
      if (!Array.isArray(webSessionsCache) || !webSessionsCache.length) return;
      for (const wc of webSessionsCache.slice(0, 40)) {
        if (!wc || !wc.id) continue;
        webIdSet.add(wc.id);
        opts.push({
          session_key: "web:" + wc.id,
          session_title: wc.title,
          display_title: (wc.active ? "● " : "") + wc.title,
          gemini_conv_id: wc.id,
          web_url: wc.url || ("https://gemini.google.com/app/" + wc.id),
          badge: wc.active ? "当前网页" : "网页版",
          group: "Gemini 网页版会话",
        });
      }
    };
    if (queueSendChannel === "web") pushWebOpts();
    const openArr = [...openGeminiSessions.values()].filter(
      (s) => s.session_key && s.session_key !== "sess_default" && !isNonRealSessionTitle(s.session_title),
    );
    const openKeySet = new Set(openArr.map((s) => s.session_key));
    for (const s of openArr) {
      const meta = findConversationMetaForSession(s.session_key, s.session_title);
      opts.push({
        session_key: s.session_key,
        session_title: s.session_title || meta?.title || s.session_key,
        gemini_conv_id: meta?.gemini_conv_id || "",
        badge: s.busy ? "回复中" : "空闲",
        group: "已打开的 Gemini 窗口",
      });
    }
    const syncedConvs = (state.conversations || []).filter(
      (c) =>
        c.title &&
        !openKeySet.has(c.session_key) &&
        !(c.gemini_conv_id && webIdSet.has(c.gemini_conv_id)) &&
        (c.gemini_conv_id || !isNonRealSessionTitle(c.title)),
    );
    for (const c of syncedConvs.slice(0, 80)) {
      opts.push({
        session_key: c.session_key || "sess_default",
        session_title: c.title,
        gemini_conv_id: c.gemini_conv_id || "",
        badge: "",
        group: "已同步会话",
      });
    }
    if (queueSendChannel !== "web") pushWebOpts();
    opts.push({
      session_key: "sess_default",
      session_title: "默认会话",
      gemini_conv_id: "",
      badge: "跟随当前",
      group: "其他",
    });
    return opts;
  }
  function openQueueItemSessionPicker(item, anchorBtn, onSelectOverride = null) {
    if (!item || !anchorBtn) return;
    closeQueueItemSessionPicker();
    if (!_qItemSessPopoverEl) {
      _qItemSessPopoverEl = document.createElement("div");
      _qItemSessPopoverEl.id = "queueItemSessionPopover";
      _qItemSessPopoverEl.className = "queue-item-sess-popover";
      _qItemSessPopoverEl.setAttribute("role", "listbox");
      _qItemSessPopoverEl.setAttribute("aria-label", "选择发送目标会话");
      _qItemSessPopoverEl.hidden = true;
      _qItemSessPopoverEl.innerHTML =
        '<input type="text" class="queue-item-sess-search" placeholder="搜索目标会话…" aria-label="搜索目标会话" />' +
        '<div class="queue-item-sess-list"></div>';
      document.body.appendChild(_qItemSessPopoverEl);
    }
    const pop = _qItemSessPopoverEl;
    const searchEl = pop.querySelector(".queue-item-sess-search");
    const listEl = pop.querySelector(".queue-item-sess-list");
    const currentKey = (onSelectOverride && editingQueueDraft?.targetSession?.session_key) || item.session_key || "sess_default";
    let allOpts = buildQueueReassignSessionOptions();

    const renderOpts = (query) => {
      const q = String(query || "").trim().toLowerCase();
      const filtered = q
        ? allOpts.filter((o) => String(o.display_title || o.session_title || "").toLowerCase().includes(q) || String(o.session_title || "").toLowerCase().includes(q))
        : allOpts;
      if (!filtered.length) {
        listEl.innerHTML = '<div class="queue-target-empty">没有匹配的会话</div>';
        return;
      }
      let lastGrp = "";
      listEl.innerHTML = filtered.map((o, idx) => {
        const grpHtml = o.group && o.group !== lastGrp ? '<div class="queue-target-group">' + esc(o.group) + '</div>' : "";
        lastGrp = o.group;
        const isCur = o.session_key === currentKey;
        const labelText = o.display_title || o.session_title;
        return grpHtml +
          '<button type="button" role="option" aria-selected="' + (isCur ? "true" : "false") + '" class="queue-item-sess-opt' + (isCur ? " active" : "") + '" data-opt-idx="' + idx + '">' +
            '<span class="queue-item-sess-opt-title">' + esc(labelText) + (isCur ? ' ✓' : '') + '</span>' +
            (o.badge ? '<span class="card-meta" style="flex-shrink:0;">' + esc(o.badge) + '</span>' : '') +
          '</button>';
      }).join("");
      listEl.querySelectorAll("[data-opt-idx]").forEach((btn) => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const chosen = filtered[Number(btn.dataset.optIdx)];
          if (!chosen) return;
          closeQueueItemSessionPicker();
          if (typeof onSelectOverride === "function") {
            onSelectOverride(chosen);
            return;
          }
          if (chosen.session_key === (item.session_key || "sess_default") && chosen.session_title === (item.session_title || "")) {
            return;
          }
          try {
            await api("/api/cooperation/queue/" + encodeURIComponent(item.id), {
              method: "PATCH",
              body: JSON.stringify({
                session_key: chosen.session_key,
                session_title: chosen.session_title,
                gemini_conv_id: chosen.gemini_conv_id || "",
                append_to_tail: true,
                updated_by: "User",
              }),
            });
            const oldSt = sessionDrainState.get(item.session_key || "sess_default");
            if (oldSt) oldSt.waitReason = "";
            const newSt = getOrCreateDrainState(chosen.session_key);
            newSt.waitReason = "";
            newSt.nextCheckAt = 0;
            toast("✓ 已变更目标会话为「" + chosen.session_title + "」");
            await loadState();
            if (!autoDrainEnabled) startAutoDrainLoop();
          } catch (err) {
            toast("变更会话失败：" + (err?.message || err));
          }
        };
      });
    };

    searchEl.value = "";
    renderOpts("");
    refreshWebSessions().then(() => {
      if (!pop.hidden) {
        allOpts = buildQueueReassignSessionOptions();
        renderOpts(searchEl.value);
      }
    }).catch(() => {});
    searchEl.oninput = () => renderOpts(searchEl.value);
    searchEl.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); closeQueueItemSessionPicker(); }
    };

    pop.hidden = false;
    const rect = anchorBtn.getBoundingClientRect();
    const margin = 8;
    const popW = Math.min(268, window.innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(rect.right - popW, window.innerWidth - popW - margin));
    const spaceBelow = window.innerHeight - rect.bottom - margin - 4;
    const spaceAbove = rect.top - margin - 4;
    const estH = 270;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    pop.style.left = Math.round(left) + "px";
    if (openUp) {
      pop.style.top = "auto";
      pop.style.bottom = Math.round(window.innerHeight - rect.top + 4) + "px";
      pop.style.maxHeight = Math.max(140, Math.min(estH, spaceAbove)) + "px";
    } else {
      pop.style.bottom = "auto";
      pop.style.top = Math.round(rect.bottom + 4) + "px";
      pop.style.maxHeight = Math.max(140, Math.min(estH, spaceBelow)) + "px";
    }
    setTimeout(() => searchEl.focus(), 10);

    const onOutside = (e) => {
      if (!pop.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) {
        closeQueueItemSessionPicker();
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") closeQueueItemSessionPicker();
    };
    setTimeout(() => {
      document.addEventListener("mousedown", onOutside);
      document.addEventListener("keydown", onKey);
    }, 0);
    _qItemSessCleanup = () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }

  let _lastQueueRenderSig = "";
  let _lastQueueStructSig = "";
  let queueDragActive = false;
  let queueRenderDeferredWhileInteracting = false;
  window.__gcFlushDeferredQueueRender = () => {
    if (!queueRenderDeferredWhileInteracting) return;
    queueRenderDeferredWhileInteracting = false;
    renderQueue(false);
  };
  function renderQueue(forceRender = false) {
    const items = state.queue || [];
    const activeCount = items.filter((x) => x.status === "pending" || x.status === "in_progress").length;
    document.getElementById("queuePendingBadge").textContent = activeCount > 0 ? String(activeCount) : "";
    const pendingTabCount = items.filter((x) => !isQueueDoneItem(x)).length;
    const doneTabCount = items.length - pendingTabCount;
    for (const [tabId, countId, tabName, count] of [
      ["queueTabPending", "queueTabPendingCount", "pending", pendingTabCount],
      ["queueTabDone", "queueTabDoneCount", "done", doneTabCount],
    ]) {
      const tabBtn = document.getElementById(tabId);
      const countEl = document.getElementById(countId);
      if (countEl) countEl.textContent = count > 0 ? String(count) : "";
      if (tabBtn) {
        tabBtn.classList.toggle("active", queueSubTab === tabName);
        tabBtn.setAttribute("aria-selected", queueSubTab === tabName ? "true" : "false");
        tabBtn.onclick = () => {
          if (queueSubTab === tabName) return;
          queueSubTab = tabName;
          persistQueueViewState();
          renderQueue(true);
        };
      }
    }

    const clearDoneBtn = document.getElementById("btnClearSentQueue");
    if (clearDoneBtn) clearDoneBtn.style.display = queueSubTab === "done" ? "" : "none";
    const container = document.getElementById("queueList");
    // Preserve drag-and-drop or open overflow menu when background refreshes arrive
    if (!forceRender && (
      queueDragActive ||
      container.querySelector("details.more-menu[open]")
    )) {
      queueRenderDeferredWhileInteracting = true;
      return;
    }
    queueRenderDeferredWhileInteracting = false;
    if (queueEditState.mode === "edit_queue") {
      const recon = __gcComposerState.reconcileQueueEditState(
        queueEditState,
        captureMainComposerSnapshot(),
        items,
      );
      if (recon.changed) {
        if (recon.effects?.stopSpeech) window.__gcStopVoiceInputIfActive?.();
        queueEditState = recon.nextState;
        editingQueueDraft = null;
        if (!recon.keptEdits && recon.restoreComposer) {
          applyComposerSnapshotToUi(recon.restoreComposer, { focus: false });
        }
        syncQueueEditModeBarUi();
        if (recon.effects?.notifyRemoved) {
          toast(recon.keptEdits
            ? "该待发送消息已被移除或开始发送，你的修改已保留在输入框"
            : "该待发送消息已被移除或开始发送，已退出编辑");
        }
      }
    }

    // Fast signature diff: split structural queue signature from volatile session badge state
    // so live busy/idle polling updates group badges in-place without rebuilding the whole list DOM.
    const openSig = [...openGeminiSessions.entries()]
      .map(([k, v]) => k + ":" + (v?.awaiting_approval ? "A" : v?.busy ? "B" : "I"))
      .join(",");
    const waitSig = [...sessionDrainState.entries()]
      .filter(([, v]) => v?.waitReason)
      .map(([k, v]) => k + ":" + v.waitReason)
      .join(",");
    const collapseSig = queueSubTab === "done"
      ? [...expandedQueueGroups].sort().join(",")
      : [...collapsedPendingGroups].sort().join(",");
    const structSig = [
      editingQueueItemId || "",
      queueSubTab,
      collapseSig,
      waitSig,
      items.map((x) => x.id + "|" + x.status + "|" + (x.is_paused ? "P" : "") + "|" + (x.target_channel || "") + "|" + (x.scheduled_at || "") + "|" + (x.schedule_status || "") + "|" + (x.failure_reason || "") + "|" + (x.sort_order ?? "") + "|" + (x.updated_at || "") + "|" + (x.image_count || 0) + "|" + (x.attachment_count || 0) + "|" + (x.session_key || "") + "|" + (x.session_title || "") + "|" + (x.content || "").length + "|" + (x.verify_cmd || "") + "|" + (x.max_retries ?? "") + "|" + (x.verify_status || "")).join(";"),
    ].join("#");
    const renderSig = [
      structSig,
      currentGeminiSession?.key || "",
      currentGeminiSession?.hasActiveWindow ? "A1" : "A0",
      lastWebBridgeDotState.webHasTab ? "W2" : (lastWebBridgeDotState.webOnline ? "W1" : "W0"),
      openSig,
    ].join("##");
    if (!forceRender && renderSig === _lastQueueRenderSig) {
      return;
    }
    if (!forceRender && structSig === _lastQueueStructSig && container.querySelector(".queue-session-group")) {
      _lastQueueRenderSig = renderSig;
      // In-place patch for live session status badges & active-session marker (zero DOM flicker)
      container.querySelectorAll(".queue-session-group[data-q-group-key]").forEach((grpEl) => {
        const gKey = grpEl.dataset.qGroupKey || "";
        const pendingCnt = Number(grpEl.dataset.qPendingCount || 0);
        const openSess = openGeminiSessions.get(gKey);
        const isCur = Boolean(currentGeminiSession.key && gKey === currentGeminiSession.key);
        grpEl.classList.toggle("active-session", isCur);
        const marker = grpEl.querySelector(".sess-marker");
        if (marker) {
          marker.className = "sess-marker " + (isCur ? "live" : (openSess ? "open" : ""));
        }
        const badgeSlot = grpEl.querySelector("[data-q-group-badge]");
        if (badgeSlot) {
          let nextBadge = "";
          if (openSess) {
            if (openSess.awaiting_approval) nextBadge = '<span class="q-badge in_progress">等待确认</span>';
            else if (openSess.busy) nextBadge = '<span class="q-badge in_progress">回答中</span>';
            else if (pendingCnt > 0) nextBadge = '<span class="q-badge done">就绪</span>';
          }
          if (badgeSlot.innerHTML !== nextBadge) badgeSlot.innerHTML = nextBadge;
        }
      });
      return;
    }
    _lastQueueStructSig = structSig;
    _lastQueueRenderSig = renderSig;

    const tabItems = items.filter((x) => (queueSubTab === "done" ? isQueueDoneItem(x) : !isQueueDoneItem(x)));
    if (!tabItems.length) {
      container.innerHTML = queueSubTab === "done"
        ? '<div class="empty">暂无已完成消息 · 发送成功的队列消息会归到这里</div>'
        : '<div class="empty">空闲 · 忙时自动按会话排队</div>';
      if (items.some((x) => x.status === "pending" || (x.status === "sent" && x.verify_status === "pending")) && !autoDrainEnabled) startAutoDrainLoop();
      return;
    }

    // Group queue items: in Done tab merge by normalized session title so App & Web sends to the
    // same chat stay in one group; in Pending tab keep unique session_key for dispatch isolation.
    const GENERIC_DONE_TITLES = new Set(["gemini 网页版", "gemini 网页版（新会话）", "gemini web", "gemini web (new chat)", "新对话", "新建对话", "新会话", "默认会话"]);
    const resolveKnownRealTitleForItem = (item) => {
      const convId = String(item?.gemini_conv_id || "").trim()
        || (String(item?.session_key || "").startsWith("web:") ? String(item.session_key).slice(4).trim() : "");
      if (!convId) return "";
      const wc = Array.isArray(webSessionsCache) ? webSessionsCache.find((c) => c && c.id === convId && c.title) : null;
      if (wc && !GENERIC_DONE_TITLES.has(String(wc.title).trim().toLowerCase())) return String(wc.title).trim();
      const conv = Array.isArray(state?.conversations) ? state.conversations.find((c) => c && c.gemini_conv_id === convId && c.title) : null;
      if (conv && !GENERIC_DONE_TITLES.has(String(conv.title).trim().toLowerCase())) return String(conv.title).trim();
      return "";
    };
    const normalizeDoneGroupTitle = (item) => {
      const raw = String(item?.session_title || "").trim().replace(/^网页\s*[·•]\s*/, "");
      if (raw && !GENERIC_DONE_TITLES.has(raw.toLowerCase())) return raw;
      const resolved = resolveKnownRealTitleForItem(item);
      if (resolved) return resolved;
      if (raw) return raw;
      const k = String(item?.session_key || "sess_default");
      return k === "sess_default" ? "默认会话" : k;
    };
    const getGroupKeyForTab = (item) => {
      if (queueSubTab === "done") {
        return "done:" + normalizeDoneGroupTitle(item).toLowerCase();
      }
      return item.session_key || "sess_default";
    };
    const groups = [];
    const groupMap = new Map();
    for (const item of tabItems) {
      const sKey = getGroupKeyForTab(item);
      const sTitle = queueSubTab === "done"
        ? normalizeDoneGroupTitle(item)
        : (item.session_title || (sKey === "sess_default" ? "默认会话" : sKey));
      let g = groupMap.get(sKey);
      if (!g) {
        g = { key: sKey, title: sTitle, items: [] };
        groupMap.set(sKey, g);
        groups.push(g);
      }
      g.items.push(item);
    }

    const doneTimeMs = (x) => Date.parse(x?.sent_at || x?.updated_at || x?.created_at || "") || 0;
    const itemTimeMs = (x) => Date.parse(x?.created_at || x?.updated_at || "") || 0;
    groups.sort((a, b) => {
      const fn = queueSubTab === "done" ? doneTimeMs : itemTimeMs;
      const ta = Math.max(0, ...a.items.map(fn));
      const tb = Math.max(0, ...b.items.map(fn));
      return tb - ta;
    });

    const showGroupHeaders = true;
    container.innerHTML = groups.map((g) => {
      const isCurrent = Boolean(currentGeminiSession.key && g.key === currentGeminiSession.key);
      const activeItems = g.items
        .filter((x) => !isQueueDoneItem(x))
        .slice()
        .sort((a, b) => ((Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)) || (itemTimeMs(a) - itemTimeMs(b)) || String(a.id || "").localeCompare(String(b.id || "")));
      const doneItems = g.items.filter((x) => isQueueDoneItem(x));
      const pendingInGroup = activeItems.filter((x) => x.status === "pending").length;
      let pendingIdx = 0;
      let pausedBarrierHit = false;

      const activeRowsHtml = activeItems.map((item) => {
        const st = item.status || "pending";
        const isPending = st === "pending";
        const isScheduledItem = Boolean(item.scheduled_at && item.schedule_status);
        const schedMeta = isScheduledItem ? (SCHEDULE_STATUS_META[item.schedule_status] || { label: item.schedule_status, cls: "" }) : null;
        const schedMasterOff = isScheduledItem && !state?.settings?.scheduled_send_enabled;
        const isPausedSelf = isPending && Boolean(item.is_paused);
        const isBlockedByPause = !isScheduledItem && isPending && !isPausedSelf && pausedBarrierHit;
        if (!isScheduledItem && isPausedSelf) pausedBarrierHit = true;
        const isEditable = st === "pending" || st === "failed";
        const isEditing = editingQueueItemId === item.id;
        if (isPending) pendingIdx += 1;
        const meta = QUEUE_STATUS_META[st] || QUEUE_STATUS_META.pending;
        const badgeNum = isPending ? pendingIdx : meta.icon;
        const parsed = parseQueueItemDisplay(item.content);
        const ctxBadgesHtml = parsed.badges.map((b) => '<span class="tag-quiet var">' + esc(b) + '</span>').join("");
        const imgList = Array.isArray(item.images) && item.images.length
          ? item.images
          : (item.has_image ? [{ url: "/api/cooperation/queue/" + encodeURIComponent(item.id) + "/image", name: "附带图片" }] : []);
        const thumbHtml = imgList.length
          ? '<div class="queue-thumbs-row">' +
              imgList.slice(0, 4).map((im, idx) => '<img class="queue-thumb" data-q-preview-img-item="' + esc(item.id) + '" data-q-preview-img-idx="' + idx + '" src="' + esc(im.url) + '" alt="' + esc(im.name || "附带图片") + '" title="' + esc(im.name || "附带图片") + '（点击查看大图，右键复制图片）" />').join("") +
              (imgList.length > 4 ? '<span class="tag-quiet" data-q-preview-img-item="' + esc(item.id) + '" data-q-preview-img-idx="4" style="cursor:pointer;" title="点击查看全部图片">+' + (imgList.length - 4) + '</span>' : '') +
            '</div>'
          : "";

        const editingBadgeHtml = isEditing
          ? '<span class="queue-editing-pill">正在主输入框编辑</span>'
          : '';

        const canDrag = isPending && pendingInGroup > 1;
        const isActivelySending = st === "in_progress" && activeDispatchingIds.has(item.id);
        const isStuckInProgress = st === "in_progress" && !isActivelySending && !String(item.id || "").startsWith("opt_");
        const isGateBlocked = item.verify_status === "blocked";
        const drainStForGroup = sessionDrainState.get(g.key);
        const waitReasonHint = (isPending && !isPausedSelf && !isBlockedByPause && pendingIdx === 1 && drainStForGroup?.waitReason) ? drainStForGroup.waitReason : "";
        const pauseCls = isPausedSelf ? " is-paused" : (isBlockedByPause ? " is-pause-blocked" : "");
        const itemIsWeb = isWebQueueItem(item);
        const appReadyNow = Boolean(currentGeminiSession.hasActiveWindow || openGeminiSessions.size > 0);
        const itemChReady = itemIsWeb ? Boolean(lastWebBridgeDotState.webHasTab) : appReadyNow;
        const itemChPill = isEditable
          ? '<button class="btn xs" type="button" data-q-switch-ch="' + esc(item.id) + '" title="' + (itemIsWeb ? '当前走网页版，点击切换为 Gemini.app' : '当前走 Gemini.app，点击切换为网页版') + '" style="display:inline-flex;align-items:center;gap:4px;">' +
              '<span class="qch-dot' + (itemChReady ? ' is-ok' : (itemIsWeb && lastWebBridgeDotState.webOnline ? ' is-warn' : '')) + '" aria-hidden="true"></span>' +
              (itemIsWeb ? '网页版' : 'Gemini.app') +
            '</button>'
          : '';
        const schedStripHtml = isScheduledItem
          ? '<div class="q-sched-strip">' +
              '<span class="q-sched-badge ' + esc(schedMeta.cls) + '">' + esc(isPausedSelf && (item.schedule_status === "scheduled" || item.schedule_status === "due") ? "待定时 · 已暂停" : schedMeta.label) + '</span>' +
              ((item.schedule_status === "scheduled" || item.schedule_status === "due")
                ? '<span class="q-sched-time is-clickable" data-q-sched-resched="' + esc(item.id) + '" title="点击修改定时发送时间">定时：' + esc(formatScheduledLocalDisplay(item.scheduled_at)) + '</span>'
                : '<span class="q-sched-time">定时：' + esc(formatScheduledLocalDisplay(item.scheduled_at)) + '</span>') +
              ((item.schedule_status === "scheduled" || item.schedule_status === "due") && !isPausedSelf
                ? '<span class="q-sched-countdown" data-sched-countdown="' + esc(item.scheduled_at) + '">' + esc(formatCountdownDisplay(item.scheduled_at)) + '</span>'
                : '') +
              (schedMasterOff && (item.schedule_status === "scheduled" || item.schedule_status === "due")
                ? '<span class="q-sched-master-off">总开关已关闭，已暂停</span>'
                : '') +
            '</div>'
          : '';
        return \`
          <div class="queue-item \${esc(st)}\${pauseCls}\${isScheduledItem ? ' is-scheduled-card' : ''}\${isEditing ? ' is-being-edited' : ''}" \${canDrag ? 'draggable="true" data-q-drag-id="' + esc(item.id) + '" data-q-drag-group="' + esc(g.key) + '"' : ''}\${isEditable ? ' data-q-dbl-edit="' + esc(item.id) + '"' : ''}>
            <span class="queue-num" \${canDrag ? 'title="按住拖动可上下调整顺序"' : ''}>\${isScheduledItem ? "⏰" : (isPausedSelf ? "⏸" : badgeNum)}</span>
            <div class="queue-body"\${isEditable ? ' title="双击在主输入框编辑"' : ''}>
              \${editingBadgeHtml}
              \${schedStripHtml}
              \${ctxBadgesHtml ? '<div class="card-meta" style="margin-bottom:3px;">' + ctxBadgesHtml + '</div>' : ''}
              <div class="queue-text clamp-2" data-q-expand="\${esc(item.id)}" title="\${isEditable ? '点击展开/收起，双击编辑' : '点击展开/收起全文'}">\${esc(parsed.displayText || (item.has_image ? "[图片附件]" : ""))}</div>
              \${thumbHtml}
              \${(item.attachments || []).length ? '<div class="queue-file-chips">' + item.attachments.map((a, idx) => '<span class="queue-file-chip' + (a.cleaned ? '' : ' is-clickable') + '" data-q-preview-file-item="' + esc(item.id) + '" data-q-preview-file-idx="' + (Number.isInteger(a.index) ? a.index : idx) + '" data-q-preview-file-cleaned="' + (a.cleaned ? '1' : '0') + '" title="' + esc(a.name) + (a.cleaned ? '（附件已随发送清理）' : '（点击查看文件内容）') + '"><span class="queue-file-chip-name">' + esc(a.name) + '</span><span class="card-meta">' + esc(formatFileSize(a.size)) + (a.cleaned ? ' · 已清理' : '') + '</span></span>').join("") + '</div>' : ''}
              \${isScheduledItem && item.schedule_status === "sending" ? '<div class="card-meta" style="color:var(--accent);margin-top:3px;">⏳ 定时任务正在发送到 Gemini…</div>' : ''}
              \${isScheduledItem && item.schedule_status === "due" && item.failure_reason ? '<div class="card-meta" style="color:var(--warn,#b56700);margin-top:3px;">⏳ ' + esc(item.failure_reason) + '</div>' : ''}
              \${isScheduledItem && (item.schedule_status === "failed" || item.schedule_status === "expired") && item.failure_reason ? '<div class="card-meta" style="color:var(--danger,#c53030);margin-top:3px;">⚠ ' + esc(item.failure_reason) + '</div>' : ''}
              \${isActivelySending && !isScheduledItem ? '<div class="card-meta" style="color:var(--accent);margin-top:3px;">⏳ 正在发送到 Gemini…</div>' : ''}
              \${isStuckInProgress && !isScheduledItem ? '<div class="card-meta" style="color:var(--warn,#b56700);margin-top:3px;">⚠ 不确定这条发出去没有（先暂停后面的，避免重复发）；没发出点「重发」，已发出点「已发出，继续」</div>' : ''}
              \${isGateBlocked ? '<div class="card-meta" style="color:var(--warn,#b56700);margin-top:3px;">⛔ 上一条的自动检查没通过，已暂停本会话后面的发送；核对报错后点「继续发送」</div>' : ''}
              \${isPausedSelf && !isScheduledItem ? '<div class="card-meta queue-pause-hint">⏸ 已暂停（本条及后续消息均暂不发送，取消暂停后恢复）</div>' : ''}
              \${isPausedSelf && isScheduledItem ? '<div class="card-meta queue-pause-hint">⏸ 该定时任务已暂停，不会自动发送，请手动恢复或改期</div>' : ''}
              \${isBlockedByPause ? '<div class="card-meta queue-pause-hint muted">⏸ 前面有已暂停项，暂不发送</div>' : ''}
              \${waitReasonHint && !isScheduledItem ? '<div class="card-meta" style="color:var(--warn,#b56700);margin-top:3px;">⏳ ' + esc(waitReasonHint) + '</div>' : ''}
              \${isPending && !isScheduledItem && item.delivery_status === "delayed" && item.delivery_error ? '<div class="card-meta" style="color:var(--warn,#b56700);margin-top:3px;">⏳ ' + esc(item.delivery_error) + '</div>' : ''}
              \${isPending && !isScheduledItem && item.delivery_status === "failed" && item.delivery_error ? '<div class="card-meta" style="color:var(--danger,#c53030);margin-top:3px;">⚠ ' + esc(item.delivery_error) + '</div>' : ''}
              \${item.result_summary ? '<div class="queue-result">' + esc(item.result_summary) + '</div>' : ''}
            </div>
            <div class="queue-row-actions">
              \${itemChPill}
              \${isPending && pendingInGroup > 1 ? '<button class="btn xs q-icon-btn" type="button" data-q-move="' + esc(item.id) + '" data-dir="up" aria-label="上移" data-tip="上移顺序" title="上移顺序"' + (pendingIdx <= 1 ? ' disabled' : '') + '>' + Q_ARROW_UP_SVG + '</button><button class="btn xs q-icon-btn" type="button" data-q-move="' + esc(item.id) + '" data-dir="down" aria-label="下移" data-tip="下移顺序" title="下移顺序"' + (pendingIdx >= pendingInGroup ? ' disabled' : '') + '>' + Q_ARROW_DOWN_SVG + '</button>' : ''}
              <button class="btn xs q-icon-btn" type="button" data-q-copy="\${esc(item.id)}" data-q-copy-mode="auto" aria-label="复制" data-tip="\${imgList.length ? '复制文字与图片' : '复制内容'}" title="\${imgList.length ? '一键全部复制（文字与图片）' : '一键复制'}">\${Q_COPY_SVG}</button>
              \${isScheduledItem && (item.schedule_status === "scheduled" || item.schedule_status === "due") ? (
                '<button class="btn xs q-icon-btn is-sched-active" type="button" data-q-sched-unsched="' + esc(item.id) + '" aria-label="取消定时" data-tip="取消定时（转回普通排队）" title="再次点击取消定时，转回普通排队">' + Q_CLOCK_SVG + '</button>' +
                (isPausedSelf
                  ? '<button class="btn xs q-icon-btn primary" type="button" data-q-sched-resume="' + esc(item.id) + '" aria-label="取消暂停" data-tip="取消暂停，恢复定时发送" title="取消暂停，恢复定时发送">' + Q_PLAY_SVG + '</button>'
                  : '<button class="btn xs q-icon-btn" type="button" data-q-sched-pause="' + esc(item.id) + '" aria-label="暂停定时" data-tip="暂停此定时任务" title="暂停此定时任务">' + Q_PAUSE_SVG + '</button>')
              ) : ''}
              \${isScheduledItem && (item.schedule_status === "failed" || item.schedule_status === "expired") ? (
                '<button class="btn xs primary" type="button" data-q-sched-retry="' + esc(item.id) + '" title="手动单次重试发送">手动重试</button>' +
                '<button class="btn xs q-icon-btn" type="button" data-q-sched-resched="' + esc(item.id) + '" aria-label="改期" data-tip="重新选择定时时间" title="重新选择定时时间">' + Q_CLOCK_SVG + '</button>'
              ) : ''}
              \${!isScheduledItem && isPending && (item.delivery_status === "failed" || item.delivery_status === "delayed") ? '<button class="btn xs primary" type="button" data-q-retry-deliver="' + esc(item.id) + '" title="重新自动投递到 Gemini.app">重新投递</button>' : ''}
              \${!isScheduledItem && isPending ? '<button class="btn xs q-icon-btn" type="button" data-q-sched-resched="' + esc(item.id) + '" aria-label="转为定时发送" data-tip="转为定时发送" title="转为定时发送">' + Q_CLOCK_SVG + '</button>' : ''}
              \${!isScheduledItem && isPending ? (isPausedSelf
                ? '<button class="btn xs q-icon-btn primary" type="button" data-q-pause="' + esc(item.id) + '" data-paused="1" aria-label="取消暂停" data-tip="取消暂停，恢复本条及后续发送" title="取消暂停，恢复本条及后续消息发送">' + Q_PLAY_SVG + '</button>'
                : '<button class="btn xs q-icon-btn" type="button" data-q-pause="' + esc(item.id) + '" data-paused="0" aria-label="暂停" data-tip="暂停此条及后续发送" title="暂停此条及后续消息发送">' + Q_PAUSE_SVG + '</button><button class="btn xs q-icon-btn primary" type="button" data-q-send-now="' + esc(item.id) + '" aria-label="立即发送" data-tip="' + (isBlockedByPause ? '立即发送（跳过前方暂停项）' : '立即发送到目标会话') + '" title="' + (isBlockedByPause ? '立即发送此条消息（跳过前方暂停项）' : '立即发送此条消息到目标会话') + '">' + Q_SEND_SVG + '</button>'
              ) : ''}
              \${isGateBlocked ? '<button class="btn xs primary" type="button" data-q-unblock-gate="' + esc(item.id) + '" title="核对报错后继续发送本会话后面的队列">继续发送</button>' : ''}
              \${isStuckInProgress ? '<button class="btn xs primary" type="button" data-q-requeue="' + esc(item.id) + '" title="确认未发出，重新放回待发队列立即发送">重发</button><button class="btn xs" type="button" data-q-toggle="' + esc(item.id) + '" title="确认已在 Gemini 发出，标为完成并继续发本会话后面的消息">已发出，继续</button>' : ''}
              <details class="more-menu" style="position:relative;">
                <summary class="more-btn" aria-label="更多操作" data-tip="更多操作">\${MORE_SVG}</summary>
                <div class="more-popover" style="right:0;min-width:130px;">
                  \${isScheduledItem && (item.schedule_status === "scheduled" || item.schedule_status === "due") ? '<button class="more-item" type="button" data-q-sched-resched="' + esc(item.id) + '">修改定时时间</button><button class="more-item" type="button" data-q-sched-unsched="' + esc(item.id) + '">取消定时（转普通队列）</button><div class="more-sep"></div>' : ''}
                  \${!isScheduledItem && isPending ? '<button class="more-item" type="button" data-q-sched-resched="' + esc(item.id) + '">转为定时发送</button><div class="more-sep"></div>' : ''}
                  \${(parsed.displayText || (item.attachments || []).length) ? '<button class="more-item" type="button" data-q-copy="' + esc(item.id) + '" data-q-copy-mode="text">复制文字</button>' : ''}
                  \${imgList.length ? '<button class="more-item" type="button" data-q-copy="' + esc(item.id) + '" data-q-copy-mode="images">复制图片' + (imgList.length > 1 ? ' (' + imgList.length + ')' : '') + '</button>' : ''}
                  \${(parsed.displayText || (item.attachments || []).length || imgList.length) ? '<div class="more-sep"></div>' : ''}
                  \${isEditable ? '<button class="more-item" type="button" data-q-move-sess="' + esc(item.id) + '" title="选择变更此条消息发送到的目标会话">换会话</button>' : ''}
                  \${isEditable ? '<button class="more-item" type="button" data-q-switch-ch="' + esc(item.id) + '">' + (itemIsWeb ? '切到 Gemini.app' : '切到网页版') + '</button>' : ''}
                  \${isEditable ? '<button class="more-item" type="button" data-q-edit="' + esc(item.id) + '" title="编辑此条未发送消息">编辑</button>' : ''}
                  <button class="more-item" type="button" data-q-toggle="\${esc(item.id)}">标为完成</button>
                  <div class="more-sep"></div>
                  <button class="more-item danger" type="button" data-q-del="\${esc(item.id)}" title="删除此条消息">删除</button>
                </div>
              </details>
            </div>
          </div>
        \`;
      }).join("");

      const doneRowsHtml = queueSubTab === "done" && doneItems.length
        ? '<div class="queue-done-list">' +
          doneItems
            .slice()
            .sort((a, b) => (doneTimeMs(b) - doneTimeMs(a)) || String(b.id || "").localeCompare(String(a.id || "")))
            .slice(0, 50)
            .map((item) => {
            const parsed = parseQueueItemDisplay(item.content);
            const tStr = item.updated_at ? new Date(item.updated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
            const stLabel = item.schedule_status && SCHEDULE_STATUS_META[item.schedule_status]
              ? SCHEDULE_STATUS_META[item.schedule_status].label
              : (item.status === "done" ? "已回复" : "已发");
            const schedDoneBadge = item.scheduled_at && item.schedule_status
              ? '<span class="q-sched-badge ' + esc((SCHEDULE_STATUS_META[item.schedule_status] || {}).cls || "") + '" style="flex-shrink:0;">' + esc(stLabel) + '</span>'
              : '';
            const chBadge = '<span class="tag-quiet" style="flex-shrink:0;">' + (isWebQueueItem(item) ? "网页版" : "App") + '</span>';
            const ctxTiny = parsed.badges.slice(0, 2).map((b) => '<span class="tag-quiet">' + esc(b) + '</span>').join("");
            const imgBadge = item.image_count > 0 ? '<span class="tag-quiet">图×' + item.image_count + '</span>' : '';
            const fileBadge = (item.attachments || []).length
              ? item.attachments.map((a) => '<span class="tag-quiet" title="' + esc(a.name) + '">' + esc(a.name) + '</span>').join("")
              : '';
            return (
              '<div class="queue-done-row">' +
                schedDoneBadge +
                '<span class="queue-done-text" title="' + esc(parsed.displayText) + '">' + esc(parsed.firstLine || (item.image_count > 0 ? "[图片消息]" : "")) + '</span>' +
                imgBadge +
                fileBadge +
                ctxTiny +
                chBadge +
                '<span class="card-meta" style="flex-shrink:0;">' + esc(stLabel) + (tStr ? ' · ' + esc(tStr) : '') + '</span>' +
                '<button class="btn xs q-icon-btn" type="button" data-q-copy="' + esc(item.id) + '" data-q-copy-mode="auto" aria-label="复制" title="一键全部复制" style="flex-shrink:0;">' + Q_COPY_SVG + '</button>' +
                '<button class="btn xs q-icon-btn" type="button" data-q-requeue="' + esc(item.id) + '" aria-label="重回队列" title="重新放回待发队列" style="flex-shrink:0;">' + Q_REQUEUE_SVG + '</button>' +
                '<button class="queue-done-del" type="button" data-q-del="' + esc(item.id) + '" aria-label="删除" title="删除此条">×</button>' +
              '</div>'
            );
          }).join("") +
          '</div>'
        : "";

      const openSess = openGeminiSessions.get(g.key);
      let sessStatusBadge = "";
      if (openSess) {
        if (openSess.awaiting_approval) sessStatusBadge = '<span class="q-badge in_progress">等待确认</span>';
        else if (openSess.busy) sessStatusBadge = '<span class="q-badge in_progress">回答中</span>';
        else if (pendingInGroup > 0) sessStatusBadge = '<span class="q-badge done">就绪</span>';
      }
      const markerClass = isCurrent ? "live" : (openSess ? "open" : "");
      const collapseKey = queueSubTab + ":" + g.key;
      const isCollapsed = queueSubTab === "done"
        ? !expandedQueueGroups.has(collapseKey)
        : collapsedPendingGroups.has(collapseKey);
      const groupCountLabel = queueSubTab === "done"
        ? ("已完成 " + doneItems.length)
        : ("待发 " + pendingInGroup);
      const headerHtml = showGroupHeaders
        ? \`<div class="queue-session-header">
            <button class="queue-session-toggle" type="button" data-q-group-toggle="\${esc(collapseKey)}" aria-expanded="\${isCollapsed ? "false" : "true"}" title="\${isCollapsed ? "展开此会话" : "折叠此会话"}">
              <span class="queue-session-chevron \${isCollapsed ? "collapsed" : ""}" aria-hidden="true">▾</span>
              <span class="queue-session-title">
                <span class="sess-marker \${markerClass}" aria-hidden="true"></span>
                <span>\${esc(g.title)}</span>
              </span>
            </button>
            <span style="display:flex; gap:5px; align-items:center; flex-shrink:0;">
              <span data-q-group-badge="1" style="display:inline-flex;align-items:center;">\${sessStatusBadge}</span>
              <span class="card-meta">\${groupCountLabel}</span>
              <button class="btn xs ghost" type="button" data-q-del-group="\${esc(g.key)}" title="\${queueSubTab === 'done' ? '删除此会话下的全部已完成记录' : '删除此会话下的全部待发消息'}" style="padding:1px 6px;font-size:12px;line-height:1.2;color:var(--muted);" aria-label="删除此会话">×</button>
            </span>
          </div>\`
        : "";
      const bodyHtml = isCollapsed ? "" : (queueSubTab === "done" ? doneRowsHtml : activeRowsHtml);

      return \`<div class="queue-session-group \${isCurrent ? "active-session" : ""} \${isCollapsed ? "collapsed" : ""}" data-q-group-key="\${esc(g.key)}" data-q-pending-count="\${pendingInGroup}">\${headerHtml}\${bodyHtml}</div>\`;
    }).join("");

    let queueExpandTimer = null;
    container.querySelectorAll("[data-q-expand]").forEach((el) => {
      el.onclick = () => {
        clearTimeout(queueExpandTimer);
        queueExpandTimer = setTimeout(() => {
          el.classList.toggle("clamp-2");
        }, 220);
      };
    });
    container.querySelectorAll("[data-q-group-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.qGroupToggle;
        if (queueSubTab === "done") {
          if (expandedQueueGroups.has(key)) expandedQueueGroups.delete(key);
          else expandedQueueGroups.add(key);
        } else {
          if (collapsedPendingGroups.has(key)) collapsedPendingGroups.delete(key);
          else collapsedPendingGroups.add(key);
        }
        persistQueueViewState();
        renderQueue(true);
      };
    });
    container.querySelectorAll("[data-q-del-group]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const gKey = btn.dataset.qDelGroup || "sess_default";
        const targets = items.filter((x) => {
          const matchTab = queueSubTab === "done" ? isQueueDoneItem(x) : !isQueueDoneItem(x);
          return matchTab && getGroupKeyForTab(x) === gKey;
        });
        if (!targets.length) return;
        btn.disabled = true;
        try {
          await Promise.all(
            targets.map((x) => api("/api/cooperation/queue/" + encodeURIComponent(x.id), { method: "DELETE" }).catch(() => null)),
          );
          toast("✓ 已删除此会话下的 " + targets.length + " 条记录");
          await loadState();
        } catch (err) {
          toast("删除失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    const renderInlineEditImages = (id) => {
      if (!editingQueueDraft || editingQueueDraft.id !== id) return;
      const strip = container.querySelector('[data-q-edit-imgs="' + CSS.escape(id) + '"]');
      const hint = container.querySelector('[data-q-edit-img-hint="' + CSS.escape(id) + '"]');
      if (!strip) return;
      const existing = editingQueueDraft.existingImages || [];
      const added = editingQueueDraft.newImages || [];
      const total = existing.length + added.length;
      if (!total) {
        strip.style.display = "none";
        strip.innerHTML = "";
        if (hint) { hint.style.display = "none"; hint.textContent = ""; }
        return;
      }
      strip.style.display = "flex";
      const existingHtml = existing.map((im, idx) => (
        '<div class="unified-img-tile" data-q-edit-preview-img="' + idx + '" title="' + esc(im.name || "附带图片") + '（点击查看大图）">' +
          '<img src="' + esc(im.url) + '" alt="' + esc(im.name || "附带图片") + '" />' +
          '<button class="unified-img-rm" type="button" data-q-edit-rm-existing="' + idx + '" aria-label="移除此图">×</button>' +
        '</div>'
      )).join("");
      const newHtml = added.map((im, idx) => (
        '<div class="unified-img-tile" data-q-edit-preview-img="' + (existing.length + idx) + '" title="' + esc(im.name || "新增图片") + '（点击查看大图）">' +
          '<img src="' + im.dataUrl + '" alt="' + esc(im.name || "新增图片") + '" />' +
          '<button class="unified-img-rm" type="button" data-q-edit-rm-new="' + idx + '" aria-label="移除此图">×</button>' +
        '</div>'
      )).join("");
      strip.innerHTML = existingHtml + newHtml;
      strip.querySelectorAll("[data-q-edit-preview-img]").forEach((tile) => {
        tile.onclick = (e) => {
          if (e.target.closest("button")) return;
          e.stopPropagation();
          const allImgs = [
            ...existing.map((im) => ({ url: im.url, name: im.name || "附带图片" })),
            ...added.map((im) => ({ url: im.dataUrl, name: im.name || "新增图片" })),
          ];
          openQueueImagePreview(allImgs, Number(tile.dataset.qEditPreviewImg) || 0);
        };
      });
      strip.querySelectorAll("[data-q-edit-rm-existing]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.qEditRmExisting);
          if (Number.isInteger(idx) && idx >= 0 && idx < editingQueueDraft.existingImages.length) {
            editingQueueDraft.existingImages.splice(idx, 1);
            renderInlineEditImages(id);
          }
        };
      });
      strip.querySelectorAll("[data-q-edit-rm-new]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.qEditRmNew);
          if (Number.isInteger(idx) && idx >= 0 && idx < editingQueueDraft.newImages.length) {
            editingQueueDraft.newImages.splice(idx, 1);
            renderInlineEditImages(id);
          }
        };
      });
      if (hint) {
        hint.style.display = "inline";
        hint.textContent = "已附 " + total + " 张图";
      }
    };

    const appendInlineEditImageDataUrl = (id, dataUrl, origName = "") => {
      if (!dataUrl || !editingQueueDraft || editingQueueDraft.id !== id) return;
      const total = editingQueueDraft.existingImages.length + editingQueueDraft.newImages.length;
      if (total >= MAX_QUEUE_IMAGES) {
        toast("单条最多附带 " + MAX_QUEUE_IMAGES + " 张图片");
        return;
      }
      const commaIdx = dataUrl.indexOf(",");
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : "";
      if (!base64) return toast("图片读取失败");
      editingQueueDraft.newImages.push({
        name: origName || ("image-" + (total + 1) + ".png"),
        base64,
        dataUrl,
      });
      renderInlineEditImages(id);
    };

    const appendInlineEditImageFile = (id, file) => {
      if (!file || !editingQueueDraft || editingQueueDraft.id !== id) return;
      const total = editingQueueDraft.existingImages.length + editingQueueDraft.newImages.length;
      if (total >= MAX_QUEUE_IMAGES) {
        toast("单条最多附带 " + MAX_QUEUE_IMAGES + " 张图片");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (!editingQueueDraft || editingQueueDraft.id !== id) return;
        appendInlineEditImageDataUrl(id, String(reader.result || ""), file.name || "");
      };
      reader.readAsDataURL(file);
    };

    const renderInlineEditFiles = (id) => {
      if (!editingQueueDraft || editingQueueDraft.id !== id) return;
      const strip = container.querySelector('[data-q-edit-files="' + CSS.escape(id) + '"]');
      if (!strip) return;
      const existing = editingQueueDraft.existingFiles || [];
      const added = editingQueueDraft.newFiles || [];
      if (!existing.length && !added.length) {
        strip.style.display = "none";
        strip.innerHTML = "";
        return;
      }
      strip.style.display = "flex";
      strip.innerHTML =
        existing.map((f, idx) => (
          '<span class="queue-file-chip is-clickable" data-q-edit-preview-file-existing="' + idx + '" title="' + esc(f.name) + '（点击查看内容）">' +
            '<span class="queue-file-chip-name">' + esc(f.name) + '</span>' +
            '<span class="card-meta">' + esc(formatFileSize(f.size)) + '</span>' +
            '<button class="queue-file-chip-rm" type="button" data-q-edit-rm-file-existing="' + idx + '" aria-label="移除此附件">×</button>' +
          '</span>'
        )).join("") +
        added.map((f, idx) => (
          '<span class="queue-file-chip is-clickable" data-q-edit-preview-file-new="' + idx + '" title="' + esc(f.name) + '（点击查看内容）">' +
            '<span class="queue-file-chip-name">' + esc(f.name) + '</span>' +
            '<span class="card-meta">' + esc(formatFileSize(f.size)) + '</span>' +
            '<button class="queue-file-chip-rm" type="button" data-q-edit-rm-file-new="' + idx + '" aria-label="移除此附件">×</button>' +
          '</span>'
        )).join("");
      strip.querySelectorAll("[data-q-edit-preview-file-existing]").forEach((chip) => {
        chip.onclick = (e) => {
          if (e.target.closest("button")) return;
          e.stopPropagation();
          const f = existing[Number(chip.dataset.qEditPreviewFileExisting)];
          if (!f) return;
          openQueueFilePreview({
            name: f.name,
            size: f.size,
            url: "/api/cooperation/queue/" + encodeURIComponent(id) + "/attachments/" + encodeURIComponent(String(f.index)),
          });
        };
      });
      strip.querySelectorAll("[data-q-edit-preview-file-new]").forEach((chip) => {
        chip.onclick = (e) => {
          if (e.target.closest("button")) return;
          e.stopPropagation();
          const f = added[Number(chip.dataset.qEditPreviewFileNew)];
          if (f) openQueueFilePreview({ name: f.name, size: f.size, text: f.text });
        };
      });
      strip.querySelectorAll("[data-q-edit-rm-file-existing]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.qEditRmFileExisting);
          if (Number.isInteger(idx) && idx >= 0 && idx < editingQueueDraft.existingFiles.length) {
            editingQueueDraft.existingFiles.splice(idx, 1);
            renderInlineEditFiles(id);
          }
        };
      });
      strip.querySelectorAll("[data-q-edit-rm-file-new]").forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.qEditRmFileNew);
          if (Number.isInteger(idx) && idx >= 0 && idx < editingQueueDraft.newFiles.length) {
            editingQueueDraft.newFiles.splice(idx, 1);
            renderInlineEditFiles(id);
          }
        };
      });
    };

    const appendInlineEditFileAttachment = (id, file) => {
      if (!file || !editingQueueDraft || editingQueueDraft.id !== id) return;
      if (String(file.type || "").startsWith("image/")) {
        appendInlineEditImageFile(id, file);
        return;
      }
      const name = file.name || "attachment.txt";
      if (!isSupportedQueueFile(name)) {
        toast("暂不支持「" + name + "」：只能附图片与文本类文件（txt/md/json/csv/代码等）；PDF/Office/压缩包请先转文本、截图，或在 Gemini 里手动上传");
        return;
      }
      const total = editingQueueDraft.existingFiles.length + editingQueueDraft.newFiles.length;
      if (total >= MAX_QUEUE_FILES) {
        toast("单条最多附带 " + MAX_QUEUE_FILES + " 个文件");
        return;
      }
      if (file.size > MAX_QUEUE_FILE_BYTES) {
        toast("「" + name + "」超过 " + Math.round(MAX_QUEUE_FILE_BYTES / 1024) + " KB 上限（当前 " + formatFileSize(file.size) + "）");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (!editingQueueDraft || editingQueueDraft.id !== id) return;
        const text = String(reader.result || "");
        if (text.includes("\\u0000")) {
          toast("「" + name + "」看起来是二进制文件，暂不支持随队列发送");
          return;
        }
        if (editingQueueDraft.existingFiles.length + editingQueueDraft.newFiles.length >= MAX_QUEUE_FILES) return;
        editingQueueDraft.newFiles.push({ name, size: file.size, text });
        renderInlineEditFiles(id);
      };
      reader.onerror = () => toast("读取「" + name + "」失败");
      reader.readAsText(file);
    };

    const openInlineEditor = (id) => {
      openQueueItemInMainComposer(id);
    };
    container.querySelectorAll("[data-q-copy]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        btn.closest("details.more-menu")?.removeAttribute("open");
        copyQueueItemToClipboard(btn.dataset.qCopy, btn.dataset.qCopyMode || "auto");
      };
    });
    container.querySelectorAll("[data-q-preview-img-item]").forEach((el) => {
      const resolveImgs = () => {
        const itemId = el.dataset.qPreviewImgItem;
        const idx = Number(el.dataset.qPreviewImgIdx) || 0;
        const item = (state?.queue || []).find((x) => x.id === itemId);
        if (!item) return null;
        const imgList = Array.isArray(item.images) && item.images.length
          ? item.images
          : (item.has_image ? [{ url: "/api/cooperation/queue/" + encodeURIComponent(item.id) + "/image", name: "附带图片" }] : []);
        return { imgList, idx };
      };
      el.onclick = (e) => {
        e.stopPropagation();
        const resolved = resolveImgs();
        if (resolved) openQueueImagePreview(resolved.imgList, resolved.idx);
      };
      el.oncontextmenu = (e) => {
        const resolved = resolveImgs();
        const target = resolved?.imgList?.[resolved.idx];
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();
        copySingleImageToClipboard(target);
      };
    });
    container.querySelectorAll("[data-q-preview-file-item]").forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation();
        if (el.dataset.qPreviewFileCleaned === "1") {
          toast("该附件已随发送自动清理");
          return;
        }
        const itemId = el.dataset.qPreviewFileItem;
        const attIdx = Number(el.dataset.qPreviewFileIdx);
        const item = (state?.queue || []).find((x) => x.id === itemId);
        const att = (item?.attachments || []).find((a, i) => (Number.isInteger(a.index) ? a.index : i) === attIdx);
        openQueueFilePreview({
          name: att?.name || "附件",
          size: att?.size || 0,
          url: "/api/cooperation/queue/" + encodeURIComponent(itemId) + "/attachments/" + encodeURIComponent(String(attIdx)),
        });
      };
    });
    container.querySelectorAll("[data-q-dbl-edit]").forEach((el) => {
      el.ondblclick = (e) => {
        if (e.target.closest("button, a, details, summary, input, textarea, .queue-num, .queue-edit-box, .queue-row-actions, .queue-thumb, .queue-file-chip")) return;
        clearTimeout(queueExpandTimer);
        window.getSelection?.()?.removeAllRanges?.();
        openInlineEditor(el.dataset.qDblEdit);
      };
    });

    container.querySelectorAll("[data-q-move]").forEach((btn) => {
      btn.onclick = async () => {
        if (btn.disabled) return;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qMove) + "/reorder", {
            method: "POST",
            body: JSON.stringify({ direction: btn.dataset.dir || "up" }),
          });
          await loadState();
        } catch (err) {
          toast("调序失败：" + err.message);
        }
      };
    });

    // Drag-and-drop reordering for pending queue items within the same session group
    let draggedQId = null;
    let draggedQGroup = null;
    const clearDropIndicators = () => {
      container.querySelectorAll(".queue-item.drop-before, .queue-item.drop-after").forEach((el) => {
        el.classList.remove("drop-before", "drop-after");
      });
    };
    container.querySelectorAll("[data-q-drag-id]").forEach((row) => {
      row.addEventListener("dragstart", (e) => {
        if (e.target && e.target.closest("button, details, textarea, input")) {
          e.preventDefault();
          return;
        }
        draggedQId = row.dataset.qDragId;
        draggedQGroup = row.dataset.qDragGroup;
        queueDragActive = true;
        row.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", draggedQId);
        }
      });
      row.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        draggedQId = null;
        draggedQGroup = null;
        queueDragActive = false;
        clearDropIndicators();
        if (queueRenderDeferredWhileInteracting) {
          queueRenderDeferredWhileInteracting = false;
          renderQueue(false);
        }
      });
      row.addEventListener("dragover", (e) => {
        if (!draggedQId || draggedQGroup !== row.dataset.qDragGroup || draggedQId === row.dataset.qDragId) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        clearDropIndicators();
        const rect = row.getBoundingClientRect();
        const placeAfter = (e.clientY - rect.top) > rect.height / 2;
        row.classList.add(placeAfter ? "drop-after" : "drop-before");
      });
      row.addEventListener("dragleave", () => {
        row.classList.remove("drop-before", "drop-after");
      });
      row.addEventListener("drop", async (e) => {
        if (!draggedQId || draggedQGroup !== row.dataset.qDragGroup || draggedQId === row.dataset.qDragId) return;
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const placeAfter = (e.clientY - rect.top) > rect.height / 2;
        const targetId = row.dataset.qDragId;
        const srcId = draggedQId;
        const grp = draggedQGroup;
        clearDropIndicators();
        const groupRows = Array.from(container.querySelectorAll('[data-q-drag-group="' + CSS.escape(grp) + '"]'));
        const ids = groupRows.map((el) => el.dataset.qDragId).filter(Boolean);
        const fromIdx = ids.indexOf(srcId);
        if (fromIdx < 0) return;
        ids.splice(fromIdx, 1);
        let toIdx = ids.indexOf(targetId);
        if (toIdx < 0) return;
        if (placeAfter) toIdx += 1;
        ids.splice(toIdx, 0, srcId);
        queueDragActive = false;
        // Optimistically update local sort_order so UI reflects new order immediately without snap-back
        if (Array.isArray(state.queue)) {
          ids.forEach((qid, idx) => {
            const hit = state.queue.find((x) => x && x.id === qid);
            if (hit) hit.sort_order = (idx + 1) * 10;
          });
          renderQueue(true);
        }
        try {
          await api("/api/cooperation/queue/reorder", {
            method: "POST",
            body: JSON.stringify({ ordered_ids: ids }),
          });
          await loadQueueOnly();
        } catch (err) {
          toast("拖动调序失败：" + err.message);
          await loadQueueOnly();
        }
      });
    });
    container.querySelectorAll("[data-q-edit]").forEach((btn) => {
      btn.onclick = () => openInlineEditor(btn.dataset.qEdit);
    });
    container.querySelectorAll("[data-q-cancel]").forEach((btn) => {
      btn.onclick = () => {
        editingQueueItemId = null;
        editingQueueDraft = null;
        renderQueue(true);
        if (autoDrainEnabled) autoDrainStep();
      };
    });
    const saveInlineEdit = async (id) => {
      const ta = container.querySelector('[data-q-edit-input="' + CSS.escape(id) + '"]');
      const nextText = (ta?.value || "").trim();
      const hasDraft = editingQueueDraft && editingQueueDraft.id === id;
      const keepIndices = hasDraft ? editingQueueDraft.existingImages.map((im) => im.index) : undefined;
      const addedImages = hasDraft ? editingQueueDraft.newImages.map((im) => ({ base64: im.base64, name: im.name })) : [];
      const keepFileIndices = hasDraft ? (editingQueueDraft.existingFiles || []).map((f) => f.index) : undefined;
      const addedFiles = hasDraft ? (editingQueueDraft.newFiles || []).map((f) => ({ name: f.name, text: f.text })) : [];
      const totalImgs = hasDraft ? (keepIndices.length + addedImages.length) : 0;
      const totalFiles = hasDraft ? (keepFileIndices.length + addedFiles.length) : 0;
      if (!nextText && totalImgs === 0 && totalFiles === 0) return toast("内容、图片和附件不能同时为空");
      try {
        const body = { content: nextText, updated_by: "User" };
        const origItem = items.find((x) => x.id === id);
        let sessionChanged = false;
        if (hasDraft) {
          body.keep_image_indices = keepIndices;
          body.images = addedImages;
          body.keep_attachment_indices = keepFileIndices;
          body.attachments = addedFiles;
          if (editingQueueDraft.targetSession) {
            const ts = editingQueueDraft.targetSession;
            sessionChanged = (ts.session_key || "sess_default") !== (origItem?.session_key || "sess_default");
            body.session_key = ts.session_key || "sess_default";
            body.session_title = ts.session_title || "默认会话";
            body.gemini_conv_id = ts.gemini_conv_id || "";
            if (sessionChanged) body.append_to_tail = true;
          }
        }
        await api("/api/cooperation/queue/" + encodeURIComponent(id), {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        editingQueueItemId = null;
        editingQueueDraft = null;
        toast(sessionChanged ? ("已保存并移至「" + body.session_title + "」队列") : "已更新排队内容（顺序不变）");
        await loadState();
        if (autoDrainEnabled) autoDrainStep();
      } catch (err) {
        toast("保存失败：" + err.message);
      }
    };
    container.querySelectorAll("[data-q-save]").forEach((btn) => {
      btn.onclick = () => saveInlineEdit(btn.dataset.qSave);
    });
    container.querySelectorAll("[data-q-move-sess]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const item = items.find((x) => x.id === btn.dataset.qMoveSess);
        if (item) openQueueItemSessionPicker(item, btn);
      };
    });
    container.querySelectorAll("[data-q-edit-sess]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const item = items.find((x) => x.id === btn.dataset.qEditSess);
        if (!item) return;
        openQueueItemSessionPicker(item, btn, (chosen) => {
          if (editingQueueDraft && editingQueueDraft.id === item.id) {
            editingQueueDraft.targetSession = {
              session_key: chosen.session_key,
              session_title: chosen.session_title,
              gemini_conv_id: chosen.gemini_conv_id || "",
            };
            btn.textContent = "⇄ " + chosen.session_title;
          }
        });
      };
    });
    container.querySelectorAll("[data-q-unblock-gate]").forEach((btn) => {
      btn.onclick = async () => {
        const qId = btn.dataset.qUnblockGate;
        if (!qId) return;
        btn.disabled = true;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(qId), {
            method: "PATCH",
            body: JSON.stringify({ verify_status: "dismissed", updated_by: "User" }),
          });
          toast("✓ 已继续发送，本会话队列恢复自动发送");
          await loadState();
          if (!autoDrainEnabled) startAutoDrainLoop();
        } catch (err) {
          toast("继续发送失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-edit-add-img]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.qEditAddImg;
        const fileIn = container.querySelector('[data-q-edit-file="' + CSS.escape(id) + '"]');
        if (fileIn) fileIn.click();
      };
    });
    container.querySelectorAll("[data-q-edit-file]").forEach((fileIn) => {
      fileIn.onchange = () => {
        const id = fileIn.dataset.qEditFile;
        const files = Array.from(fileIn.files || []);
        for (const f of files) appendInlineEditFileAttachment(id, f);
        fileIn.value = "";
      };
    });
    container.querySelectorAll("[data-q-edit-box]").forEach((box) => {
      const id = box.dataset.qEditBox;
      box.addEventListener("dragover", (e) => {
        e.preventDefault();
        box.classList.add("drag-over");
      });
      box.addEventListener("dragleave", () => {
        box.classList.remove("drag-over");
      });
      box.addEventListener("drop", (e) => {
        e.preventDefault();
        box.classList.remove("drag-over");
        const files = Array.from(e.dataTransfer?.files || []);
        for (const f of files) appendInlineEditFileAttachment(id, f);
      });
    });
    container.querySelectorAll("[data-q-edit-input]").forEach((ta) => {
      const id = ta.dataset.qEditInput;
      ta.addEventListener("paste", (e) => {
        handleRichComposerPaste(e, {
          inputEl: ta,
          onImageFile: (f) => appendInlineEditImageFile(id, f),
          onImageDataUrl: (url, name) => appendInlineEditImageDataUrl(id, url, name),
          onOtherFile: (f) => appendInlineEditFileAttachment(id, f),
        });
      });
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          editingQueueItemId = null;
          editingQueueDraft = null;
          renderQueue(true);
          if (autoDrainEnabled) autoDrainStep();
        } else if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          e.stopPropagation();
          saveInlineEdit(id);
        }
      });
    });
    container.querySelectorAll("[data-q-toggle]").forEach((btn) => {
      btn.onclick = async () => {
        const item = items.find((x) => x.id === btn.dataset.qToggle);
        if (!item) return;
        const nextStatus = item.status === "done" || item.status === "sent" ? "pending" : "done";
        await api("/api/cooperation/queue/" + encodeURIComponent(item.id), {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus, updated_by: "User" }),
        });
        loadState();
      };
    });
    container.querySelectorAll("[data-q-retry-deliver]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const qId = btn.dataset.qRetryDeliver;
        if (!qId) return;
        btn.disabled = true;
        try {
          const r = await api("/api/cooperation/queue/" + encodeURIComponent(qId) + "/retry-deliver", {
            method: "POST",
            body: JSON.stringify({}),
          });
          if (r?.delivery?.delivered) {
            toast("✓ 已重新投递到 Gemini.app（新开会话）");
          } else {
            toast(r?.delivery?.error || "重新投递未完成，任务已保留在队列中");
          }
          await loadQueueOnly();
        } catch (err) {
          toast("重新投递失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-pause]").forEach((btn) => {
      btn.onclick = async () => {
        const qId = btn.dataset.qPause;
        const item = items.find((x) => x.id === qId);
        if (!item) return;
        const nextPaused = !Boolean(item.is_paused);
        btn.disabled = true;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(item.id), {
            method: "PATCH",
            body: JSON.stringify({ is_paused: nextPaused, updated_by: "User" }),
          });
          toast(nextPaused ? "⏸ 已暂停此条及后续消息发送" : "▶ 已取消暂停，恢复队列发送");
          await loadQueueOnly();
          if (!nextPaused) {
            if (!autoDrainEnabled) startAutoDrainLoop();
            else autoDrainStep();
          }
        } catch (err) {
          toast("更新暂停状态失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-switch-ch]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const item = items.find((x) => x.id === btn.dataset.qSwitchCh);
        if (!item) return;
        const toWeb = !isWebQueueItem(item);
        const sKey = item.session_key || "sess_default";
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(item.id), {
            method: "PATCH",
            body: JSON.stringify({
              target_channel: toWeb ? "web" : "app",
              updated_by: "User",
            }),
          });
          const newSt = getOrCreateDrainState(sKey);
          newSt.waitReason = "";
          newSt.nextCheckAt = 0;
          toast(toWeb ? "✓ 已切换此条为「Gemini 网页版」发送" : "✓ 已切换此条为「Gemini.app」发送");
          await loadState();
          if (!item.is_paused) {
            if (!autoDrainEnabled) startAutoDrainLoop();
            else autoDrainStep();
          }
        } catch (err) {
          toast("切换发送端失败：" + (err?.message || err));
        }
      };
    });
    container.querySelectorAll("[data-q-send-now]").forEach((btn) => {
      btn.onclick = async () => {
        const qId = btn.dataset.qSendNow;
        const item = items.find((x) => x.id === qId);
        if (!item) return;
        const sKey = item.session_key || "sess_default";
        if (item.is_paused) {
          toast("该消息已暂停，请先取消暂停后再发送");
          return;
        }
        btn.disabled = true;
        // Web-bound pending item: enforce Web green-light and send via Chrome extension (never wake Gemini.app)
        if (isWebQueueItem(item)) {
          try {
            await dispatchPendingItemToWeb(item, { interactive: true });
          } finally {
            btn.disabled = false;
          }
          return;
        }
        // Gemini.app-bound pending item: enforce App green-light (never force-launch closed Gemini.app)
        if (!currentGeminiSession.hasActiveWindow && openGeminiSessions.size === 0) {
          const liveCheck = await getDispatchBusyState({ includeSidebar: false }).catch(() => null);
          if (!liveCheck?.hasActiveWindow) {
            btn.disabled = false;
            toast("⚠ 未检测到已打开的 Gemini.app 窗口，请先打开 Gemini.app（或切到「网页版」）后再发送");
            return;
          }
        }
        const isDefaultFallback = sKey === "sess_default";
        const isNewChatTarget = sKey === "sess_new" || sKey.startsWith("sess_new_");
        const meta = isNewChatTarget ? null : findConversationMetaForSession(sKey, item.session_title);
        const canSilent = !item.has_image && !detectLeadingMention(item.content || "");
        try {
          let res = await sendPayloadToGemini({
            id: item.id,
            auto_send: true,
            createNewChat: isNewChatTarget,
            targetSessionKey: (isDefaultFallback || isNewChatTarget) ? "" : sKey,
            targetSessionTitle: isNewChatTarget ? "" : (item.session_title || meta?.title || ""),
            targetConvId: isNewChatTarget ? "" : (item.gemini_conv_id || meta?.gemini_conv_id || ""),
            checkBusyAfterSwitch: !isNewChatTarget,
            silentBackground: canSilent,
          });
          if (isNewChatTarget && canSilent && res && res.background_deferred) {
            res = await sendPayloadToGemini({
              id: item.id,
              auto_send: true,
              createNewChat: true,
              targetSessionKey: "",
              targetSessionTitle: "",
              targetConvId: "",
              checkBusyAfterSwitch: false,
              silentBackground: false,
            });
          }
          const st = getOrCreateDrainState(sKey);
          if (res && res.pasted) {
            lastDispatchedSessionKey = sKey;
            st.lastSentAt = Date.now();
            st.lastSentContent = String(item.content || "").trim().slice(0, 240);
            st.seenBusyAfterSend = false;
            st.consecutiveIdle = 0;
            st.nextCheckAt = 0;
            st.targetBusyCount = 0;
            st.waitReason = "";
            toast(isNewChatTarget ? "✓ 已新建会话并发送" : ("✓ 已发送「" + (item.session_title || "目标会话") + "」"));
          } else if (res && res.ambiguous) {
            toast("发送结果待确认，已保留为处理中防重复");
          } else if (res && res.composer_has_text) {
            toast("Gemini 输入框里已有未发送的文字，请先在 Gemini 里清空或直接按回车发出，再点「立即发」");
          } else {
            toast(res?.hint || "目标会话正忙或暂未就绪，已保留在队列");
          }
          await loadQueueOnly();
          if (!autoDrainEnabled) startAutoDrainLoop();
        } catch (err) {
          toast("立即发送失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-requeue]").forEach((btn) => {
      btn.onclick = async () => {
        const qId = btn.dataset.qRequeue;
        if (!qId) return;
        const origItem = items.find((x) => x.id === qId);
        btn.disabled = true;
        try {
          const patchBody = {
            status: "pending",
            is_paused: false,
            scheduled_at: "",
            schedule_status: "",
            failure_reason: "",
            updated_by: "User",
          };
          // Preserve original queue order when resuming a stuck in_progress item; append cleanly to tail when requeuing from 已完成.
          if (!origItem || origItem.status !== "in_progress") {
            patchBody.append_to_tail = true;
          }
          await api("/api/cooperation/queue/" + encodeURIComponent(qId), {
            method: "PATCH",
            body: JSON.stringify(patchBody),
          });
          const hadCleanedAttachments = (origItem?.attachments || []).some((a) => a.cleaned);
          toast(
            origItem?.status === "in_progress"
              ? "已恢复待发并保留原顺序"
              : hadCleanedAttachments
                ? "已重回队列（注：原文本附件已在首次发送后清理，如需附带请点编辑重新添加）"
                : "已重新放回待发队列",
          );
          await loadState();
          if (!autoDrainEnabled) startAutoDrainLoop();
        } catch (err) {
          toast("重回队列失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-sched-resched]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const details = btn.closest("details.more-menu");
        if (details) details.open = false;
        const item = items.find((x) => x.id === btn.dataset.qSchedResched);
        if (item) openRescheduleDialog(item);
      };
    });
    container.querySelectorAll("[data-q-sched-unsched]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const details = btn.closest("details.more-menu");
        if (details) details.open = false;
        btn.disabled = true;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qSchedUnsched) + "/schedule-action", {
            method: "POST",
            body: JSON.stringify({ action: "unschedule" }),
          });
          toast("已取消定时，已转回普通排队");
          await loadState();
          refreshScheduleStatusSummary();
        } catch (err) {
          toast("取消定时失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-sched-pause]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qSchedPause) + "/schedule-action", {
            method: "POST",
            body: JSON.stringify({ action: "pause" }),
          });
          toast("⏸ 已暂停定时任务");
          await loadState();
        } catch (err) {
          toast("暂停失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-sched-resume]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qSchedResume) + "/schedule-action", {
            method: "POST",
            body: JSON.stringify({ action: "resume" }),
          });
          toast("✓ 已恢复定时任务");
          await loadState();
        } catch (err) {
          toast("恢复失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-sched-cancel]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qSchedCancel) + "/schedule-action", {
            method: "POST",
            body: JSON.stringify({ action: "cancel" }),
          });
          toast("已取消该定时任务");
          await loadState();
          refreshScheduleStatusSummary();
        } catch (err) {
          toast("取消失败：" + (err?.message || err));
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll("[data-q-sched-retry]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        try {
          const r = await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qSchedRetry) + "/schedule-action", {
            method: "POST",
            body: JSON.stringify({ action: "retry" }),
          });
          if (r?.ok) toast("✓ 手动重试已发送");
          else toast("⚠ 手动重试失败：" + (r?.error || "请检查 Gemini 状态"));
          await loadState();
        } catch (err) {
          toast("手动重试失败：" + (err?.message || err));
        } finally {
          btn.disabled = false;
        }
      };
    });

    container.querySelectorAll("[data-q-del]").forEach((btn) => {
      btn.onclick = async () => {
        if (editingQueueItemId === btn.dataset.qDel) {
          editingQueueItemId = null;
          editingQueueDraft = null;
        }
        await api("/api/cooperation/queue/" + encodeURIComponent(btn.dataset.qDel), { method: "DELETE" });
        loadState();
      };
    });

    if (!_staleInProgressNotified) {
      const staleInProg = items.find((x) =>
        x.status === "in_progress" &&
        !String(x.id || "").startsWith("opt_") &&
        (Date.now() - (Date.parse(x.updated_at || "") || 0)) > 60000
      );
      if (staleInProg) {
        _staleInProgressNotified = true;
        toast("⚠ 队列中有上次遗留的待确认消息，请点「重发」或「已发放行」恢复该会话发送");
      }
    }
    if (items.some((x) => x.status === "pending" && !x.scheduled_at) && !autoDrainEnabled) {
      startAutoDrainLoop();
    }
  }

  // Keep scheduled countdown labels fresh every 15s when queue tab is visible
  setInterval(() => {
    if (document.hidden || !document.getElementById("view-queue")?.classList.contains("active")) return;
    document.querySelectorAll("[data-sched-countdown]").forEach((el) => {
      const iso = el.getAttribute("data-sched-countdown");
      if (iso) el.textContent = formatCountdownDisplay(iso);
    });
  }, 15000);

  let autoDrainTimer = null;
  let autoDrainRunning = false;
  let autoDrainEnabled = false;
  let autoDrainTurboMode = false;
  let lastDispatchedSessionKey = "";
  let lastFocusedSessionChangeAt = 0;
  let lastSidebarScanAt = 0;
  let cachedSidebarConversations = [];

  async function autoDrainStep() {
    if (!autoDrainEnabled || autoDrainRunning || isSubmittingQueue) return;
    autoDrainRunning = true;
    autoDrainTurboMode = false;
    try {
      const pendingItems = (state.queue || []).filter((x) => x.status === "pending" && !x.scheduled_at);
      const autoVerifyOn = window.__QUEUE_AUTOMATION_SETTINGS__?.auto_enabled !== false;
      const verifyPendingItems = autoVerifyOn
        ? (state.queue || []).filter((x) => x.status === "sent" && x.verify_cmd && x.verify_status === "pending")
        : [];
      if (!pendingItems.length && !verifyPendingItems.length) {
        autoDrainEnabled = false;
        if (autoDrainTimer) { clearTimeout(autoDrainTimer); autoDrainTimer = null; }
        return;
      }
      // If any pending item is bound to a non-focused session, read visible sidebar
      // status at most once every 3s (never hammering Gemini's AX IPC twice per second!).
      const curKnownKey = currentGeminiSession.key || "";
      const hasCrossSessionPending = [...pendingItems, ...verifyPendingItems].some((x) => {
        const k = x.session_key || "sess_default";
        return k !== "sess_default" && (!curKnownKey || k !== curKnownKey);
      });
      const shouldRefreshSidebar = hasCrossSessionPending && (Date.now() - lastSidebarScanAt >= 3000 || cachedSidebarConversations.length === 0);
      const busy = await getDispatchBusyState({ includeSidebar: shouldRefreshSidebar });
      if (busy.trusted === false || busy.nativeReason === "paste_in_flight") return;
      if (shouldRefreshSidebar && Array.isArray(busy.sidebarConversations)) {
        lastSidebarScanAt = Date.now();
        cachedSidebarConversations = busy.sidebarConversations;
      }

      const sidebarByConvId = new Map();
      const sidebarByKey = new Map();
      const sidebarList = (Array.isArray(busy.sidebarConversations) && busy.sidebarConversations.length)
        ? busy.sidebarConversations
        : cachedSidebarConversations;
      for (const sc of sidebarList) {
        if (sc?.conv_id) sidebarByConvId.set(sc.conv_id, sc);
        if (sc?.session_key) sidebarByKey.set(sc.session_key, sc);
      }

      const openMap = new Map();
      const openList = Array.isArray(busy.sessions) && busy.sessions.length
        ? [...busy.sessions].sort((a, b) => Number(Boolean(b.is_focused)) - Number(Boolean(a.is_focused)))
        : (busy.sessionKey ? [{ session_key: busy.sessionKey, session_title: busy.sessionTitle, busy: busy.geminiBusy, is_focused: true }] : []);
      for (const s of openList) {
        if (s.session_key) openMap.set(s.session_key, s);
      }

      // Group pending items by session_key; prioritize currently open windows first, then background bound sessions
      const sessionKeys = [];
      const seenKeys = new Set();
      for (const s of openList) {
        if (s.session_key && pendingItems.some((x) => (x.session_key || "sess_default") === s.session_key)) {
          sessionKeys.push(s.session_key);
          seenKeys.add(s.session_key);
        }
      }
      for (const item of [...pendingItems, ...verifyPendingItems]) {
        const k = item.session_key || "sess_default";
        if (!seenKeys.has(k)) {
          seenKeys.add(k);
          sessionKeys.push(k);
        }
      }
      // Fair round-robin: when multiple sessions have pending items, rotate the
      // most recently dispatched session to the back so one session's long queue
      // never starves other idle sessions.
      if (lastDispatchedSessionKey && sessionKeys.length > 1) {
        const prevIdx = sessionKeys.indexOf(lastDispatchedSessionKey);
        if (prevIdx >= 0 && prevIdx < sessionKeys.length - 1) {
          sessionKeys.splice(prevIdx, 1);
          sessionKeys.push(lastDispatchedSessionKey);
        }
      }

      const now = Date.now();
      for (const sKey of sessionKeys) {
        const matching = pendingItems
          .filter((x) => (x.session_key || "sess_default") === sKey)
          .slice()
          .sort((a, b) => ((Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)) || ((Date.parse(a?.created_at || "") || 0) - (Date.parse(b?.created_at || "") || 0)));
        const matchingVerify = verifyPendingItems.filter((x) => (x.session_key || "sess_default") === sKey);
        if (!matching.length && !matchingVerify.length) continue;
        if (matching.length && matching[0].is_paused) continue;
        if (__gcComposerState.shouldBlockSessionDispatchForEdit(queueEditState, sKey, matching)) continue;

        const st = getOrCreateDrainState(sKey);
        if (st.nextCheckAt && now < st.nextCheckAt) continue;

        // Web-bound queue group: never wake Gemini.app; only dispatch when Web extension & tab are green AND idle
        if (matching.length && isWebQueueItem(matching[0])) {
          if (matching[0].is_paused) {
            st.waitReason = "";
            continue;
          }
          const webOut = await dispatchPendingItemToWeb(matching[0], { interactive: false });
          if (webOut.ok) {
            st.waitReason = "";
            st.nextCheckAt = Date.now() + 2500;
          } else if (webOut.busy) {
            st.waitReason = "Gemini 网页版正在回复，完成后自动发送";
            st.nextCheckAt = Date.now() + 1500;
          } else {
            st.waitReason = "等待打开 Gemini 网页版标签页";
            st.nextCheckAt = Date.now() + 3000;
          }
          continue;
        }

        // Gemini.app-bound queue group: require an open Gemini.app window (green light) before auto-dispatching
        if (!busy.hasActiveWindow && !matchingVerify.length) {
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          st.waitReason = "等待打开 Gemini.app 窗口";
          continue;
        }

        const localRunningForSession = (state.queue || []).some(
          (x) => x.status === "in_progress" && (x.session_key || "sess_default") === sKey,
        );
        const openSess = openMap.get(sKey);
        const isDefaultFallback = sKey === "sess_default";
        const isNewChatTarget = sKey === "sess_new" || sKey.startsWith("sess_new_");
        const focusedSess = openList.find((s) => s.is_focused) || openList[0] || null;
        const isBlankNewChat = (title) => isNonRealSessionTitle(title);

        // Queue dispatch is decoupled from the session the user is viewing:
        // a bound session B may auto-send while the user stays in session A.
        // The native bridge switches Gemini.app to B (verifying the switch and
        // re-checking busy state there), sends, then we switch back to A.
        // Guardrails so this never fights the user or manual confirmation:
        //  - only when EVERY open session is idle: nothing generating, no
        //    approval/Verify-Gate card awaiting a human, no unsent text in
        //    any composer (the user may be typing in A);
        //  - only via the native bridge (the browser/clipboard fallback cannot
        //    switch sessions, so sending B's item there could misdeliver);
        //  - global idle must be stable for ~1.2s before we switch away.
        const hasNativeBridge = Boolean(window.webkit?.messageHandlers?.pasteToGemini);
        const isCrossSession = !isDefaultFallback && !isNewChatTarget && !(openSess && openSess.is_focused);
        if ((isCrossSession || isNewChatTarget) && !matchingVerify.length && (!hasNativeBridge || !busy.running || !busy.hasActiveWindow)) {
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          continue;
        }
        // For floating sess_default items, never hijack a freshly opened blank New Chat!
        if (isDefaultFallback && (!focusedSess || isBlankNewChat(focusedSess.session_title))) {
          st.consecutiveIdle = 0;
          continue;
        }

        // Per-session independence + zero-jump background status detection:
        // 1) Read background target status directly from Gemini's sidebar AXDescription
        //    (正在生成 / 需要注意 / 准备就绪) WITHOUT ever switching Gemini to it!
        // 2) Never yank Gemini away while the user is actively viewing another page
        //    that cannot be cleanly restored (e.g. New Chat / unsaved page), just
        //    switched pages (<3s), or is watching the current page generate.
        //    Note: unsent draft text in the currently focused session only blocks
        //    sends targeting that same session (via openSess?.composer_has_text),
        //    never cross-session or new-chat dispatches.
        const focusedApproval = Boolean((isCrossSession || isNewChatTarget) && focusedSess?.awaiting_approval);
        const focusedFrontmostBusy = Boolean(((isCrossSession && busy.geminiFrontmost) || isNewChatTarget) && focusedSess?.busy);
        const firstTarget = matching[0] || matchingVerify[0] || null;
        const firstMeta = firstTarget ? findConversationMetaForSession(sKey, firstTarget.session_title) : null;
        const firstConvId = firstTarget?.gemini_conv_id || firstMeta?.gemini_conv_id || "";
        const sidebarInfo = isCrossSession
          ? ((firstConvId ? sidebarByConvId.get(firstConvId) : null) || sidebarByKey.get(sKey) || null)
          : null;
        const sidebarBusy = Boolean(sidebarInfo?.busy || sidebarInfo?.awaiting_approval);
        if (localRunningForSession || openSess?.busy || openSess?.awaiting_approval || openSess?.composer_has_text || sidebarBusy || focusedApproval || focusedFrontmostBusy) {
          if (openSess?.busy || openSess?.awaiting_approval || sidebarBusy || focusedApproval) {
            st.seenBusyAfterSend = true;
            // Turbo-watch at 90ms only when the focused session itself is actively streaming
            if (openSess?.busy && !openSess?.awaiting_approval && !openList.some((x) => x.awaiting_approval)) {
              autoDrainTurboMode = true;
            }
          }
          st.waitReason = sidebarBusy
            ? "目标会话正在回复或等待确认，完成后自动发送"
            : focusedApproval
              ? "当前会话有待确认卡片，暂不切换"
              : "";
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          continue;
        }

        if (st.lastSentAt > 0) {
          const elapsed = now - st.lastSentAt;
          if (!st.seenBusyAfterSend && elapsed < 2200) {
            autoDrainTurboMode = true;
            continue;
          }
          if (elapsed < 220) {
            autoDrainTurboMode = true;
            continue;
          }
        }
        st.consecutiveIdle += 1;
        // 1 quick 90ms re-check after busy->idle transition confirms no approval card popped up (~10x faster than 1200ms!)
        if (st.lastSentAt > 0 && st.consecutiveIdle < 2) {
          autoDrainTurboMode = true;
          continue;
        }
        // Boundary trigger: reply finished & session became idle -> evaluate continuation
        if (st.seenBusyAfterSend && st.consecutiveIdle === 2) {
          window.__COOPERATION_OPS__?.evaluateSessionBoundary?.({
            trigger: "reply_idle",
            target: {
              session_key: sKey,
              session_title: openSess?.session_title || firstTarget?.session_title || "",
              gemini_conv_id: firstConvId || "",
            },
          });
        }

        // Verify Gate self-healing: generation for a sent item has ended
        // (session idle here) -> run its verify_cmd locally before sending
        // anything else to this session. Failure does NOT enqueue a new item;
        // instead, we silently send retry_prompt in-place to the same session
        // and re-arm verify_status="pending" for the next idle check.
        if (matchingVerify.length && !st.verifying) {
          const vItem = matchingVerify[0];
          const sentAgeMs = Date.now() - (Date.parse(vItem.updated_at || "") || 0);
          if (!st.seenBusyAfterSend && sentAgeMs < 30000) {
            autoDrainTurboMode = true;
            continue;
          }
          st.verifying = true;
          try {
            const vRes = await api("/api/cooperation/verify-gate/run", {
              method: "POST",
              body: JSON.stringify({ session_key: sKey, queue_item_id: vItem.id, auto: true }),
            });
            if (vRes.action === "retry" && vRes.retry_prompt) {
              const vMeta = findConversationMetaForSession(sKey, vItem.session_title);
              const sendRes = await sendPayloadToGemini({
                text: vRes.retry_prompt,
                auto_send: true,
                targetSessionKey: sKey === "sess_default" ? "" : sKey,
                targetSessionTitle: vItem.session_title || vMeta?.title || "",
                targetConvId: vItem.gemini_conv_id || vMeta?.gemini_conv_id || "",
                checkBusyAfterSwitch: true,
                silentBackground: true,
              });
              if (sendRes && sendRes.pasted) {
                await api("/api/cooperation/queue/" + encodeURIComponent(vItem.id), {
                  method: "PATCH",
                  body: JSON.stringify({ verify_status: "pending" }),
                }).catch(() => {});
                lastDispatchedSessionKey = sKey;
                st.lastSentAt = Date.now();
                toast("自动校验未通过，已在当前会话发起第 " + vRes.retry_count + "/" + vRes.max_retries + " 次自动修复");
              } else {
                toast("自动校验未通过，自动续发修复未成功，请查看报错");
              }
            } else if (!vRes.passed) {
              toast("自动修复已达上限，请查看报错");
            }
          } catch (err) {
            toast("后台自动校验失败：" + err.message);
          } finally {
            st.verifying = false;
            st.seenBusyAfterSend = false;
            st.consecutiveIdle = 0;
          }
          await loadQueueOnly();
          break;
        }
        if (!matching.length) continue;
        const target = matching[0];
        if (target.is_paused) {
          st.waitReason = "";
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          continue;
        }
        const meta = findConversationMetaForSession(sKey, target.session_title);
        if (isCrossSession) {
          // NEVER visibly yank Gemini.app away from Session A while the user is actively reading Gemini.app!
          // Cross-session silent dispatch runs invisibly once the user is outside Gemini.app (or switches to B).
          if (busy.geminiFrontmost) {
            st.waitReason = "等待切回 Gemini 发送——你正在看其他会话，先不打扰；切回这个会话会自动发，点「立即发」可现在发";
            st.crossIdleSince = 0;
            continue;
          }
          const targetTitle = target.session_title || meta?.title || "";
          const targetConvId = target.gemini_conv_id || meta?.gemini_conv_id || "";
          if (!targetConvId && isBlankNewChat(targetTitle)) {
            // Nothing reliable to switch to; wait instead of risking misdelivery.
            st.nextCheckAt = now + 30000;
            continue;
          }
          // In Gemini.app's sidebar, idle conversations may have NO status suffix (status_known: false),
          // whereas busy/attention ones carry explicit suffixes (正在生成 / 需要注意, already filtered above).
          // Only require explicit status_known when the target is not visible in sidebar or previously reported busy.
          const targetVisibleNotBusy = Boolean(sidebarInfo && !sidebarInfo.busy && !sidebarInfo.awaiting_approval);
          const targetConfirmedIdle = Boolean(
            targetVisibleNotBusy && (sidebarInfo.status_known || (st.targetBusyCount || 0) === 0),
          );
          if (!targetConfirmedIdle && st.targetBusyCount > 0) {
            st.crossIdleSince = 0;
            continue;
          }
          // Restorability guard: never switch away from a blank New Chat; when sidebar is visible,
          // also verify the user's viewed session is in the sidebar so we can reliably switch back.
          const backMetaCheck = focusedSess ? findConversationMetaForSession(focusedSess.session_key, focusedSess.session_title) : null;
          const focusedInSidebar = Boolean(
            sidebarByKey.size === 0 ||
            (focusedSess && (
              (backMetaCheck?.gemini_conv_id && sidebarByConvId.has(backMetaCheck.gemini_conv_id)) ||
              (focusedSess.session_key && sidebarByKey.has(focusedSess.session_key))
            )),
          );
          const canRestoreFocused = Boolean(
            focusedSess && !isBlankNewChat(focusedSess.session_title) && focusedInSidebar,
          );
          if (!canRestoreFocused) {
            st.waitReason = "等待切回 Gemini 发送——当前停在新对话页；点「立即发」可现在发";
            st.crossIdleSince = 0;
            continue;
          }
          // User-switch settle guard: never snap Gemini back right after the user switched pages!
          if (lastFocusedSessionChangeAt && (now - lastFocusedSessionChangeAt) < 800) {
            st.crossIdleSince = 0;
            continue;
          }
          if (!st.crossIdleSince) st.crossIdleSince = now;
          if (now - st.crossIdleSince < 400) continue;
        }
        // Images / @mention need a brief foreground paste into Gemini.app:
        // - If user is typing/holding a key/using IME in Cooperation panel (localIdleSec < 2.5 or composing),
        //   OR active in another app (!geminiFrontmost && userIdleSeconds < 2.5) -> wait quietly without
        //   stealing focus; once idle >= 2.5s, flash-send & restore the previous app/panel.
        const needsForegroundMedia = Boolean(target.has_image || detectLeadingMention(target.content || ""));
        const localIdleSec = getLocalUserIdleSeconds();
        const effectiveIdleSec = Math.min(busy.userIdleSeconds, localIdleSec);
        const mediaWaitingUserIdle = hasNativeBridge && needsForegroundMedia && (
          localUserComposing ||
          localIdleSec < 2.5 ||
          (!busy.geminiFrontmost && effectiveIdleSec < 2.5)
        );
        if (mediaWaitingUserIdle) {
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          st.nextCheckAt = now + 800;
          const idleHint = "检测到键鼠操作，停手 2.5 秒后自动闪切发图并切回；点「立即发」可现在发";
          if (st.waitReason !== idleHint) {
            st.waitReason = idleHint;
            renderQueue(true);
          }
          continue;
        }
        st.waitReason = "";
        const res = await sendPayloadToGemini({
          id: target.id,
          auto_send: true,
          createNewChat: isNewChatTarget,
          targetSessionKey: (isDefaultFallback || isNewChatTarget) ? "" : sKey,
          targetSessionTitle: isNewChatTarget ? "" : (target.session_title || meta?.title || ""),
          targetConvId: isNewChatTarget ? "" : (target.gemini_conv_id || meta?.gemini_conv_id || ""),
          checkBusyAfterSwitch: !isNewChatTarget,
          silentBackground: true,
          allowMediaAutoActivate: needsForegroundMedia,
          clientIdleSeconds: localIdleSec,
          clientComposing: localUserComposing,
        });
        // After a cross-session attempt, return Gemini.app to the session the
        // user was viewing (A) and VERIFY the switch back succeeded so we never trap them in B.
        const restoreViewedSession = async () => {
          if (!isCrossSession || !focusedSess || focusedSess.session_key === sKey) return;
          if (isBlankNewChat(focusedSess.session_title)) return;
          const backMeta = findConversationMetaForSession(focusedSess.session_key, focusedSess.session_title);
          const back = await callNativeSwitchConversation({
            targetSessionKey: focusedSess.session_key,
            targetSessionTitle: focusedSess.session_title,
            targetConvId: backMeta?.gemini_conv_id || "",
            silentBackground: true,
            verifyAfterSwitch: true,
          });
          if (!back?.switched) {
            toast("已发送到「" + (target.session_title || "目标会话") + "」，但未能自动切回「" + focusedSess.session_title + "」");
          }
        };
        if (res && res.pasted) {
          lastDispatchedSessionKey = sKey;
          st.lastSentAt = Date.now();
          st.lastSentContent = String(target.content || "").trim().slice(0, 240);
          st.lastSentItemId = target.id;
          st.seenBusyAfterSend = false;
          st.consecutiveIdle = 0;
          st.nextCheckAt = 0;
          st.crossIdleSince = 0;
          st.mismatchCount = 0;
          st.targetBusyCount = 0;
          if (isCrossSession) {
            // Let Gemini register the send in B before switching back to A.
            await new Promise((r) => setTimeout(r, 380));
            await restoreViewedSession();
          }
          const remaining = Math.max(0, matching.length - 1);
          const sessLabel = target.session_title ? ("[" + target.session_title + "] ") : "";
          toast(
            remaining > 0
              ? (sessLabel + "已自动发送下一条（本会话剩余 " + remaining + " 条）")
              : (sessLabel + "已自动发送本会话最后一条排队消息"),
          );
          await loadQueueOnly();
          await refreshDispatchStatusIndicator();
          break;
        } else if (res && res.ambiguous) {
          // Native side may still deliver: item stays in_progress (待确认),
          // never auto re-queued, so it cannot be sent twice.
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          toast("发送结果待确认，已保留为处理中防止重复发送，请在 Gemini 会话里核对");
          await loadQueueOnly();
          break;
        } else if (res && res.background_deferred) {
          // Silent background send not possible right now (user actively typing/mousing,
          // or hidden window): wait quietly instead of stealing focus mid-keystroke.
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          st.nextCheckAt = now + (res.waiting_user_idle ? 1200 : 5000);
          const isMediaWait = Boolean(target.has_image || detectLeadingMention(target.content || ""));
          st.waitReason = res.waiting_user_idle
            ? (res.hint || "检测到键鼠操作，停手 2.5 秒后自动闪切发图并切回；点「立即发」可现在发")
            : isMediaWait
              ? "含图片/@提及，需要切到 Gemini 窗口才会自动发；点「立即发」可现在发"
              : (res.hint || "现在还不能在后台自动发；点「立即发」，或切到 Gemini 窗口后会自动发");
          if (!res.waiting_user_idle && st.deferredToastItemId !== target.id) {
            st.deferredToastItemId = target.id;
            toast(st.waitReason);
          }
          renderQueue(true);
          await restoreViewedSession();
        } else if (res && res.target_busy) {
          if (!res.composer_has_text) {
            st.seenBusyAfterSend = true;
          }
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          st.targetBusyCount = (st.targetBusyCount || 0) + 1;
          // Cross-session busy backoff MUST be slow (12s-30s) so we never ping-pong Gemini's active page;
          // same-session busy stays responsive (1.2s-2s) with zero page switches.
          const busyDelay = isCrossSession
            ? Math.min(30000, 12000 * st.targetBusyCount)
            : (res.composer_has_text ? 2000 : 1200);
          st.nextCheckAt = now + busyDelay;
          await restoreViewedSession();
        } else if (res && res.session_mismatch) {
          st.consecutiveIdle = 0;
          st.crossIdleSince = 0;
          st.mismatchCount = (st.mismatchCount || 0) + 1;
          // Escalating backoff: a deleted/renamed target must not make
          // Gemini.app flicker through switch attempts every few seconds.
          st.nextCheckAt = now + Math.min(30000, 3000 * Math.pow(2, st.mismatchCount - 1));
          if (st.mismatchCount === 3) {
            toast("未能切到会话「" + (target.session_title || sKey) + "」，该会话队列已放慢重试；请确认会话仍在 Gemini 侧栏中");
          }
          await restoreViewedSession();
        } else if (isCrossSession) {
          st.crossIdleSince = 0;
          await restoreViewedSession();
        }
      }
    } catch {
      // Keep autoDrainTimer alive on transient errors so no queued item is ever abandoned
    } finally {
      autoDrainRunning = false;
    }
  }

  function scheduleNextAutoDrainTick() {
    if (autoDrainTimer) {
      clearTimeout(autoDrainTimer);
      autoDrainTimer = null;
    }
    if (!autoDrainEnabled) return;
    const delayMs = autoDrainTurboMode ? 120 : 1200;
    autoDrainTimer = setTimeout(async () => {
      autoDrainTimer = null;
      if (!autoDrainEnabled) return;
      if (!isSubmittingQueue) {
        await autoDrainStep();
      }
      scheduleNextAutoDrainTick();
    }, delayMs);
  }

  function startAutoDrainLoop() {
    autoDrainEnabled = true;
    autoDrainTurboMode = true;
    if (autoDrainTimer) {
      clearTimeout(autoDrainTimer);
      autoDrainTimer = null;
    }
    autoDrainTimer = setTimeout(async () => {
      autoDrainTimer = null;
      if (!autoDrainEnabled) return;
      if (!isSubmittingQueue) {
        await autoDrainStep();
      }
      scheduleNextAutoDrainTick();
    }, 30);
  }

  setInterval(() => {
    const qView = document.getElementById("view-queue");
    if (qView && qView.classList.contains("active") && !document.hidden) {
      refreshDispatchStatusIndicator();
    }
  }, 5000);

  function callNativePasteGlobal(opts) {
    return new Promise((resolve) => {
      const reqId = "np_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const imgs = Array.isArray(opts.imagesBase64) ? opts.imagesBase64.filter(Boolean) : [];
      const timeoutMs = imgs.length > 0 ? Math.max(18000, 12000 + imgs.length * 4500) : 12000;
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        if (typeof opts.onLateResult === "function") {
          // Keep listening for up to 90s so if Swift finishes late and actually sent the item,
          // we STILL move it to 「已完成」 instead of leaving it stranded in 「待发送」!
          const lateExpire = setTimeout(() => { nativePasteWaitersGlobal.delete(reqId); }, 90000);
          nativePasteWaitersGlobal.set(reqId, (lateRes) => {
            clearTimeout(lateExpire);
            try { opts.onLateResult(lateRes); } catch {}
          });
        } else {
          nativePasteWaitersGlobal.delete(reqId);
        }
        resolve({ ok: true, copied: false, pasted: false, ambiguous: true, timeout: true, hint: "原生发送超时，结果待确认" });
      }, timeoutMs);
      nativePasteWaitersGlobal.set(reqId, (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      });
      const msg = {
        reqId,
        text: opts.text || "",
        autoSend: Boolean(opts.autoSend),
        checkBusyAfterSwitch: opts.checkBusyAfterSwitch !== false,
        createNewChat: Boolean(opts.createNewChat),
        silentBackground: Boolean(opts.silentBackground),
        allowMediaAutoActivate: Boolean(opts.allowMediaAutoActivate),
        bypassIdleGate: Boolean(opts.bypassIdleGate),
        clientIdleSeconds: typeof opts.clientIdleSeconds === "number" ? opts.clientIdleSeconds : 999,
        clientComposing: Boolean(opts.clientComposing),
      };
      if (imgs.length) {
        msg.imagesBase64 = imgs;
        msg.imageBase64 = imgs[0];
      } else if (opts.imageBase64) {
        msg.imageBase64 = opts.imageBase64;
        msg.imagesBase64 = [opts.imageBase64];
      }
      const detectedMention = detectLeadingMention(msg.text);
      if (detectedMention) {
        msg.leadingMention = detectedMention;
        rememberMention(detectedMention);
      }
      if (opts.targetSessionKey) msg.targetSessionKey = opts.targetSessionKey;
      if (opts.targetSessionTitle) msg.targetSessionTitle = opts.targetSessionTitle;
      if (opts.targetConvId) msg.targetConvId = opts.targetConvId;
      window.webkit.messageHandlers.pasteToGemini.postMessage(msg);
    });
  }

  async function sendPayloadToGemini(payload) {
    const hasNativeBridge = Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.pasteToGemini);
    if (!hasNativeBridge) {
      return api("/api/cooperation/queue/send-to-gemini", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    let textToSend = payload.text || "";
    let imagesToSend = Array.isArray(payload.imagesBase64)
      ? payload.imagesBase64.filter(Boolean)
      : (payload.imageBase64 ? [payload.imageBase64] : []);
    let item = null;
    let claimToken = "";
    if (!textToSend && !imagesToSend.length) {
      const prep = await api("/api/cooperation/queue/send-to-gemini", {
        method: "POST",
        body: JSON.stringify({ ...payload, skip_paste: true }),
      });
      item = prep.item || null;
      if (prep.paused_blocked) {
        return { ok: true, item, paused_blocked: true, paused_self: Boolean(prep.paused_self), copied: false, pasted: false, hint: prep.hint || "该消息或前置消息已暂停" };
      }
      if (prep.already_claimed) return { ok: true, item, already_claimed: true, copied: false, pasted: false };
      claimToken = prep.claim_token || "";
      textToSend = prep.text || "";
      imagesToSend = Array.isArray(prep.images_base64) && prep.images_base64.length
        ? prep.images_base64
        : (prep.image_base64 ? [prep.image_base64] : []);
      if (!textToSend && !imagesToSend.length) return { ok: true, item: null, copied: false, pasted: false };
    }
    let nativeRes;
    if (item && item.id) activeDispatchingIds.add(item.id);
    try {
      nativeRes = await callNativePasteGlobal({
        text: textToSend,
        autoSend: payload.auto_send,
        imagesBase64: imagesToSend,
        targetSessionKey: payload.targetSessionKey || "",
        targetSessionTitle: payload.targetSessionTitle || "",
        targetConvId: payload.targetConvId || "",
        createNewChat: Boolean(payload.createNewChat),
        checkBusyAfterSwitch: payload.checkBusyAfterSwitch !== false,
        silentBackground: Boolean(payload.silentBackground),
        allowMediaAutoActivate: Boolean(payload.allowMediaAutoActivate),
        bypassIdleGate: Boolean(payload.bypassIdleGate),
        clientIdleSeconds: typeof payload.clientIdleSeconds === "number" ? payload.clientIdleSeconds : 999,
        clientComposing: Boolean(payload.clientComposing),
        onLateResult: (item && item.id && claimToken) ? async (lateRes) => {
          if (lateRes && lateRes.pasted) {
            try {
              await api("/api/cooperation/queue/" + encodeURIComponent(item.id) + "/dispatch-result", {
                method: "POST",
                body: JSON.stringify({ claim_token: claimToken, outcome: "sent" }),
              });
              await loadQueueOnly();
              toast("✓ 延迟送达已同步归入「已完成」");
            } catch {}
          }
        } : null,
      });
    } catch (err) {
      if (item && item.id && claimToken) {
        try {
          await api("/api/cooperation/queue/" + encodeURIComponent(item.id) + "/dispatch-result", {
            method: "POST",
            body: JSON.stringify({ claim_token: claimToken, outcome: "release" }),
          });
        } catch {}
      }
      throw err;
    } finally {
      if (item && item.id) activeDispatchingIds.delete(item.id);
    }
    // Settle the atomic claim: confirmed delivery -> sent; explicit
    // not-pasted (busy/mismatch/deferred) -> release back to pending;
    // ambiguous timeout -> leave in_progress for human confirmation,
    // NEVER blindly re-queue (that is how duplicates happened).
    if (item && item.id && claimToken && !nativeRes.ambiguous) {
      try {
        await api("/api/cooperation/queue/" + encodeURIComponent(item.id) + "/dispatch-result", {
          method: "POST",
          body: JSON.stringify({ claim_token: claimToken, outcome: nativeRes.pasted ? "sent" : "release" }),
        });
      } catch {}
    }
    return { ...nativeRes, item };
  }

  async function submitQueueInput() {
    if (queueEditState.mode === "edit_queue") {
      return saveQueueItemEdit();
    }
    const inputEl = document.getElementById("queueInput");
    const skipMcpEl = document.getElementById("chkQueueSkipMcp");
    const skipMcpFlag = Boolean(skipMcpEl?.checked);
    const rawVal = (inputEl?.value || "").trim();
    let val = window.__COOPERATION_HUD__?.composeFinalMessage
      ? window.__COOPERATION_HUD__.composeFinalMessage(rawVal)
      : rawVal;
    const SKIP_MCP_PREFIX = "[纯文本回答：本任务无需调用任何 MCP 工具，直接回答即可]";
    // Never intercept or block sending with a modal/popup; boundary continuation
    // runs at Q&A completion / idle and attaches the checkpoint capsule ready to send.
    const imgsPayload = pendingImageAttachments.map((im) => ({ base64: im.base64, name: im.name }));
    const imgsB64 = imgsPayload.map((im) => im.base64);
    const filesPayload = pendingFileAttachments.map((f) => ({ name: f.name, size: f.size, text: f.text }));
    // Direct sends inline file contents into the message text; queued sends
    // store the files server-side and inline them at dispatch time.
    const rawDirectText = composeWithFileAttachments(val, pendingFileAttachments);
    const directText = skipMcpFlag && rawDirectText && !rawDirectText.startsWith(SKIP_MCP_PREFIX)
      ? (SKIP_MCP_PREFIX + "\\n\\n" + rawDirectText)
      : rawDirectText;
    if (!val && !imgsB64.length && !filesPayload.length) {
      toast("请输入内容，或直接 ⌘V 粘贴/拖入图片与文件");
      return;
    }

    // Stop any active/pending voice session and invalidate its token BEFORE clearing the composer
    // so late final/partial callbacks can never echo already-sent text back into the input box.
    window.__gcStopVoiceInputIfActive?.();
    composerCmdDismissed = null;
    closeComposerCmdPopover();

    // 0ms Millisecond-Level Instant UI Response: clear composer & draft storage atomically!
    const targetModeSnap = { ...selectedQueueTarget };
    const savedImgsSnap = [...pendingImageAttachments];
    const savedFilesSnap = [...pendingFileAttachments];
    const restoreComposer = () => {
      if (inputEl && !inputEl.value && rawVal) {
        inputEl.value = rawVal;
        window.__gcSaveQueueDraft?.(rawVal);
      }
      if (skipMcpEl && skipMcpFlag) skipMcpEl.checked = true;
      if (savedImgsSnap.length && pendingImageAttachments.length === 0) {
        pendingImageAttachments.push(...savedImgsSnap);
      }
      if (savedFilesSnap.length && pendingFileAttachments.length === 0) {
        pendingFileAttachments.push(...savedFilesSnap);
      }
      if (savedImgsSnap.length || savedFilesSnap.length) {
        renderQueueImagesBar();
      }
    };
    inputEl.value = "";
    if (skipMcpEl) skipMcpEl.checked = false;
    window.__gcClearQueueDraft?.();
    clearQueueImages();
    inputEl.focus();

    // Stage 2: One-shot scheduled send path (does NOT dispatch immediately)
    if (queueSendTimingMode === "scheduled") {
      const rawDt = String(syncSchedulePickerHiddenValue("queueSchedule") || document.getElementById("queueScheduleInput")?.value || "").trim();
      const targetDate = new Date(rawDt);
      if (!rawDt || !Number.isFinite(targetDate.getTime())) {
        restoreComposer();
        toast("请先选择完整的日期和时间（时:分:秒）");
        return;
      }
      if (targetDate.getTime() <= Date.now() + 1000) {
        restoreComposer();
        toast("定时发送时间需晚于当前时间");
        return;
      }
      const okEnabled = await enableScheduledSendWithWarningIfNeeded();
      if (!okEnabled) {
        restoreComposer();
        return;
      }
      const schedTarget = targetModeSnap.mode === "new"
        ? { session_key: queueSendChannel === "web" ? "web_new" : "sess_new", session_title: "新会话", gemini_conv_id: "" }
        : resolveQueueTargetSession();
      const buildSchedBody = (confirmOverLimit = false) => ({
        content: val,
        session_key: schedTarget.session_key || "sess_default",
        session_title: schedTarget.session_title || "默认会话",
        gemini_conv_id: schedTarget.gemini_conv_id || "",
        target_channel: queueSendChannel === "web" ? "web" : "app",
        skip_mcp: skipMcpFlag,
        images: imgsPayload,
        attachments: filesPayload,
        scheduled_at: targetDate.toISOString(),
        confirm_over_limit: confirmOverLimit,
      });
      try {
        const resp = await fetch("/api/cooperation/queue", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Cooperation-Token": window.__COOPERATION_TOKEN__ || "",
          },
          body: JSON.stringify(buildSchedBody(true)),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.ok) {
          restoreComposer();
          toast("安排定时发送失败：" + (data?.error || ("HTTP " + resp.status)));
          return;
        }
        window.__COOPERATION_HUD__?.onPromptSubmitted?.(rawVal, schedTarget.session_key || "sess_default").catch?.(() => {});
        if (data.schedule) latestScheduleSummary = data.schedule;
        resetSchedulePicker("queueSchedule");
        queueSendTimingMode = "now";
        updateQueueScheduleBarUi();
        toast("✓ 已安排单次定时发送（" + formatScheduledLocalDisplay(targetDate.toISOString()) + "）");
        await loadState();
      } catch (err) {
        restoreComposer();
        toast("安排定时发送失败：" + (err?.message || err));
      }
      return;
    }

    const verifyCmdVal = (window.__COOPERATION_HUD__?.getAutoVerifyCommand?.() || "").trim();
    const verifyMaxRetriesVal = Number(state?.settings?.verify_max_retries ?? window.__QUEUE_AUTOMATION_SETTINGS__?.verify_max_retries ?? 3);
    // Change-aware Verify Gate: snapshot git state before send so the
    // gate can skip when generation produced no code change.
    let verifySnapshotVal = "";
    if (verifyCmdVal) {
      try {
        const snapRes = await Promise.race([
          api("/api/cooperation/queue/automation/prepare", {
            method: "POST",
            body: JSON.stringify({ snapshot_only: true, session_key: "snapshot", text: "" }),
          }),
          new Promise((resolve) => setTimeout(() => resolve(null), 900)),
        ]);
        verifySnapshotVal = snapRes?.git_snapshot || "";
      } catch {}
    }
    const enqueueForTarget = async (targetInfo, reasonToast) => {
      await api("/api/cooperation/queue", {
        method: "POST",
        body: JSON.stringify({
          content: val,
          session_key: targetInfo.session_key || "sess_default",
          session_title: targetInfo.session_title || "默认会话",
          gemini_conv_id: targetInfo.gemini_conv_id || "",
          target_channel: targetInfo.target_channel || (queueSendChannel === "web" ? "web" : "app"),
          skip_mcp: skipMcpFlag,
          images: imgsPayload,
          attachments: filesPayload,
          verify_cmd: verifyCmdVal,
          max_retries: verifyMaxRetriesVal,
          verify_snapshot: verifySnapshotVal,
        }),
      });
      window.__COOPERATION_HUD__?.onPromptSubmitted?.(rawVal, targetInfo.session_key || "sess_default").catch?.(() => {});
      toast(reasonToast);
      await loadState();
      if (!autoDrainEnabled) startAutoDrainLoop();
    };
    const recordSentQueueItem = async (targetInfo, { verifyCmd = "", updatedBy = "User" } = {}) => {
      try {
        await api("/api/cooperation/queue", {
          method: "POST",
          body: JSON.stringify({
            content: val,
            status: "sent",
            session_key: targetInfo.session_key || "sess_default",
            session_title: targetInfo.session_title || "默认会话",
            gemini_conv_id: targetInfo.gemini_conv_id || "",
            target_channel: targetInfo.target_channel || (queueSendChannel === "web" ? "web" : "app"),
            skip_mcp: skipMcpFlag,
            images: imgsPayload,
            attachments: filesPayload,
            verify_cmd: verifyCmd,
            max_retries: verifyCmd ? verifyMaxRetriesVal : 3,
            verify_snapshot: verifyCmd ? verifySnapshotVal : "",
            updated_by: updatedBy,
          }),
        });
        await loadQueueOnly();
      } catch {}
    };

    // If another send is currently mid-flight in JS, immediately enqueue behind it to guarantee zero merge & zero lag!
    // If the in-flight send is creating a brand-new chat, await its resolved session_key so this 2nd message binds to the NEW chat, not the old one!
    if (isSubmittingQueue) {
      let target = resolveQueueTargetSession();
      if (inFlightNewChatPromise && targetModeSnap.mode !== "session") {
        try {
          const createdTarget = await Promise.race([
            inFlightNewChatPromise,
            new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
          ]);
          if (createdTarget && createdTarget.session_key) {
            target = createdTarget;
          }
        } catch {}
      }
      await enqueueForTarget(target, "⏳ 上一条正在推送，已排入「" + (target.session_title || "目标会话") + "」队列防止合并");
      return;
    }

    isSubmittingQueue = true;
    // Insert 0ms optimistic visual row so user sees instant "推送中…" feedback
    const optimisticId = "opt_" + Date.now();
    const resolvedPreviewTarget = targetModeSnap.mode === "new"
      ? { session_key: "sess_new", session_title: "新建对话", gemini_conv_id: "" }
      : resolveQueueTargetSession();
    const optimisticItem = {
      id: optimisticId,
      content: val,
      status: "in_progress",
      session_key: resolvedPreviewTarget.session_key || "sess_default",
      session_title: resolvedPreviewTarget.session_title || "默认会话",
      gemini_conv_id: resolvedPreviewTarget.gemini_conv_id || "",
      has_image: imgsPayload.length > 0,
      image_count: imgsPayload.length,
      images: [],
      attachments: filesPayload.map((f, idx) => ({ index: idx, name: f.name, size: f.size, cleaned: false })),
      attachment_count: filesPayload.length,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    state.queue = [optimisticItem, ...(state.queue || [])];
    renderQueue(true);
    const clearOptimistic = () => {
      state.queue = (state.queue || []).filter((x) => x.id !== optimisticId);
      renderQueue(true);
    };

    try {
      // Channel: Gemini Web (via Chrome Extension — direct chat send, never wakes Gemini.app)
      if (queueSendChannel === "web") {
        // Strict pre-send check: require an open gemini.google.com tab with extension online
        const bridgeCheck = await api("/api/cooperation/research/jobs?limit=1").catch(() => null);
        const wb = bridgeCheck?.web_bridge || {};
        if (!wb.online || !wb.tab_url) {
          clearOptimistic();
          restoreComposer();
          toast("⚠ 未检测到已打开的 Gemini 网页版标签页，请先在浏览器打开 gemini.google.com 后再发送");
          return;
        }
        const activeWebChat = webSessionsCache.find((c) => c && c.active) || null;
        const boundConvId = targetModeSnap.mode === "new"
          ? ""
          : (selectedQueueTarget.gemini_conv_id
              || (selectedQueueTarget.mode === "web_session" && String(selectedQueueTarget.session_key || "").startsWith("web:")
                    ? String(selectedQueueTarget.session_key).slice(4)
                    : (selectedQueueTarget.mode === "auto" && activeWebChat?.id ? activeWebChat.id : "")));
        const webSessKey = targetModeSnap.mode === "new"
          ? "web_new"
          : (selectedQueueTarget.session_key
              ? selectedQueueTarget.session_key
              : (activeWebChat?.id ? ("web:" + activeWebChat.id) : "sess_gemini_web"));
        const webTargetUrl = targetModeSnap.mode === "new"
          ? "https://gemini.google.com/app"
          : (selectedQueueTarget.web_url
              ? selectedQueueTarget.web_url
              : (boundConvId ? ("https://gemini.google.com/app/" + boundConvId) : ""));
        const webSessTitle = targetModeSnap.mode === "new"
          ? "Gemini 网页版（新会话）"
          : (selectedQueueTarget.session_title
              ? selectedQueueTarget.session_title
              : (activeWebChat?.title || "Gemini 网页版"));
        // Same anti-overlap queuing as Gemini.app: if Gemini Web is currently generating OR there's
        // already a pending Web message ahead in this session, enqueue and auto-send once idle!
        const inWebSendCooldown = Date.now() - lastWebSentAt < 6500;
        const hasPendingWebAhead = (state.queue || []).some(
          (x) => (x.status === "pending" || x.status === "in_progress") && !String(x.id || "").startsWith("opt_") && isWebQueueItem(x) && (x.session_key || "sess_gemini_web") === webSessKey,
        );
        if (wb.busy || inWebSendCooldown || hasPendingWebAhead) {
          clearOptimistic();
          await enqueueForTarget(
            {
              session_key: webSessKey,
              session_title: webSessTitle,
              gemini_conv_id: boundConvId,
              target_channel: "web",
            },
            (wb.busy || inWebSendCooldown)
              ? "⏳ Gemini 网页版正在回复或上传图片中，已加入队列等待自动发送"
              : "⏳ 前面还有待发网页消息，已按序排入队列",
          );
          return;
        }
        // Lock composer immediately on new web chat before sending so user cannot send a second message before title echoes back
        const prevWebConvId = activeWebChat?.id || "";
        if (targetModeSnap.mode === "new") {
          setWebNewChatComposerLock(true, "正在创建新网页会话并等待回显标题…");
        }
        try {
          const inlineAtts = (Array.isArray(imgsB64) ? imgsB64 : []).slice(0, 4).map((b64, idx) => {
            const m = String(b64 || "").match(/^data:([^;]+);base64,/i);
            const mime = m ? m[1] : "image/png";
            const ext = mime.includes("jpeg") ? "jpg" : (mime.includes("webp") ? "webp" : "png");
            return {
              name: "image-" + (idx + 1) + "." + ext,
              mime,
              base64: String(b64 || "").replace(/^data:[^;]+;base64,/i, ""),
            };
          });
          const webRes = await api("/api/cooperation/research/jobs", {
            method: "POST",
            body: JSON.stringify({
              title: String(rawVal || "").trim().slice(0, 48) || (inlineAtts.length ? "[图片附件]" : "网页版提问"),
              prompt: directText,
              inline_attachments: inlineAtts,
              target: "gemini_web",
              target_url: webTargetUrl,
              mode: "chat",
              wait_for_claim: true,
              claim_timeout_ms: inlineAtts.length > 0 ? 22000 : 12000,
            }),
          });
          clearOptimistic();
          if (webRes?.ok) {
            lastWebSentAt = Date.now();
            const gotConvId = String(webRes?.job?.conv_id || boundConvId || "").trim();
            const finalWebKey = gotConvId ? ("web:" + gotConvId) : webSessKey;
            recordSentQueueItem({
              session_key: finalWebKey,
              session_title: webSessTitle,
              gemini_conv_id: gotConvId,
              target_channel: "web",
            }).catch(() => {});
            // Keep composer locked until Gemini Web echoes back the real session title, then bind & unlock.
            if (targetModeSnap.mode === "new") {
              waitForWebNewChatTitleAndUnlock({
                gotConvId,
                prevConvId: prevWebConvId,
                fallbackUrl: webRes?.job?.tab_url || "",
                fallbackTitle: webSessTitle,
              }).catch(() => setWebNewChatComposerLock(false));
            }
            toast("✓ 已推送到「" + webSessTitle + "」（不唤起 Gemini.app）");
          } else {
            if (targetModeSnap.mode === "new") setWebNewChatComposerLock(false);
            // Never swallow or dump back to composer on web send failure/ambiguity: safely persist in Queue!
            const fallbackStatus = webRes?.ambiguous ? "in_progress" : "pending";
            try {
              await api("/api/cooperation/queue", {
                method: "POST",
                body: JSON.stringify({
                  content: val,
                  status: fallbackStatus,
                  session_key: webSessKey,
                  session_title: webSessTitle,
                  gemini_conv_id: boundConvId,
                  target_channel: "web",
                  images: imgsPayload,
                  attachments: filesPayload,
                  updated_by: "User",
                }),
              });
              await loadState();
              if (fallbackStatus === "pending" && !autoDrainEnabled) startAutoDrainLoop();
              toast(webRes?.ambiguous
                ? "⚠ 网页版仍在处理/上传中，已放入「待发送」待确认，避免重复发送或丢消息"
                : ("⚠ 网页版暂未发送成功，已安全转入队列等待重试（" + (webRes?.error || "扩展繁忙") + "）"));
            } catch {
              restoreComposer();
              toast("⚠ " + (webRes?.error || "发送到网页版失败：请检查浏览器扩展是否在线"));
            }
          }
        } catch (webErr) {
          if (targetModeSnap.mode === "new") setWebNewChatComposerLock(false);
          clearOptimistic();
          try {
            await api("/api/cooperation/queue", {
              method: "POST",
              body: JSON.stringify({
                content: val,
                status: "pending",
                session_key: webSessKey,
                session_title: webSessTitle,
                gemini_conv_id: boundConvId,
                target_channel: "web",
                images: imgsPayload,
                attachments: filesPayload,
                updated_by: "User",
              }),
            });
            await loadState();
            if (!autoDrainEnabled) startAutoDrainLoop();
            toast("⚠ 网页版发送异常，已安全转入队列等待重试");
          } catch {
            restoreComposer();
            toast("⚠ 发送到网页版失败：" + (webErr?.message || webErr));
          }
        }
        return;
      }

      // Strict pre-send check for Gemini.app channel: require an open Gemini.app window
      if (!currentGeminiSession.hasActiveWindow && openGeminiSessions.size === 0) {
        const liveCheck = await getDispatchBusyState({ includeSidebar: false }).catch(() => null);
        if (!liveCheck?.hasActiveWindow) {
          clearOptimistic();
          restoreComposer();
          toast("⚠ 未检测到已打开的 Gemini.app 窗口，请先打开 Gemini.app（或切到「网页版」）后再发送");
          return;
        }
      }

      // Verify-Gate-configured tasks always go through the queue so the
      // gate can run after generation and self-heal via queue-head retry.
      if (verifyCmdVal && targetModeSnap.mode !== "new") {
        clearOptimistic();
        await enqueueForTarget(resolveQueueTargetSession(), "已加入队列");
        return;
      }
      const canSilentBg = !imgsB64.length && !detectLeadingMention(directText);

      // Case 1: Explicit new Gemini conversation — silent background AX new-chat for text-only sends!
      if (targetModeSnap.mode === "new") {
        let resolveNewChatTarget = null;
        inFlightNewChatPromise = new Promise((r) => { resolveNewChatTarget = r; });
        try {
          toast(canSilentBg ? "⚡ 正在后台新建会话并发送…" : "⚡ 正在新建会话并发送…");
          let res = await sendPayloadToGemini({
            text: directText,
            auto_send: autoSendEnabled,
            imagesBase64: imgsB64,
            createNewChat: true,
            checkBusyAfterSwitch: false,
            silentBackground: canSilentBg,
          });
          // If Gemini had 0 open windows so silent AX new-chat deferred, fall back once to foreground Cmd+N
          if (canSilentBg && res && res.background_deferred) {
            res = await sendPayloadToGemini({
              text: directText,
              auto_send: autoSendEnabled,
              imagesBase64: imgsB64,
              createNewChat: true,
              checkBusyAfterSwitch: false,
              silentBackground: false,
            });
          }
          clearOptimistic();
          const createdTarget = {
            session_key: res?.session_key || "sess_default",
            session_title: res?.session_title || "新会话",
            gemini_conv_id: "",
          };
          if (resolveNewChatTarget) resolveNewChatTarget(createdTarget);
          // Record every delivered direct send in the queue "已完成" history
          // (and carry Verify Gate metadata when configured; status="sent" is never re-dispatched).
          if (res.pasted) {
            await recordSentQueueItem(
              createdTarget,
              { verifyCmd: verifyCmdVal, updatedBy: verifyCmdVal ? "VerifyGate" : "User" },
            );
            if (verifyCmdVal && !autoDrainEnabled) startAutoDrainLoop();
          }
          window.__COOPERATION_HUD__?.onPromptSubmitted?.(rawVal, createdTarget.session_key).catch?.(() => {});
          selectedQueueTarget = { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
          renderQueueTargetSelect();
          toast(res.pasted ? ("✓ 已新建会话并送达" + (res.elapsed_ms ? (" (" + res.elapsed_ms + "ms)") : "")) : (res.hint || "已复制到剪贴板"));
          setTimeout(() => { getDispatchBusyState({ includeSidebar: true }).catch(() => {}); }, 900);
          return;
        } finally {
          if (resolveNewChatTarget) resolveNewChatTarget(null);
          inFlightNewChatPromise = null;
        }
      }

      const isExplicitSession = targetModeSnap.mode === "session" && (targetModeSnap.session_key || targetModeSnap.session_title);

      // Case 2: Explicit target conversation
      if (isExplicitSession) {
        const target = {
          session_key: targetModeSnap.session_key || "sess_default",
          session_title: targetModeSnap.session_title || "默认会话",
          gemini_conv_id: targetModeSnap.gemini_conv_id || "",
        };
        const st = getOrCreateDrainState(target.session_key);
        const inPostSendGrace = st.lastSentAt > 0 && !st.seenBusyAfterSend && (Date.now() - st.lastSentAt < 2400);
        const openSess = openGeminiSessions.get(target.session_key);
        const cachedSbEntry = cachedSidebarConversations.find((sc) =>
          (target.gemini_conv_id && sc?.conv_id === target.gemini_conv_id) ||
          (target.session_key && sc?.session_key === target.session_key)
        );
        const sidebarTargetBusy = Boolean(cachedSbEntry?.busy || cachedSbEntry?.awaiting_approval);
        const hasPendingOrRunning = (state.queue || []).some(
          (x) => x.id !== optimisticId && (x.status === "pending" || x.status === "in_progress") && x.session_key === target.session_key,
        );
        if (hasPendingOrRunning || inPostSendGrace || openSess?.busy || sidebarTargetBusy) {
          clearOptimistic();
          await enqueueForTarget(
            target,
            inPostSendGrace
              ? ("[" + target.session_title + "] 上一条刚发出，已自动入队防止合并")
              : ("[" + target.session_title + "] " + ((openSess?.busy || sidebarTargetBusy) ? "正在回复中" : "队列尚有前置任务") + "，已入队等待自动发送"),
          );
          return;
        }
        const prevViewedKey = currentGeminiSession.key || "";
        const prevViewedTitle = currentGeminiSession.title || "";
        const res = await sendPayloadToGemini({
          text: directText,
          auto_send: autoSendEnabled,
          imagesBase64: imgsB64,
          targetSessionKey: target.session_key,
          targetSessionTitle: target.session_title,
          targetConvId: target.gemini_conv_id || "",
          checkBusyAfterSwitch: true,
          silentBackground: canSilentBg,
        });
        clearOptimistic();
        if (res && res.pasted) {
          lastDispatchedSessionKey = target.session_key;
          st.lastSentAt = Date.now();
          st.lastSentContent = String(rawVal || "").trim().slice(0, 240);
          st.seenBusyAfterSend = false;
          st.consecutiveIdle = 0;
          if (canSilentBg && prevViewedKey && prevViewedKey !== target.session_key && prevViewedTitle && !["默认会话", "当前会话", "Gemini", "Google Gemini", "新会话", "新对话"].includes(prevViewedTitle)) {
            const backMeta = findConversationMetaForSession(prevViewedKey, prevViewedTitle);
            setTimeout(() => {
              callNativeSwitchConversation({
                targetSessionKey: prevViewedKey,
                targetSessionTitle: prevViewedTitle,
                targetConvId: backMeta?.gemini_conv_id || "",
                silentBackground: true,
                verifyAfterSwitch: true,
              }).catch(() => {});
            }, 450);
          }
          window.__COOPERATION_HUD__?.onPromptSubmitted?.(rawVal, target.session_key).catch?.(() => {});
          recordSentQueueItem(target).catch(() => {});
          toast("✓ 已发送到「" + target.session_title + "」" + (res.elapsed_ms ? (" (" + res.elapsed_ms + "ms)") : ""));
          refreshDispatchStatusIndicator().catch(() => {});
          return;
        }
        if (res && (res.target_busy || res.session_mismatch || res.background_deferred)) {
          await enqueueForTarget(
            target,
            res.background_deferred
              ? ("[" + target.session_title + "] 已排队，轮到时会自动发送（不打扰你当前窗口）")
              : res.target_busy
                ? ("[" + target.session_title + "] 正在回复中，已排入队列，完成后自动发送")
                : (res.hint || ("[" + target.session_title + "] 暂未切到目标窗口，已安全入队")),
          );
          return;
        }
        toast(res?.hint || "已复制到剪贴板");
        return;
      }

      // Case 3: Follow current Gemini conversation
      const curKey = currentGeminiSession.key || "";
      const effectiveCurKey = curKey || "sess_default";
      const curSt = getOrCreateDrainState(effectiveCurKey);
      const inCurPostSendGrace = curSt.lastSentAt > 0 && !curSt.seenBusyAfterSend && (Date.now() - curSt.lastSentAt < 2400);
      const curOpenSess = openGeminiSessions.get(effectiveCurKey);
      const hasPendingInCurrent = (state.queue || []).some(
        (x) => x.id !== optimisticId && (x.status === "pending" || x.status === "in_progress") && (x.session_key || "sess_default") === effectiveCurKey,
      );
      if (hasPendingInCurrent || inCurPostSendGrace || curOpenSess?.busy) {
        clearOptimistic();
        const target = resolveQueueTargetSession();
        await enqueueForTarget(
          target,
          inCurPostSendGrace
            ? ("[" + target.session_title + "] 上一条刚发出，已自动入队防止合并")
            : ("[" + target.session_title + "] " + (curOpenSess?.busy ? "回复中" : "队列有前置任务") + "，已入队等待自动发送"),
        );
        return;
      }

      const res = await sendPayloadToGemini({
        text: directText,
        auto_send: autoSendEnabled,
        imagesBase64: imgsB64,
        checkBusyAfterSwitch: true,
        silentBackground: canSilentBg,
      });
      clearOptimistic();
      if (res && (res.target_busy || res.background_deferred)) {
        const meta = findConversationMetaForSession(res.session_key || curKey, res.session_title || currentGeminiSession.title);
        const busyTarget = {
          session_key: res.session_key || curKey || "sess_default",
          session_title: res.session_title || currentGeminiSession.title || "默认会话",
          gemini_conv_id: meta?.gemini_conv_id || "",
        };
        await enqueueForTarget(
          busyTarget,
          res.background_deferred
            ? ("[" + busyTarget.session_title + "] 已排队，轮到时会自动发送（不打扰你当前窗口）")
            : ("[" + busyTarget.session_title + "] 回复中，已加入队列等待自动发送"),
        );
        return;
      }
      const sentKey = res?.session_key || curKey || "sess_default";
      if (res && res.pasted && sentKey) {
        const st = getOrCreateDrainState(sentKey);
        st.lastSentAt = Date.now();
        st.lastSentContent = String(rawVal || "").trim().slice(0, 240);
        st.seenBusyAfterSend = false;
        st.consecutiveIdle = 0;
        const sentTitle = res.session_title || currentGeminiSession.title || "默认会话";
        const sentMeta = findConversationMetaForSession(sentKey, sentTitle);
        recordSentQueueItem({
          session_key: sentKey,
          session_title: sentTitle,
          gemini_conv_id: sentMeta?.gemini_conv_id || "",
        }).catch(() => {});
      }
      window.__COOPERATION_HUD__?.onPromptSubmitted?.(rawVal, sentKey).catch?.(() => {});
      toast(res.pasted ? ("✓ 已送达 Gemini" + (res.elapsed_ms ? (" (" + res.elapsed_ms + "ms)") : "")) : (res.hint || "已复制到剪贴板"));
      refreshDispatchStatusIndicator().catch(() => {});
    } catch (err) {
      clearOptimistic();
      if (inputEl && !inputEl.value) inputEl.value = rawVal;
      toast("发送失败：" + err.message);
    } finally {
      isSubmittingQueue = false;
    }
  }

  const QUEUE_CHANNEL_KEY = "gc_queue_channel_v1";
  let queueSendChannel = (() => {
    try { return localStorage.getItem(QUEUE_CHANNEL_KEY) === "web" ? "web" : "app"; } catch { return "app"; }
  })();
  function applyQueueChannelUi() {
    document.querySelectorAll("#queueChannelSwitch [data-queue-channel]").forEach((btn) => {
      const active = btn.dataset.queueChannel === queueSendChannel;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    const lbl = document.getElementById("btnAddQueueLabel");
    if (lbl) {
      if (queueSendTimingMode === "scheduled") {
        lbl.textContent = "加入定时队列 · ↵";
      } else {
        lbl.textContent = queueSendChannel === "web" ? "发到网页版 · ↵" : "发送到 Gemini · ↵";
      }
    }
  }
  document.querySelectorAll("#queueChannelSwitch [data-queue-channel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.queueChannel === "web" ? "web" : "app";
      if (next === queueSendChannel) return;
      queueSendChannel = next;
      try { localStorage.setItem(QUEUE_CHANNEL_KEY, queueSendChannel); } catch {}
      applyQueueChannelUi();
      unlockComposerIfTargetSwitched();
      renderQueueTargetSelect(true);
      if (queueSendChannel === "web") refreshWebSessions();
      toast(queueSendChannel === "web" ? "已切换为 Gemini 网页版（经由浏览器扩展发送，不唤起 Gemini.app）" : "已切换为桌面端 Gemini.app");
    });
  });
  let lastWebBridgeDotState = { webOnline: false, webHasTab: false };
  function updateQueueChannelDots(patch = {}) {
    if (patch.webOnline !== undefined) lastWebBridgeDotState.webOnline = Boolean(patch.webOnline);
    if (patch.webHasTab !== undefined) lastWebBridgeDotState.webHasTab = Boolean(patch.webHasTab);
    const appOpen = patch.appOpen !== undefined
      ? Boolean(patch.appOpen)
      : Boolean(currentGeminiSession.hasActiveWindow || openGeminiSessions.size > 0);
    const appDot = document.getElementById("qchDotApp");
    if (appDot) {
      appDot.classList.toggle("is-ok", appOpen);
      const appBtn = appDot.closest("button");
      if (appBtn) {
        appBtn.title = appOpen
          ? "桌面端 Gemini.app 已打开（可直接发送）"
          : "未检测到已打开的 Gemini.app 窗口";
      }
    }
    const webDot = document.getElementById("qchDotWeb");
    if (webDot) {
      webDot.classList.toggle("is-ok", lastWebBridgeDotState.webHasTab);
      webDot.classList.toggle("is-warn", lastWebBridgeDotState.webOnline && !lastWebBridgeDotState.webHasTab);
      const webBtn = webDot.closest("button");
      if (webBtn) {
        webBtn.title = lastWebBridgeDotState.webHasTab
          ? "Gemini 网页版已连接且标签页已打开（可直接发送，不唤起 Gemini.app）"
          : (lastWebBridgeDotState.webOnline
              ? "浏览器扩展已在线，但尚未打开 gemini.google.com 标签页"
              : "未检测到已连接的 Chrome 浏览器扩展");
      }
    }
  }
  window.__updateQueueChannelDots = updateQueueChannelDots;

  async function refreshQueueChannelDots() {
    try {
      const [sessRes, appRes] = await Promise.all([
        api("/api/cooperation/research/bridge/sessions").catch(() => null),
        getDispatchBusyState({ includeSidebar: false }).catch(() => null),
      ]);
      const wb = sessRes?.web_bridge || {};
      updateQueueChannelDots({
        webOnline: Boolean(wb.online),
        webHasTab: Boolean(wb.online && wb.tab_url),
        appOpen: Boolean(appRes?.hasActiveWindow || currentGeminiSession.hasActiveWindow || openGeminiSessions.size > 0),
      });
    } catch {}
  }

  applyQueueChannelUi();
  refreshWebSessions();
  refreshQueueChannelDots();
  setInterval(() => {
    if (!document.hidden && document.getElementById("view-queue")?.classList.contains("active")) {
      refreshWebSessions();
      refreshQueueChannelDots();
    }
  }, 5000);

  document.getElementById("btnAddQueueSingle").onclick = () => submitQueueInput();

  document.getElementById("btnQueueNewChat")?.addEventListener("click", () => {
    selectNewChatTarget({ toggle: true, focusInput: true });
  });

  // Expose queue target helpers for boundary continuation & rollback
  window.__gcResolveCurrentQueueTarget = () => {
    try { return resolveQueueTargetSession(); } catch { return { ...selectedQueueTarget }; }
  };
  window.__gcSwitchQueueTargetToNewChat = () => {
    selectedQueueTarget = { mode: "new", session_key: "", session_title: "新会话", gemini_conv_id: "" };
    try { renderQueueTargetInput(); } catch {}
    window.__COOPERATION_HUD__?.onQueueTargetChanged?.();
  };
  window.__gcSelectQueueTargetSession = (prev) => {
    if (!prev || typeof prev !== "object") return;
    selectedQueueTarget = {
      mode: prev.session_key ? "session" : "auto",
      session_key: String(prev.session_key || ""),
      session_title: String(prev.title || prev.session_title || ""),
      gemini_conv_id: String(prev.gemini_conv_id || ""),
    };
    try { renderQueueTargetInput(); } catch {}
    window.__COOPERATION_HUD__?.onQueueTargetChanged?.();
  };

  // P2: Lightweight non-blocking heavy-task front-end hint
  let heavyTaskHintDismissedForText = "";
  let heavyTaskHintEnabledState = true;
  const HEAVY_TASK_KEYWORDS_RE = /(?:重构|全部|逐项|迁移|全量|批量|全面重做|端到端重写)/;

  function detectHeavyTaskDraft(text, attachCount) {
    const clean = String(text || "").trim();
    if (!clean && attachCount < 3) return false;
    if (clean.length >= 300) return true;
    if (HEAVY_TASK_KEYWORDS_RE.test(clean)) return true;
    if (attachCount >= 3) return true;
    return false;
  }

  function updateHeavyTaskHint() {
    const hintEl = document.getElementById("queueHeavyTaskHint");
    const inputEl = document.getElementById("queueInput");
    if (!hintEl || !inputEl) return;
    const text = String(inputEl.value || "");
    if (!heavyTaskHintEnabledState || !text.trim() || text === heavyTaskHintDismissedForText) {
      hintEl.style.display = "none";
      return;
    }
    const attachCount = (pendingImageAttachments?.length || 0) + (pendingFileAttachments?.length || 0);
    hintEl.style.display = detectHeavyTaskDraft(text, attachCount) ? "flex" : "none";
  }

  window.__gcOnHeavyTaskHintSettingChanged = (enabled) => {
    heavyTaskHintEnabledState = Boolean(enabled);
    updateHeavyTaskHint();
  };

  document.getElementById("queueInput")?.addEventListener("input", () => {
    if (heavyTaskHintDismissedForText && document.getElementById("queueInput")?.value !== heavyTaskHintDismissedForText) {
      heavyTaskHintDismissedForText = "";
    }
    updateHeavyTaskHint();
  });
  document.getElementById("btnHeavyTaskSendAsIs")?.addEventListener("click", () => {
    heavyTaskHintDismissedForText = String(document.getElementById("queueInput")?.value || "");
    const hintEl = document.getElementById("queueHeavyTaskHint");
    if (hintEl) hintEl.style.display = "none";
    submitQueueInput();
  });
  document.getElementById("btnHeavyTaskDispatchAgy")?.addEventListener("click", () => {
    const hintEl = document.getElementById("queueHeavyTaskHint");
    if (hintEl) hintEl.style.display = "none";
    document.querySelector('.tab-btn[data-tab="mcp"]')?.click();
    setTimeout(() => {
      document.getElementById("mcpCollabTabAgents")?.click();
      toast("已切到「派单给本机 AI」，可直接派给桌面版 agy");
    }, 60);
  });

  document.getElementById("btnClearSentQueue").onclick = async () => {
    const res = await api("/api/cooperation/queue/clear", { method: "POST", body: JSON.stringify({ mode: "sent" }) });
    toast("已清理 " + res.cleared + " 条已完成指令");
    loadState();
  };

  // ===== PREVIEW (FILE PICKER + SPLIT PANE + CLIPBOARD + MERMAID + KATEX + PDF / PNG / SVG) =====
  const PREVIEW_SPLIT_KEY = "cooperation_preview_split_v1";
  const PREVIEW_OUTLINE_KEY = "cooperation_preview_outline_v1";
  const openedPreviewFiles = []; // [{ id, name, content }]

  function renderExportSelect(selectedValue = "") {
    const sel = document.getElementById("exportSelect");
    const hint = document.getElementById("previewEmptyHint");
    if (!sel) return;
    const exported = (state.conversations || []).filter((c) => c.export_path);
    const hasItems = openedPreviewFiles.length > 0 || exported.length > 0;
    if (!hasItems) {
      sel.style.display = "none";
      if (hint) hint.style.display = "";
      sel.innerHTML = '<option value="">— 选择文件 —</option>';
      return;
    }
    const current = selectedValue || sel.value;
    const parts = ['<option value="">— 切换已打开文件' + (exported.length ? ' / 导出会话' : '') + ' —</option>'];
    if (openedPreviewFiles.length) {
      parts.push(
        '<optgroup label="已打开的文件 (' + openedPreviewFiles.length + ')">' +
          openedPreviewFiles.map((f) => '<option value="mem::' + esc(f.id) + '">' + esc(f.name) + '</option>').join("") +
        '</optgroup>'
      );
    }
    if (exported.length) {
      parts.push(
        '<optgroup label="已导出会话 (' + exported.length + ')">' +
          exported.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.title) + ' (' + esc(c.export_path.split("/").pop()) + ')</option>').join("") +
        '</optgroup>'
      );
    }
    sel.innerHTML = parts.join("");
    sel.style.display = "";
    if (hint) hint.style.display = "none";
    if (current && Array.from(sel.options).some((o) => o.value === current)) {
      sel.value = current;
    }
  }

  async function openDroppedOrPickedFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    let firstLoaded = null;
    let loadedCount = 0;
    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) {
        toast("文件「" + file.name + "」超过 5 MB，暂不支持直接预览");
        continue;
      }
      try {
        const buf = await file.arrayBuffer();
        const probe = new Uint8Array(buf.slice(0, Math.min(4096, buf.byteLength)));
        let isBinary = false;
        for (let i = 0; i < probe.length; i += 1) {
          if (probe[i] === 0) { isBinary = true; break; }
        }
        if (isBinary) {
          toast("「" + file.name + "」是二进制文件，暂不支持文本预览");
          continue;
        }
        const text = new TextDecoder("utf-8").decode(buf);
        const existing = openedPreviewFiles.find((x) => x.name === file.name);
        let entry;
        if (existing) {
          existing.content = text;
          entry = existing;
        } else {
          entry = { id: "local_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6), name: file.name, content: text };
          openedPreviewFiles.unshift(entry);
          if (openedPreviewFiles.length > 20) openedPreviewFiles.pop();
        }
        if (!firstLoaded) firstLoaded = entry;
        loadedCount += 1;
      } catch (err) {
        toast("读取「" + file.name + "」失败：" + (err?.message || err));
      }
    }
    if (firstLoaded) {
      document.getElementById("mdInput").value = firstLoaded.content;
      renderExportSelect("mem::" + firstLoaded.id);
      await renderMarkdownPreview();
      toast(loadedCount > 1 ? ("已打开 " + loadedCount + " 个文件，当前预览：" + firstLoaded.name) : ("已打开：" + firstLoaded.name));
    }
  }

  document.getElementById("btnOpenPreviewFile")?.addEventListener("click", () => {
    const inp = document.getElementById("previewFileInput");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  });
  document.getElementById("previewFileInput")?.addEventListener("change", (e) => {
    if (e.target.files?.length) openDroppedOrPickedFiles(e.target.files);
    e.target.value = "";
  });

  // Drag & drop any text/Markdown file directly onto the preview workspace
  const previewDropZone = document.getElementById("previewSplit");
  if (previewDropZone) {
    let dragDepth = 0;
    previewDropZone.addEventListener("dragenter", (e) => {
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
        e.preventDefault();
        dragDepth += 1;
        previewDropZone.classList.add("is-drop-target");
      }
    });
    previewDropZone.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    });
    previewDropZone.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) previewDropZone.classList.remove("is-drop-target");
    });
    previewDropZone.addEventListener("drop", (e) => {
      dragDepth = 0;
      previewDropZone.classList.remove("is-drop-target");
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        e.preventDefault();
        openDroppedOrPickedFiles(files);
      }
    });
  }

  async function loadExportedIntoPreview(convId) {
    try {
      const data = await api("/api/cooperation/conversations/" + encodeURIComponent(convId) + "/export-content");
      document.getElementById("mdInput").value = data.content || "";
      document.querySelector('[data-tab="preview"]')?.click();
      renderMarkdownPreview();
      toast("已加载导出文件");
    } catch (err) {
      toast("读取导出文件失败：" + err.message);
    }
  }

  document.getElementById("exportSelect").onchange = (e) => {
    const val = e.target.value;
    if (!val) return;
    if (val.startsWith("mem::")) {
      const id = val.slice("mem::".length);
      const found = openedPreviewFiles.find((x) => x.id === id);
      if (found) {
        document.getElementById("mdInput").value = found.content || "";
        renderMarkdownPreview();
      }
    } else {
      loadExportedIntoPreview(val);
    }
  };

  // Interactive split-pane (drag ratio + direct collapse/expand arrows)
  let previewSplitState = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREVIEW_SPLIT_KEY) || "null");
      if (saved && typeof saved === "object") {
        const ratio = Math.max(18, Math.min(82, Number(saved.ratio) || 48));
        const mode = ["split", "right-only", "left-only"].includes(saved.mode) ? saved.mode : "split";
        return { ratio, mode };
      }
    } catch {}
    return { ratio: 48, mode: "split" };
  })();

  function applyPreviewSplitState() {
    const splitEl = document.getElementById("previewSplit");
    if (!splitEl) return;
    splitEl.style.setProperty("--split-pct", previewSplitState.ratio.toFixed(1) + "%");
    splitEl.setAttribute("data-pane-mode", previewSplitState.mode);
    const leftBtn = document.getElementById("btnHidePreviewLeft");
    const rightBtn = document.getElementById("btnHidePreviewRight");
    if (leftBtn) {
      const isLeftOnly = previewSplitState.mode === "left-only";
      leftBtn.title = isLeftOnly ? "展开右侧展示框" : "隐藏左侧输入框";
      leftBtn.setAttribute("aria-label", leftBtn.title);
    }
    if (rightBtn) {
      const isRightOnly = previewSplitState.mode === "right-only";
      rightBtn.title = isRightOnly ? "展开左侧输入框" : "隐藏右侧展示框";
      rightBtn.setAttribute("aria-label", rightBtn.title);
    }
    try { localStorage.setItem(PREVIEW_SPLIT_KEY, JSON.stringify(previewSplitState)); } catch {}
  }

  applyPreviewSplitState();

  document.getElementById("btnHidePreviewLeft")?.addEventListener("pointerdown", (e) => e.stopPropagation());
  document.getElementById("btnHidePreviewRight")?.addEventListener("pointerdown", (e) => e.stopPropagation());
  document.getElementById("btnHidePreviewLeft")?.addEventListener("click", (e) => {
    e.stopPropagation();
    previewSplitState.mode = previewSplitState.mode === "left-only" ? "split" : "right-only";
    applyPreviewSplitState();
  });
  document.getElementById("btnHidePreviewRight")?.addEventListener("click", (e) => {
    e.stopPropagation();
    previewSplitState.mode = previewSplitState.mode === "right-only" ? "split" : "left-only";
    applyPreviewSplitState();
  });

  const previewSplitterEl = document.getElementById("previewSplitter");
  if (previewSplitterEl) {
    previewSplitterEl.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      previewSplitState.mode = "split";
      previewSplitState.ratio = 50;
      applyPreviewSplitState();
    });
    previewSplitterEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      if (previewSplitState.mode !== "split") return;
      const splitEl = document.getElementById("previewSplit");
      if (!splitEl) return;
      e.preventDefault();
      splitEl.classList.add("is-dragging");
      previewSplitterEl.setPointerCapture?.(e.pointerId);
      const rect = splitEl.getBoundingClientRect();
      const onMove = (ev) => {
        if (rect.width <= 0) return;
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        previewSplitState.ratio = Math.max(18, Math.min(82, pct));
        splitEl.style.setProperty("--split-pct", previewSplitState.ratio.toFixed(1) + "%");
      };
      const onUp = () => {
        splitEl.classList.remove("is-dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        applyPreviewSplitState();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  // Collapsible outline toggle (collapsed by default so editor + preview fill 100% area)
  function applyPreviewOutlineOpen(isOpen) {
    const el = document.getElementById("previewOutline");
    const btn = document.getElementById("btnTogglePreviewOutline");
    if (el) el.classList.toggle("is-collapsed", !isOpen);
    if (btn) btn.classList.toggle("primary", Boolean(isOpen));
    try { localStorage.setItem(PREVIEW_OUTLINE_KEY, isOpen ? "1" : "0"); } catch {}
  }
  applyPreviewOutlineOpen((() => { try { return localStorage.getItem(PREVIEW_OUTLINE_KEY) === "1"; } catch { return false; } })());
  document.getElementById("btnTogglePreviewOutline")?.addEventListener("click", () => {
    const el = document.getElementById("previewOutline");
    applyPreviewOutlineOpen(Boolean(el?.classList.contains("is-collapsed")));
  });

  let _mdInputRenderTimer = null;
  document.getElementById("mdInput")?.addEventListener("input", () => {
    if (_mdInputRenderTimer) clearTimeout(_mdInputRenderTimer);
    _mdInputRenderTimer = setTimeout(() => { renderMarkdownPreview(); }, 180);
  });
  document.getElementById("mdInput")?.addEventListener("paste", () => {
    setTimeout(() => { renderMarkdownPreview(); }, 20);
  });

  document.getElementById("btnReadClipboard").onclick = async () => {
    try {
      const res = await api("/api/cooperation/clipboard");
      if (!res.text || !res.text.trim()) return toast("当前剪贴板为空");
      document.getElementById("mdInput").value = res.text;
      await renderMarkdownPreview();
      toast("已读取剪贴板并完成渲染");
    } catch (err) {
      toast("读取剪贴板失败：" + err.message);
    }
  };

  function fallbackMarkdownToHtml(md) {
    const lines = String(md || "").split("\\n");
    const out = [];
    let inCode = false;
    let codeLang = "";
    let codeBuf = [];
    for (const line of lines) {
      if (line.startsWith("\`\`\`")) {
        if (!inCode) {
          inCode = true;
          codeLang = line.slice(3).trim();
          codeBuf = [];
        } else {
          out.push('<pre><code class="language-' + esc(codeLang) + '">' + esc(codeBuf.join("\\n")) + "</code></pre>");
          inCode = false;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      if (/^###\\s+/.test(line)) out.push("<h3>" + esc(line.replace(/^###\\s+/, "")) + "</h3>");
      else if (/^##\\s+/.test(line)) out.push("<h2>" + esc(line.replace(/^##\\s+/, "")) + "</h2>");
      else if (/^#\\s+/.test(line)) out.push("<h1>" + esc(line.replace(/^#\\s+/, "")) + "</h1>");
      else if (!line.trim()) out.push("<br/>");
      else out.push("<p>" + esc(line) + "</p>");
    }
    return out.join("\\n");
  }

  async function renderMarkdownPreview() {
    let md = String(document.getElementById("mdInput").value || "").replace(/\\r\\n?/g, "\\n");
    const out = document.getElementById("mdOutput");

    // Protect fenced code blocks & inline code BEFORE extracting LaTeX so shell variables ($HOME / $1) never turn into math!
    const codeTokens = [];
    const protectCode = (src) => {
      let s = src.replace(/(\`\`\`[\\s\\S]*?\`\`\`)/g, (m) => {
        const idx = codeTokens.length;
        codeTokens.push(m);
        return "@@CODE_PROTECT_" + idx + "@@";
      });
      s = s.replace(/(\`[^\`\\n]+\`)/g, (m) => {
        const idx = codeTokens.length;
        codeTokens.push(m);
        return "@@CODE_PROTECT_" + idx + "@@";
      });
      return s;
    };
    const restoreCode = (src) => src.replace(/@@CODE_PROTECT_(\\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || "");

    const mathTokens = [];
    if (window.katex) {
      md = protectCode(md);
      md = md.replace(/\\$\\$([\\s\\S]+?)\\$\\$/g, (_, tex) => {
        const idx = mathTokens.length;
        try {
          mathTokens.push(katex.renderToString(tex.trim(), { displayMode: true, throwOnError: false }));
        } catch {
          mathTokens.push("<pre>" + esc(tex) + "</pre>");
        }
        return "@@MATH_BLOCK_" + idx + "@@";
      });
      md = md.replace(/(^|[^$\\\\])\\$([^\\s$\\n][^$\\n]*?[^\\s$\\n]|[^\\s$\\n])\\$(?!\\d)/g, (full, pre, tex) => {
        // Avoid mis-parsing currency amounts like "$5 ... $20"
        if (/^\\d+(?:[.,]\\d+)?$/.test(tex.trim())) return full;
        const idx = mathTokens.length;
        try {
          mathTokens.push(katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false }));
        } catch {
          mathTokens.push("<code>" + esc(tex) + "</code>");
        }
        return pre + "@@MATH_BLOCK_" + idx + "@@";
      });
      md = restoreCode(md);
    }

    let html = window.marked ? marked.parse(md, { gfm: true, breaks: true }) : fallbackMarkdownToHtml(md);
    html = html.replace(/@@MATH_BLOCK_(\\d+)@@/g, (_, idx) => mathTokens[Number(idx)] || "");
    out.innerHTML = html;

    const codeBlocks = out.querySelectorAll("pre > code.language-mermaid");
    for (let i = 0; i < codeBlocks.length; i++) {
      const pre = codeBlocks[i].parentElement;
      const div = document.createElement("div");
      div.className = "mermaid";
      div.textContent = codeBlocks[i].textContent;
      pre.replaceWith(div);
    }
    if (out.querySelector(".mermaid")) {
      if (!window.mermaid) {
        try {
          if (!window.__mermaidLoadPromise__) {
            window.__mermaidLoadPromise__ = new Promise((resolve, reject) => {
              const s = document.createElement("script");
              s.src = "/cooperation/vendor/mermaid.min.js";
              s.onload = () => resolve(window.mermaid);
              s.onerror = () => reject(new Error("mermaid load failed"));
              document.head.appendChild(s);
            }).catch((err) => {
              window.__mermaidLoadPromise__ = null;
              throw err;
            });
          }
          await window.__mermaidLoadPromise__;
        } catch (err) {
          console.warn("Mermaid lazy-load warning:", err);
        }
      }
      if (window.mermaid) {
        try {
          const curTheme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "neutral";
          mermaid.initialize({ startOnLoad: false, theme: curTheme, securityLevel: "strict" });
          await mermaid.run({ nodes: out.querySelectorAll(".mermaid") });
        } catch (err) {
          console.warn("Mermaid render warning:", err);
        }
      }
    }
    renderPreviewOutline();
    window.__COOPERATION_HUD__?.enhancePreview?.();
  }

  const OUTLINE_STAR_KEY = "chouchoupaw_outline_stars_v1";
  let outlineStarredOnly = false;
  let lastDeepResearchData = null;

  function loadOutlineStars() {
    try { return new Set(JSON.parse(localStorage.getItem(OUTLINE_STAR_KEY) || "[]")); } catch { return new Set(); }
  }
  function saveOutlineStars(set) {
    try { localStorage.setItem(OUTLINE_STAR_KEY, JSON.stringify([...set].slice(-200))); } catch {}
  }

  function extractDeepResearch(rawMd, renderedEl) {
    const text = String(rawMd || "");
    const thoughts = [];

    // 1) Extract <thought>...</thought> or <details>...</details> reasoning blocks
    const thoughtTagRe = /<(?:thought|thinking)>([\\s\\S]*?)<\\/(?:thought|thinking)>/gi;
    let tm;
    while ((tm = thoughtTagRe.exec(text)) !== null) {
      const body = tm[1].trim();
      if (body) thoughts.push({ title: "思考过程", body: body.slice(0, 1200) });
    }
    const detailsRe = /<details[^>]*>([\\s\\S]*?)<\\/details>/gi;
    let dm;
    while ((dm = detailsRe.exec(text)) !== null) {
      const inner = dm[1].trim();
      const sumMatch = inner.match(/<summary[^>]*>([\\s\\S]*?)<\\/summary>/i);
      const title = sumMatch ? sumMatch[1].replace(/<[^>]+>/g, "").trim() : "折叠研究步骤";
      const body = inner.replace(/<summary[^>]*>[\\s\\S]*?<\\/summary>/i, "").replace(/<[^>]+>/g, "").trim();
      if (body) thoughts.push({ title, body: body.slice(0, 1200) });
    }
    // 2) Extract Markdown sections titled Thinking / Research Plan / 思考过程 / 研究步骤
    const secRe = /^#{1,3}\\s+([^\\n]*(?:思考|推理|研究计划|研究步骤|Research Plan|Thinking|Reasoning)[^\\n]*)\\n([\\s\\S]*?)(?=\\n#{1,3}\\s+|\\s*$)/gim;
    let sm;
    while ((sm = secRe.exec(text)) !== null) {
      const title = sm[1].trim();
      const body = sm[2].trim();
      if (body) thoughts.push({ title, body: body.slice(0, 1200) });
    }

    // 3) Extract all reference sources (Markdown links, rendered anchors, and bare URLs)
    const sourcesMap = new Map();
    const addSource = (href, label) => {
      const cleanUrl = String(href || "").trim().replace(/[),.;:!?]+$/, "");
      if (!/^https?:\\/\\//i.test(cleanUrl)) return;
      if (sourcesMap.has(cleanUrl)) return;
      let host = "";
      try { host = new URL(cleanUrl).hostname.replace(/^www\\./, ""); } catch {}
      const cleanLabel = String(label || "").trim() || host || cleanUrl.slice(0, 48);
      sourcesMap.set(cleanUrl, { url: cleanUrl, label: cleanLabel, host });
    };

    const mdLinkRe = /\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g;
    let lm;
    while ((lm = mdLinkRe.exec(text)) !== null) {
      addSource(lm[2], lm[1]);
    }
    if (renderedEl) {
      renderedEl.querySelectorAll('a[href^="http"]').forEach((a) => {
        addSource(a.getAttribute("href"), a.textContent);
      });
    }
    const bareUrlRe = /(?:^|[\\s(（\\[【])(https?:\\/\\/[^\\s)）\\]】"'<>]+)/g;
    let um;
    while ((um = bareUrlRe.exec(text)) !== null) {
      addSource(um[1], "");
    }
    const sources = [...sourcesMap.values()];

    // 4) Extract images, Mermaid diagrams, and display formulas
    const images = [];
    const imgRe = /!\\[([^\\]]*)\\]\\(([^)]+)\\)/g;
    let im;
    while ((im = imgRe.exec(text)) !== null) {
      images.push({ alt: im[1].trim() || "image", src: im[2].trim() });
    }
    const mermaidCount = (text.match(/\`\`\`mermaid\\b/gi) || []).length;
    const formulaCount = (text.match(/\\$\\$[\\s\\S]+?\\$\\$/g) || []).length;

    return { thoughts, sources, images, mermaidCount, formulaCount };
  }

  function renderDeepResearchPanel(forceShow = false) {
    const panel = document.getElementById("deepResearchPanel");
    if (!panel) return;
    const rawMd = document.getElementById("mdInput")?.value || "";
    const out = document.getElementById("mdOutput");
    const data = extractDeepResearch(rawMd, out);
    lastDeepResearchData = data;

    if (!forceShow && panel.style.display === "none") return;
    panel.style.display = "flex";

    const thoughtsHtml = data.thoughts.length
      ? data.thoughts.map((t, i) =>
          '<div style="font-size:11px;line-height:1.45;padding:4px 0;border-bottom:1px dashed var(--border);">' +
          '<div style="font-weight:600;color:var(--text);">' + (i + 1) + '. ' + esc(t.title) + '</div>' +
          '<div style="color:var(--muted);white-space:pre-wrap;margin-top:2px;">' + esc(t.body.slice(0, 220)) + (t.body.length > 220 ? '…' : '') + '</div>' +
          '</div>'
        ).join("")
      : '<div class="card-meta">未检测到 &lt;thought&gt; / &lt;details&gt; 或“思考过程 / 研究步骤”段落</div>';

    const sourcesHtml = data.sources.length
      ? data.sources.slice(0, 25).map((s, i) =>
          '<a class="outline-source-link" href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(s.url) + '">' +
          (i + 1) + '. ' + esc(s.label) + (s.host ? ' <span style="color:var(--muted);">(' + esc(s.host) + ')</span>' : '') +
          '</a>'
        ).join("")
      : '<div class="card-meta">正文未检测到外部参考链接</div>';

    const assetsSummary = [
      'Mermaid 图表：<b>' + data.mermaidCount + '</b>',
      '图片资产：<b>' + data.images.length + '</b>',
      '块级公式：<b>' + data.formulaCount + '</b>',
    ].join(' · ');

    panel.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
        '<div style="font-size:12.5px;font-weight:600;">Deep Research 结构化提取 · ' +
          '<span class="card-meta" style="font-weight:400;">思考 ' + data.thoughts.length + ' 段 / 来源 ' + data.sources.length + ' 条 / 图表 ' + (data.mermaidCount + data.images.length) + ' 项</span>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          '<button id="btnAppendSourcesMd" class="btn xs" type="button">追加来源清单到正文</button>' +
          '<button id="btnCopyResearchSources" class="btn xs" type="button">复制来源清单</button>' +
          '<button id="btnPanelExportBundle" class="btn xs primary" type="button">' + ICON_PACKAGE + '<span>导出带图归档包</span></button>' +
          '<button id="btnCloseResearchPanel" class="btn xs" type="button">收起</button>' +
        '</div>' +
      '</div>' +
      '<div class="research-grid">' +
        '<div class="research-box"><div class="research-box-title"><span class="research-box-heading">' + ICON_LAYERS + '<span>思考与研究过程</span></span><span>' + data.thoughts.length + '</span></div>' + thoughtsHtml + '</div>' +
        '<div class="research-box"><div class="research-box-title"><span class="research-box-heading">' + ICON_LINK + '<span>参考来源清单</span></span><span>' + data.sources.length + '</span></div>' + sourcesHtml + '</div>' +
        '<div class="research-box"><div class="research-box-title"><span class="research-box-heading">' + ICON_CHART + '<span>图表与视觉资产</span></span><span>' + (data.mermaidCount + data.images.length + data.formulaCount) + '</span></div>' +
          '<div style="font-size:11.5px;color:var(--preview-sub);line-height:1.6;">' + assetsSummary + '</div>' +
          '<div class="card-meta">点击「导出带图归档包」将自动把 Mermaid SVG、正文图片与 sources.json 打包到 ~/Documents/GeminiExports（含 ZIP）。</div>' +
        '</div>' +
      '</div>';

    document.getElementById("btnCloseResearchPanel").onclick = () => {
      panel.style.display = "none";
    };
    document.getElementById("btnCopyResearchSources").onclick = async () => {
      if (!data.sources.length) return toast("当前没有可复制的参考来源");
      const listText = data.sources.map((s, i) => (i + 1) + ". [" + s.label + "](" + s.url + ")").join("\\n");
      await copyText(listText);
      toast("已复制 " + data.sources.length + " 条参考来源");
    };
    document.getElementById("btnAppendSourcesMd").onclick = async () => {
      if (!data.sources.length) return toast("当前没有可追加的参考来源");
      const inp = document.getElementById("mdInput");
      const block = "\\n\\n## 参考来源\\n\\n" + data.sources.map((s, i) => (i + 1) + ". [" + s.label + "](" + s.url + ")").join("\\n") + "\\n";
      inp.value = (inp.value || "").trimEnd() + block;
      await renderMarkdownPreview();
      toast("已将 " + data.sources.length + " 条参考来源追加到正文末尾");
    };
    document.getElementById("btnPanelExportBundle").onclick = () => exportResearchBundle();
  }

  async function exportResearchBundle() {
    const rawMd = document.getElementById("mdInput")?.value || "";
    if (!rawMd.trim()) return toast("请先加载或粘贴内容再导出归档包");
    await renderMarkdownPreview();
    const out = document.getElementById("mdOutput");
    const data = extractDeepResearch(rawMd, out);
    const mermaidSvgs = [...out.querySelectorAll(".mermaid svg")].map((svg) => svg.outerHTML);
    const firstHeading = rawMd.match(/^#\s+(.+)$/m);
    const title = firstHeading ? firstHeading[1].trim() : ("gemini-research-" + new Date().toISOString().slice(0, 10));

    toast("正在打包正文、来源清单与图片/SVG 资产...");
    try {
      const res = await api("/api/cooperation/preview/export-bundle", {
        method: "POST",
        body: JSON.stringify({
          title,
          markdown: rawMd,
          sources: data.sources,
          thoughts: data.thoughts,
          mermaid_svgs: mermaidSvgs,
        }),
      });
      toast("归档包已保存（含 " + res.asset_count + " 个图表/图片资产）: " + (res.zip_path || res.dir_path).split("/").pop());
    } catch (err) {
      toast("导出归档包失败：" + err.message);
    }
  }

  function renderPreviewOutline() {
    const outlineEl = document.getElementById("previewOutline");
    const out = document.getElementById("mdOutput");
    if (!outlineEl || !out) return;

    const stars = loadOutlineStars();
    const turnPattern = /^(?:用户|你|提问|问题|User|You|Prompt|Question|Q\\d+|Turn\\s*\\d+|第\\s*\\d+\\s*轮)\\s*[:：\\-—]?/i;
    const nodes = [];
    let turnNum = 0;

    // Scan headings AND conversation turn markers in document order
    out.querySelectorAll("h1, h2, h3, p, blockquote").forEach((el) => {
      const tag = el.tagName.toLowerCase();
      const text = (el.textContent || "").trim().replace(/\\s+/g, " ");
      if (!text) return;

      if (tag === "h1" || tag === "h2" || tag === "h3") {
        const isTurn = turnPattern.test(text);
        if (isTurn) turnNum += 1;
        nodes.push({
          el,
          lv: Number(tag.slice(1)) || 1,
          text,
          isTurn,
          turnIndex: isTurn ? turnNum : 0,
        });
      } else if ((tag === "p" || tag === "blockquote") && text.length <= 240 && turnPattern.test(text)) {
        // Avoid duplicating if parent blockquote already matched
        if (tag === "p" && el.closest("blockquote")) return;
        turnNum += 1;
        nodes.push({
          el,
          lv: 1,
          text,
          isTurn: true,
          turnIndex: turnNum,
        });
      }
    });

    const researchData = extractDeepResearch(document.getElementById("mdInput")?.value || "", out);
    lastDeepResearchData = researchData;
    const sources = researchData.sources;

    const visibleNodes = nodes
      .map((n, idx) => {
        const hid = "md-sec-" + idx;
        n.el.id = hid;
        const starKey = n.text.slice(0, 60);
        return { ...n, hid, starKey, isStarred: stars.has(starKey) };
      })
      .filter((n) => !outlineStarredOnly || n.isStarred);

    const starredCount = nodes.filter((n) => stars.has(n.text.slice(0, 60))).length;

    let html =
      '<div class="outline-head">' +
        '<span class="outline-head-title">' + ICON_PIN + '<span>时间轴 (' + nodes.length + ')</span></span>' +
        '<button id="btnToggleOutlineStarFilter" class="outline-filter-btn ' + (outlineStarredOnly ? "active" : "") + '" type="button" title="仅显示已星标的重点节点">' + ICON_STAR_ON + '<span>' + starredCount + '</span></button>' +
      '</div>';

    if (!visibleNodes.length) {
      html += '<div class="card-meta" style="padding:4px 0;">' +
        (outlineStarredOnly ? '暂无星标重点（点击节点右侧星标即可收藏）' : '暂无标题或对话轮次节点（支持 # 标题及「用户：/ User:」自动解析）') +
        '</div>';
    } else {
      html += '<div class="outline-list">' + visibleNodes.map((n) => {
        return '<div class="outline-item lv-' + n.lv + (n.isTurn ? " is-turn" : "") + (n.isStarred ? " starred" : "") + '" data-scroll-id="' + n.hid + '" title="' + esc(n.text) + '">' +
          '<span class="outline-dot"></span>' +
          (n.isTurn ? '<span class="outline-turn-tag">Q' + n.turnIndex + '</span>' : '') +
          '<span class="outline-label">' + esc(n.text) + '</span>' +
          '<button class="outline-star" type="button" data-star-key="' + esc(n.starKey) + '" title="星标重点">' + (n.isStarred ? ICON_STAR_ON : ICON_STAR_OFF) + '</button>' +
          '</div>';
      }).join("") + '</div>';
    }

    if (sources.length) {
      html += '<div class="outline-sources">' +
        '<div class="outline-head" style="border-bottom:none;padding-bottom:2px;"><span class="outline-head-title">' + ICON_LINK + '<span>来源 (' + sources.length + ')</span></span>' +
        '<button id="btnCopyOutlineSources" class="btn xs" type="button">复制</button></div>' +
        sources.slice(0, 12).map((s, idx) =>
          '<a class="outline-source-link" href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(s.url) + '">' + (idx + 1) + '. ' + esc(s.label) + '</a>'
        ).join("") +
        '</div>';
    }

    outlineEl.innerHTML = html;

    const filterBtn = document.getElementById("btnToggleOutlineStarFilter");
    if (filterBtn) {
      filterBtn.onclick = () => {
        outlineStarredOnly = !outlineStarredOnly;
        renderPreviewOutline();
      };
    }

    const syncActiveDot = () => {
      const boxRect = out.getBoundingClientRect();
      let activeId = visibleNodes[0]?.hid || "";
      for (const n of visibleNodes) {
        const r = n.el.getBoundingClientRect();
        if (r.top - boxRect.top <= 48) {
          activeId = n.hid;
        }
      }
      outlineEl.querySelectorAll("[data-scroll-id]").forEach((row) => {
        row.classList.toggle("active", row.dataset.scrollId === activeId);
      });
    };
    out.onscroll = syncActiveDot;
    syncActiveDot();

    outlineEl.querySelectorAll("[data-scroll-id]").forEach((row) => {
      row.onclick = (e) => {
        if (e.target && e.target.closest("[data-star-key]")) return;
        const target = document.getElementById(row.dataset.scrollId);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
          outlineEl.querySelectorAll("[data-scroll-id]").forEach((r) => r.classList.toggle("active", r === row));
        }
      };
    });
    outlineEl.querySelectorAll("[data-star-key]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const k = btn.dataset.starKey;
        const next = loadOutlineStars();
        if (next.has(k)) next.delete(k);
        else next.add(k);
        saveOutlineStars(next);
        renderPreviewOutline();
      };
    });
    const copySrcBtn = document.getElementById("btnCopyOutlineSources");
    if (copySrcBtn) {
      copySrcBtn.onclick = async () => {
        const listText = sources.map((s, idx) => (idx + 1) + ". [" + s.label + "](" + s.url + ")").join("\\n");
        await copyText(listText);
        toast("已复制 " + sources.length + " 条参考来源");
      };
    }
    renderDeepResearchPanel(false);
  }

  function cleanGeminiMarkdown(raw) {
    let s = String(raw || "");
    let fixes = 0;
    const beforeZero = s;
    s = s.replace(/[\\u200B-\\u200D\\uFEFF]/g, "");
    if (s !== beforeZero) fixes += 1;

    // Normalize LaTeX \\[...\\] and \\(...\\) to $$...$$ and $...$
    const beforeTex = s;
    s = s.replace(/\\\\\\[([\\s\\S]+?)\\\\\\]/g, (_, inner) => "$$" + inner.trim() + "$$");
    s = s.replace(/\\\\\\((.+?)\\\\\\)/g, (_, inner) => "$" + inner.trim() + "$");
    if (s !== beforeTex) fixes += 1;

    // Fix Gemini CJK bold quirks like **「文字」** or **文字：** adjacent to CJK punctuation
    const beforeBold = s;
    s = s.replace(/\\*\\*\\s+([^\\n*]+?)\\s+\\*\\*/g, "**$1**");
    s = s.replace(/([\\u4e00-\\u9fa5])\\*\\*([「『（《【“‘][^\\n*]+?[」』）》】”’])\\*\\*/g, "$1 **$2**");
    s = s.replace(/\\*\\*([^\\n*]+?[：:，,。！？!?])\\*\\*([\\u4e00-\\u9fa5])/g, "**$1** $2");
    if (s !== beforeBold) fixes += 1;

    // Collapse excessive blank lines & normalize CRLF
    const beforeSpace = s;
    s = s.replace(/\\r\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim();
    if (s !== beforeSpace) fixes += 1;

    return { text: s, fixes };
  }

  async function copyWordMathContent() {
    const raw = document.getElementById("mdInput").value || "";
    if (!raw.trim()) return toast("请先输入或读取包含公式的内容");
    if (!window.katex) return toast("离线状态下 KaTeX 未加载，无法转换 MathML");

    let formulaCount = 0;
    const toMathMl = (tex, displayMode) => {
      formulaCount += 1;
      try {
        const rendered = katex.renderToString(tex.trim(), { output: "mathml", displayMode, throwOnError: false });
        const m = rendered.match(/<math[\\s\\S]*?<\\/math>/i);
        return m ? m[0] : rendered;
      } catch {
        return esc(tex);
      }
    };

    const mathTokens = [];
    let body = raw
      .replace(/\\$\\$([\\s\\S]+?)\\$\\$/g, (_, tex) => {
        const idx = mathTokens.length;
        mathTokens.push('<p>' + toMathMl(tex, true) + '</p>');
        return "@@WORD_MATH_" + idx + "@@";
      })
      .replace(/(^|[^$])\\$([^\\n$]+?)\\$/g, (_, pre, tex) => {
        const idx = mathTokens.length;
        mathTokens.push(toMathMl(tex, false));
        return pre + "@@WORD_MATH_" + idx + "@@";
      });

    if (formulaCount === 0) {
      return toast("当前内容中未检测到 $...$ 或 $$...$$ 公式");
    }

    let html = window.marked ? marked.parse(body) : fallbackMarkdownToHtml(body);
    html = html.replace(/@@WORD_MATH_(\\d+)@@/g, (_, idx) => mathTokens[Number(idx)] || "");
    const fullHtml = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' + html + '</body></html>';
    const plainMathMl = mathTokens.map((m) => m.replace(/^<p>|<\\/p>$/g, "")).join("\\n\\n");

    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([fullHtml], { type: "text/html" }),
            "text/plain": new Blob([plainMathMl], { type: "text/plain" }),
          }),
        ]);
        toast("已复制 Word 可编辑公式（共 " + formulaCount + " 处 MathML），直接粘贴到 Word 即可");
        return;
      }
    } catch {}
    await copyText(plainMathMl);
    toast("已复制 " + formulaCount + " 处 MathML 公式源码，可直接粘贴到 Word");
  }

  document.getElementById("btnCleanMd").onclick = async () => {
    const inp = document.getElementById("mdInput");
    const { text, fixes } = cleanGeminiMarkdown(inp.value);
    inp.value = text;
    await renderMarkdownPreview();
    toast(fixes > 0 ? ("已清洗并修复 " + fixes + " 类 Markdown/公式格式问题") : "格式已规范，无需清洗");
  };
  document.getElementById("btnCopyWordMath").onclick = copyWordMathContent;
  document.getElementById("btnDeepResearch").onclick = async () => {
    await renderMarkdownPreview();
    const panel = document.getElementById("deepResearchPanel");
    if (panel && panel.style.display !== "none") {
      panel.style.display = "none";
    } else {
      renderDeepResearchPanel(true);
    }
  };
  document.getElementById("btnExportBundle").onclick = () => exportResearchBundle();

  document.getElementById("btnCopyMd").onclick = async () => {
    await copyText(document.getElementById("mdInput").value);
    toast("已复制 Markdown");
  };
  document.getElementById("btnExportPdf").onclick = async () => {
    await renderMarkdownPreview();
    window.print();
  };
  document.getElementById("btnExportPng").onclick = async () => {
    if (!window.html2canvas) return toast("离线状态下 html2canvas 未加载，请改用导出 PDF");
    await renderMarkdownPreview();
    toast("正在生成高清长图...");
    try {
      const canvas = await html2canvas(document.getElementById("mdOutput"), {
        backgroundColor: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#F2EDE2",
        scale: 2,
        useCORS: true,
        logging: false,
      });
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = "gemini-preview-" + new Date().toISOString().slice(0, 10) + ".png";
      a.click();
      toast("已导出高清长图 PNG");
    } catch (err) {
      toast("导出长图失败：" + err.message);
    }
  };
  document.getElementById("btnExportSvg").onclick = () => {
    const svg = document.querySelector("#mdOutput .mermaid svg");
    if (!svg) return toast("当前预览中没有 Mermaid 图表");
    const blob = new Blob([svg.outerHTML], { type: "image/svg+xml;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "gemini-diagram.svg";
    a.click();
    toast("已导出 SVG");
  };

  // ===== UNIFIED LOCAL VOICE-TO-TEXT BRIDGE (MAC SWIFT SPEECH + WINDOWS SYSTEM.SPEECH) =====
  (() => {
    const micBtn = document.getElementById("btnQueueVoice");
    const micLbl = document.getElementById("btnQueueVoiceLabel");
    const inlineVoiceBarEl = document.getElementById("queueVoiceInlineBar");
    const composerFooterEl = inlineVoiceBarEl?.closest?.(".unified-composer-footer") || document.querySelector(".unified-composer-footer");
    const noticeEl = document.getElementById("queueVoiceNotice");
    const inputEl = document.getElementById("queueInput");
    if (!micBtn || !inputEl) return;

    const isMacPlatform = /mac|darwin/i.test(String(navigator.platform || navigator.userAgent || ""));
    const isWinPlatform = /win/i.test(String(navigator.platform || navigator.userAgent || ""));
    const fallbackShortcutHint = isWinPlatform
      ? "系统听写兜底：按 Win+H"
      : (isMacPlatform ? "系统听写兜底：连按两下 Fn" : "系统听写兜底：Mac 连按两下 Fn / Windows Win+H");

    const VOICE_DRAFT_STORAGE_KEY = "gc_queue_draft_v1";
    const VOICE_WAVE_DEFAULT_BARS = 96;
    const voiceCtrl = __gcComposerState.createVoiceComposerController();
    const isLikelyVoiceSegmentReset = __gcComposerState.isLikelyVoiceSegmentReset;
    let voiceListening = false;
    let voiceStarting = false;
    let voiceBackendMode = window.webkit?.messageHandlers?.speechBridge ? "mac_native" : "unknown";
    let voiceElapsedSec = 0;
    let voiceTimer = null;
    let voiceWaveFallbackTimer = null;
    let voiceWaveResizeObserver = null;
    let voiceLastLevelAt = 0;
    let voiceWaveSamples = new Array(VOICE_WAVE_DEFAULT_BARS).fill(0);
    let isApplyingVoiceText = false;
    let isInputComposing = false;
    let voiceReanchorTimer = null;

    function clearVoiceReanchorTimer() {
      if (voiceReanchorTimer) {
        clearTimeout(voiceReanchorTimer);
        voiceReanchorTimer = null;
      }
    }

    function saveQueueDraft(val) {
      if (typeof window.__gcSaveQueueDraft === "function") {
        window.__gcSaveQueueDraft(val);
        return;
      }
      try {
        const str = String(val || "");
        if (str) localStorage.setItem(VOICE_DRAFT_STORAGE_KEY, str);
        else localStorage.removeItem(VOICE_DRAFT_STORAGE_KEY);
      } catch {}
    }

    // Restore unsent draft on page boot so reloads/tab switches never drop user edits
    try {
      const savedDraft = localStorage.getItem(VOICE_DRAFT_STORAGE_KEY);
      if (savedDraft && !String(inputEl.value || "").trim()) {
        inputEl.value = savedDraft;
      }
    } catch {}

    function hasMacNativeSpeech() {
      return Boolean(window.webkit?.messageHandlers?.speechBridge);
    }

    function setMicVisualState(listening) {
      voiceListening = Boolean(listening);
      micBtn.classList.toggle("is-recording", voiceListening);
      micBtn.setAttribute("aria-pressed", voiceListening ? "true" : "false");
      if (composerFooterEl) {
        composerFooterEl.classList.toggle("is-voice-recording", voiceListening);
      }
      if (micLbl) micLbl.textContent = "语音";
      micBtn.title = "本地语音转文字（不上传录音）· " + fallbackShortcutHint;
    }

    function hideVoiceNotice() {
      if (!noticeEl) return;
      noticeEl.style.display = "none";
      noticeEl.innerHTML = "";
      noticeEl.className = "queue-voice-banner";
    }

    function disconnectVoiceWaveObserver() {
      if (voiceWaveResizeObserver) {
        try { voiceWaveResizeObserver.disconnect(); } catch {}
        voiceWaveResizeObserver = null;
      }
    }

    function hideVoiceListeningBar() {
      stopVoiceTimer();
      stopVoiceWaveFallback();
      disconnectVoiceWaveObserver();
      if (composerFooterEl) {
        composerFooterEl.classList.remove("is-voice-recording");
      }
      if (!inlineVoiceBarEl) return;
      inlineVoiceBarEl.style.display = "none";
      inlineVoiceBarEl.innerHTML = "";
      inlineVoiceBarEl.className = "queue-voice-inline-pill";
    }

    function formatVoiceDuration(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return m + ":" + String(r).padStart(2, "0");
    }

    function computeWaveBarCount(waveEl) {
      const w = waveEl ? Math.floor(waveEl.clientWidth || waveEl.getBoundingClientRect().width || 0) : 0;
      if (w <= 0) return VOICE_WAVE_DEFAULT_BARS;
      const innerW = Math.max(0, w - 4);
      // 2px bar + 2px gap (4px pitch) fills 100% of available width densely without sparse dots
      return Math.max(4, Math.min(280, Math.floor((innerW + 2) / 4)));
    }

    function renderVoiceWaveBars() {
      const waveEl = inlineVoiceBarEl?.querySelector("[data-voice-wave]");
      if (!waveEl) return;
      const bars = waveEl.children;
      const n = Math.min(bars.length, voiceWaveSamples.length);
      for (let i = 0; i < n; i++) {
        const amp = Math.max(0, Math.min(1, Number(voiceWaveSamples[i]) || 0));
        if (amp <= 0.01) {
          bars[i].style.height = "2px";
          bars[i].style.opacity = "0.45";
        } else {
          const px = Math.round(3 + amp * 15);
          bars[i].style.height = px + "px";
          bars[i].style.opacity = (0.62 + amp * 0.38).toFixed(2);
        }
      }
    }

    function syncVoiceWaveBarCount() {
      const waveEl = inlineVoiceBarEl?.querySelector("[data-voice-wave]");
      if (!waveEl) return;
      const targetCount = computeWaveBarCount(waveEl);
      if (waveEl.children.length === targetCount && voiceWaveSamples.length === targetCount) return;
      if (voiceWaveSamples.length < targetCount) {
        const pad = new Array(targetCount - voiceWaveSamples.length).fill(0);
        voiceWaveSamples = pad.concat(voiceWaveSamples);
      } else if (voiceWaveSamples.length > targetCount) {
        voiceWaveSamples = voiceWaveSamples.slice(voiceWaveSamples.length - targetCount);
      }
      waveEl.innerHTML = Array.from({ length: targetCount }, () => "<span></span>").join("");
      renderVoiceWaveBars();
    }

    function pushVoiceWaveSample(rms) {
      const clamped = Math.max(0, Math.min(1, Number(rms) || 0));
      // Silence settles cleanly into a flat dense baseline (0); speech rises dynamically with volume
      const shaped = clamped > 0.02 ? Math.min(1, Math.pow(clamped, 0.68)) : 0;
      if (!voiceWaveSamples.length) voiceWaveSamples = new Array(VOICE_WAVE_DEFAULT_BARS).fill(0);
      voiceWaveSamples.shift();
      voiceWaveSamples.push(shaped);
      renderVoiceWaveBars();
    }

    function startVoiceWaveFallback() {
      stopVoiceWaveFallback();
      voiceWaveFallbackTimer = setInterval(() => {
        if (!voiceListening) return;
        if (Date.now() - voiceLastLevelAt > 240) {
          pushVoiceWaveSample(0);
        }
      }, 120);
    }

    function stopVoiceWaveFallback() {
      if (voiceWaveFallbackTimer) {
        clearInterval(voiceWaveFallbackTimer);
        voiceWaveFallbackTimer = null;
      }
    }

    function startVoiceTimer() {
      stopVoiceTimer();
      voiceTimer = setInterval(() => {
        voiceElapsedSec += 1;
        const el = inlineVoiceBarEl?.querySelector("[data-voice-timer]");
        if (el) el.textContent = formatVoiceDuration(voiceElapsedSec);
      }, 1000);
    }

    function stopVoiceTimer() {
      if (voiceTimer) {
        clearInterval(voiceTimer);
        voiceTimer = null;
      }
    }

    async function cancelVoiceInput() {
      stopVoiceTimer();
      stopVoiceWaveFallback();
      const res = voiceCtrl.cancelSession();
      clearVoiceReanchorTimer();
      if (res.restored) {
        const isQueueVisible = Boolean(document.getElementById("view-queue")?.classList.contains("active"));
        isApplyingVoiceText = true;
        try {
          inputEl.value = res.value;
          saveQueueDraft(res.value);
          if (isQueueVisible) {
            try {
              inputEl.focus();
              inputEl.setSelectionRange(res.caret, res.caret);
            } catch {}
          }
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        } finally {
          isApplyingVoiceText = false;
        }
      }
      if (res.shouldStopNative || voiceListening || voiceStarting) {
        if (hasMacNativeSpeech()) {
          window.webkit.messageHandlers.speechBridge.postMessage({ action: "stop" });
        } else if (voiceBackendMode === "win_http") {
          try {
            await api("/api/cooperation/speech/stop", { method: "POST", body: JSON.stringify({}) });
          } catch {}
        }
      }
      voiceElapsedSec = 0;
      setMicVisualState(false);
      hideVoiceListeningBar();
      hideVoiceNotice();
    }

    function showVoiceListeningBanner() {
      if (!inlineVoiceBarEl) return;
      hideVoiceNotice();
      if (composerFooterEl) {
        composerFooterEl.classList.add("is-voice-recording");
      }
      // Avoid recreating the inline bar DOM if already rendered in listening mode
      if (inlineVoiceBarEl.classList.contains("is-listening") && inlineVoiceBarEl.style.display === "flex") {
        syncVoiceWaveBarCount();
        return;
      }
      voiceWaveSamples = new Array(VOICE_WAVE_DEFAULT_BARS).fill(0);
      const barsHtml = Array.from({ length: VOICE_WAVE_DEFAULT_BARS }, () => "<span></span>").join("");
      const stopSvg = '<svg width="8" height="8" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2.4"/></svg>';
      inlineVoiceBarEl.className = "queue-voice-inline-pill is-listening";
      inlineVoiceBarEl.innerHTML =
        '<span class="voice-pill-meta">' +
          '<span class="voice-pill-rec-dot" aria-hidden="true"></span>' +
          '<span class="voice-pill-timer" data-voice-timer="1">' + esc(formatVoiceDuration(voiceElapsedSec)) + '</span>' +
        '</span>' +
        '<span class="voice-pill-wave" data-voice-wave="1" aria-hidden="true">' + barsHtml + '</span>' +
        '<button type="button" class="voice-pill-btn voice-pill-stop" data-voice-stop="1" title="停止录音" aria-label="停止录音">' + stopSvg + '</button>';
      inlineVoiceBarEl.style.display = "flex";
      syncVoiceWaveBarCount();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => syncVoiceWaveBarCount());
      }
      disconnectVoiceWaveObserver();
      if (typeof ResizeObserver !== "undefined") {
        const waveEl = inlineVoiceBarEl.querySelector("[data-voice-wave]");
        if (waveEl) {
          voiceWaveResizeObserver = new ResizeObserver(() => syncVoiceWaveBarCount());
          voiceWaveResizeObserver.observe(waveEl);
        }
      }
      inlineVoiceBarEl.querySelector("[data-voice-discard]")?.addEventListener("click", () => {
        cancelVoiceInput();
      });
      inlineVoiceBarEl.querySelector("[data-voice-stop]")?.addEventListener("click", () => {
        stopVoiceTimer();
        stopVoiceWaveFallback();
        stopVoiceInput();
      });
      startVoiceTimer();
      startVoiceWaveFallback();
    }

    function showVoiceErrorBanner({ message = "", settingsPath = "", target = "", canOpenSettings = false } = {}) {
      if (!noticeEl) return;
      const msg = String(message || "本地语音识别不可用").trim();
      const pathHtml = settingsPath
        ? '<span class="voice-banner-path">路径：' + esc(settingsPath) + '</span>'
        : '';
      const openBtnHtml = canOpenSettings
        ? '<button type="button" class="btn xs primary" data-voice-open-settings="' + esc(target || "microphone") + '">打开系统设置</button>'
        : '';
      noticeEl.className = "queue-voice-banner is-error";
      noticeEl.innerHTML =
        '<div class="voice-banner-text">' +
          '<div class="voice-banner-msg">' + esc(msg) + '</div>' +
          '<div class="voice-banner-sub">' +
            pathHtml +
            '<span>' + esc(fallbackShortcutHint) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="voice-banner-acts">' +
          openBtnHtml +
          '<button type="button" class="btn xs ghost" data-voice-dismiss="1" aria-label="关闭提示">×</button>' +
        '</div>';
      noticeEl.style.display = "flex";
      noticeEl.querySelector("[data-voice-dismiss]")?.addEventListener("click", hideVoiceNotice);
      noticeEl.querySelector("[data-voice-open-settings]")?.addEventListener("click", async (ev) => {
        const tgt = ev.currentTarget?.dataset?.voiceOpenSettings || "microphone";
        if (hasMacNativeSpeech()) {
          window.webkit.messageHandlers.speechBridge.postMessage({ action: "open_settings", target: tgt });
          return;
        }
        try {
          await api("/api/cooperation/speech/open-settings", {
            method: "POST",
            body: JSON.stringify({ target: tgt }),
          });
        } catch (err) {
          toast("打开系统设置失败：" + (err?.message || err));
        }
      });
    }

    let lastKnownCaret = null; // { start, end, valLen }
    let lastVoiceAppliedCaret = null;

    function rememberInputCaret() {
      if (isApplyingVoiceText) return;
      if (typeof inputEl.selectionStart === "number" && typeof inputEl.selectionEnd === "number") {
        lastKnownCaret = {
          start: inputEl.selectionStart,
          end: inputEl.selectionEnd,
          valLen: String(inputEl.value || "").length,
        };
      }
    }

    function beginVoiceInsertSession() {
      const val = String(inputEl.value || "");
      const hasSel = typeof inputEl.selectionStart === "number" && typeof inputEl.selectionEnd === "number";
      const isQueueVisible = Boolean(document.getElementById("view-queue")?.classList.contains("active"));
      let start = val.length;
      let end = val.length;
      if (isQueueVisible && hasSel) {
        if (document.activeElement === inputEl) {
          start = inputEl.selectionStart;
          end = inputEl.selectionEnd;
        } else if (lastKnownCaret && lastKnownCaret.valLen === val.length) {
          start = Math.max(0, Math.min(val.length, lastKnownCaret.start));
          end = Math.max(start, Math.min(val.length, lastKnownCaret.end));
        } else {
          start = inputEl.selectionStart;
          end = inputEl.selectionEnd;
        }
      }
      lastVoiceAppliedCaret = start;
      return voiceCtrl.beginSession({
        currentValue: val,
        selectionStart: start,
        selectionEnd: end,
      });
    }

    function applyVoiceComposerOutput(out) {
      if (!out || !out.applied) return;
      const combined = String(out.value || "");
      const caret = Math.max(0, Math.min(combined.length, Number(out.caret) || 0));
      const isQueueVisible = Boolean(document.getElementById("view-queue")?.classList.contains("active"));
      isApplyingVoiceText = true;
      try {
        inputEl.value = combined;
        saveQueueDraft(combined);
        lastVoiceAppliedCaret = caret;
        lastKnownCaret = { start: caret, end: caret, valLen: combined.length };
        if (isQueueVisible) {
          try {
            inputEl.focus();
            inputEl.setSelectionRange(caret, caret);
          } catch {}
        }
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      } finally {
        isApplyingVoiceText = false;
      }
    }

    function performVoiceReanchor() {
      clearVoiceReanchorTimer();
      if (!voiceListening || isInputComposing) return;
      const val = String(inputEl.value || "");
      const hasSel = typeof inputEl.selectionStart === "number" && typeof inputEl.selectionEnd === "number";
      const start = hasSel ? inputEl.selectionStart : val.length;
      const end = hasSel ? inputEl.selectionEnd : val.length;
      lastVoiceAppliedCaret = start;
      lastKnownCaret = { start, end, valLen: val.length };
      const res = voiceCtrl.reanchorSession({
        currentValue: val,
        selectionStart: start,
        selectionEnd: end,
      });
      if (!res?.reanchored) return;
      if (hasMacNativeSpeech()) {
        window.webkit.messageHandlers.speechBridge.postMessage({
          action: "rotate",
          sessionId: res.sessionId,
        });
      }
    }

    function maybeReanchorOnCaretMove() {
      rememberInputCaret();
      if (isApplyingVoiceText || !voiceListening || isInputComposing) return;
      if (typeof inputEl.selectionStart !== "number" || typeof inputEl.selectionEnd !== "number") return;
      const s = inputEl.selectionStart;
      const e = inputEl.selectionEnd;
      if (lastVoiceAppliedCaret === null || s !== lastVoiceAppliedCaret || e !== lastVoiceAppliedCaret) {
        performVoiceReanchor();
      }
    }

    inputEl.addEventListener("mouseup", () => {
      setTimeout(maybeReanchorOnCaretMove, 0);
    });
    inputEl.addEventListener("click", () => {
      setTimeout(maybeReanchorOnCaretMove, 0);
    });
    inputEl.addEventListener("keyup", (e) => {
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(e.key)) {
        maybeReanchorOnCaretMove();
      } else {
        rememberInputCaret();
      }
    });
    inputEl.addEventListener("select", rememberInputCaret);
    inputEl.addEventListener("focus", rememberInputCaret);

    function scheduleVoiceReanchor() {
      clearVoiceReanchorTimer();
      if (!voiceListening || isInputComposing) return;
      voiceReanchorTimer = setTimeout(() => {
        performVoiceReanchor();
      }, 240);
    }

    inputEl.addEventListener("compositionstart", () => {
      isInputComposing = true;
      clearVoiceReanchorTimer();
      if (!isApplyingVoiceText && voiceListening) {
        voiceCtrl.onManualEdit();
      }
    });

    inputEl.addEventListener("compositionend", () => {
      isInputComposing = false;
      if (!isApplyingVoiceText && voiceListening) {
        scheduleVoiceReanchor();
      }
    });

    // Persist draft on manual edit, freeze current utterance anchor so stale partials
    // never overwrite/duplicate the edit, then smoothly re-anchor & rotate native task
    // so the user can keep speaking right after editing.
    inputEl.addEventListener("input", () => {
      const curVal = String(inputEl.value || "");
      saveQueueDraft(curVal);
      if (!isApplyingVoiceText) {
        voiceCtrl.onManualEdit();
        if (voiceListening && !isInputComposing) {
          scheduleVoiceReanchor();
        }
      }
    });

    async function resolveBackendMode() {
      if (hasMacNativeSpeech()) {
        voiceBackendMode = "mac_native";
        return voiceBackendMode;
      }
      if (voiceBackendMode === "win_http" || voiceBackendMode === "none") return voiceBackendMode;
      try {
        const st = await api("/api/cooperation/speech/status");
        voiceBackendMode = st?.supported ? "win_http" : "none";
      } catch {
        voiceBackendMode = "none";
      }
      return voiceBackendMode;
    }

    async function startVoiceInput() {
      if (voiceStarting) return;
      if (voiceListening) {
        await stopVoiceInput();
        return;
      }
      clearVoiceReanchorTimer();
      voiceStarting = true;
      try {
        const mode = await resolveBackendMode();
        if (mode === "none") {
          showVoiceErrorBanner({
            message: isMacPlatform
              ? "当前在浏览器中运行，本地语音识别需在 ChouChouPaw 桌面 App 内使用。"
              : "当前环境未启用本地语音识别桥，可直接使用系统听写快捷键。",
            settingsPath: isMacPlatform ? "系统设置 → 键盘 → 听写" : (isWinPlatform ? "设置 → 时间和语言 → 语音" : ""),
            canOpenSettings: false,
          });
          return;
        }
        hideVoiceNotice();
        voiceElapsedSec = 0;
        const { sessionId } = beginVoiceInsertSession();
        const locale = (document.documentElement.lang || "").toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
        if (mode === "mac_native") {
          window.webkit.messageHandlers.speechBridge.postMessage({
            action: "start",
            locale,
            silenceTimeoutMs: 0,
            keepAlive: true,
            sessionId,
          });
        } else {
          const r = await api("/api/cooperation/speech/start", {
            method: "POST",
            body: JSON.stringify({ locale, silenceTimeoutMs: 0, keepAlive: true, sessionId }),
          });
          if (!r?.ok) {
            voiceCtrl.resetOnError();
            showVoiceErrorBanner({ message: r?.error || "启动 Windows 本地语音识别失败" });
            return;
          }
          voiceCtrl.onState("listening", { sessionId });
          setMicVisualState(true);
          showVoiceListeningBanner();
        }
      } catch (err) {
        voiceCtrl.resetOnError();
        setMicVisualState(false);
        hideVoiceListeningBar();
        showVoiceErrorBanner({ message: "启动本地语音识别失败：" + (err?.message || err) });
      } finally {
        voiceStarting = false;
      }
    }

    async function stopVoiceInput({ force = false, invalidate = false } = {}) {
      clearVoiceReanchorTimer();
      const snap = voiceCtrl.getSnapshot();
      if (!force && !voiceListening && !voiceStarting && snap.phase === "idle") return;
      if (invalidate) {
        voiceCtrl.invalidateForSend();
      } else {
        voiceCtrl.requestStop();
      }
      if (hasMacNativeSpeech()) {
        window.webkit.messageHandlers.speechBridge.postMessage({ action: "stop" });
      } else if (voiceBackendMode === "win_http") {
        try {
          await api("/api/cooperation/speech/stop", { method: "POST", body: JSON.stringify({}) });
        } catch {}
      }
    }

    window.__gcStopVoiceInputIfActive = () => {
      clearVoiceReanchorTimer();
      const inv = voiceCtrl.invalidateForSend();
      if (voiceListening || voiceStarting || inv.shouldStopNative) {
        stopVoiceInput({ force: true });
        voiceElapsedSec = 0;
        setMicVisualState(false);
        hideVoiceListeningBar();
        hideVoiceNotice();
      } else {
        hideVoiceListeningBar();
      }
    };

    window.__gcSpeechBridgeEvent = (evt) => {
      if (!evt || typeof evt !== "object") return;
      const t = String(evt.type || "").toLowerCase();
      const sessionId = evt.sessionId ?? null;
      const resultIndex = evt.resultIndex ?? null;
      if (t === "level") {
        if (!voiceListening) return;
        voiceLastLevelAt = Date.now();
        pushVoiceWaveSample(evt.rms);
        return;
      }
      if (t === "state") {
        const res = voiceCtrl.onState(evt.state, { sessionId });
        if (!res.accepted) return;
        if (res.listening) {
          setMicVisualState(true);
          showVoiceListeningBanner();
        } else {
          clearVoiceReanchorTimer();
          setMicVisualState(false);
          hideVoiceListeningBar();
        }
        return;
      }
      if (t === "partial") {
        const res = voiceCtrl.onPartial(evt.text || "", { sessionId, resultIndex });
        if (!res.applied) return;
        if (!voiceListening) {
          setMicVisualState(true);
          showVoiceListeningBanner();
        }
        applyVoiceComposerOutput(res);
        return;
      }
      if (t === "final") {
        const isKeepAliveCommit = Boolean(evt.keepAlive) || evt.reason === "segment_commit";
        const res = voiceCtrl.onFinal(evt.text || "", { sessionId, resultIndex, keepAlive: isKeepAliveCommit });
        if (res.applied) {
          applyVoiceComposerOutput(res);
        }
        if (res.ended) {
          clearVoiceReanchorTimer();
          setMicVisualState(false);
          hideVoiceListeningBar();
        }
        return;
      }
      if (t === "error") {
        clearVoiceReanchorTimer();
        voiceCtrl.resetOnError();
        setMicVisualState(false);
        hideVoiceListeningBar();
        showVoiceErrorBanner({
          message: evt.message || "本地语音识别失败",
          settingsPath: evt.settingsPath || "",
          target: evt.target || "microphone",
          canOpenSettings: Boolean(evt.canOpenSettings),
        });
      }
    };

    micBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    micBtn.addEventListener("click", () => {
      if (voiceListening) stopVoiceInput();
      else startVoiceInput();
    });
    // Pre-probe Windows bridge availability silently so first click is instant
    if (!hasMacNativeSpeech()) {
      resolveBackendMode().catch(() => {});
    }
  })();
`;
