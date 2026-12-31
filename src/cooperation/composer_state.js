// Pure state-machine helpers for the Queue composer (@ and / autocomplete + voice-to-text).
// Single source of truth: exported directly for Node tests AND serialized into the Cooperation Panel client script.

function createComposerStateHelpers() {
  const CUSTOM_MENTION_MAX_LEN = 28;
  const CUSTOM_MENTION_CJK_MAX_LEN = 12;
  const CUSTOM_MENTION_MAX_TOKENS = 3;
  const CUSTOM_MENTION_BAD_PUNCT_RE = /[，。！？、；：,.!?;:()（）【】[\]{}「」『』""''<>《》…—–/\\|+=~`@#$%^&*]/;
  const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/;
  const CJK_PROSE_RE = /(帮我|请问|请帮|怎么|为什么|如何|可以|一下|这个|那个|绘制|分析|修复|修改|检查|总结|生成|按照|方式|时候|问题|内容|的|了|吗|呢|把|给)/;
  const ASCII_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/;
  const ENGLISH_PROSE_WORDS = new Set([
    "please", "help", "write", "draw", "fix", "check", "explain", "tell",
    "show", "make", "create", "what", "why", "how", "can", "could", "would",
    "should", "summarize", "review", "update", "find", "list", "give", "me",
  ]);
  const TRAILING_PUNCT_RE = /[\s，。！？、；：,.!?;:…—–]+$/g;
  const LEADING_PUNCT_RE = /^[\s，。！？、；：,.!?;:…—–]+/g;

  function isValidCustomMentionQuery(rawAfterAt) {
    const raw = String(rawAfterAt || "");
    if (!raw || /^\s/.test(raw)) return false;
    if (/[\r\n\t]/.test(raw) || /\s{2,}/.test(raw)) return false;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > CUSTOM_MENTION_MAX_LEN) return false;
    if (CUSTOM_MENTION_BAD_PUNCT_RE.test(trimmed)) return false;

    const hasCjk = CJK_CHAR_RE.test(trimmed);
    if (hasCjk) {
      // Any whitespace alongside CJK (e.g. "@Jd Mcp Coding 帮..." or "@飞书 帮我") indicates body prose.
      if (/\s/.test(raw)) return false;
      if (trimmed.length > CUSTOM_MENTION_CJK_MAX_LEN) return false;
      if (CJK_PROSE_RE.test(trimmed)) return false;
      return true;
    }

    const tokens = trimmed.split(/\s+/).filter(Boolean);
    if (!tokens.length || tokens.length > CUSTOM_MENTION_MAX_TOKENS) return false;
    // After 3 ASCII tokens, a trailing space finishes the mention rather than inviting a 4th word.
    if (tokens.length >= CUSTOM_MENTION_MAX_TOKENS && /\s$/.test(raw)) return false;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!ASCII_TOKEN_RE.test(tok)) return false;
      if (i > 0 && ENGLISH_PROSE_WORDS.has(tok.toLowerCase())) return false;
    }
    return true;
  }

  function findActiveTrigger(beforeCursor) {
    const lineStart = beforeCursor.lastIndexOf("\n") + 1;
    const line = beforeCursor.slice(lineStart);
    for (let i = line.length - 1; i >= 0; i -= 1) {
      const ch = line[i];
      if (ch !== "@" && ch !== "/") continue;
      if (i > 0 && !/\s/.test(line[i - 1])) continue;
      return {
        trigger: ch,
        startIdx: lineStart + i,
        rawQuery: line.slice(i + 1),
      };
    }
    return null;
  }

  function resolveComposerCmdState({
    text = "",
    cursorStart = 0,
    cursorEnd = cursorStart,
    knownMentions = [],
    dismissedAt = null,
  } = {}) {
    const str = String(text || "");
    const start = Math.max(0, Math.min(str.length, Number(cursorStart) || 0));
    const end = Math.max(0, Math.min(str.length, Number(cursorEnd) || 0));
    if (start !== end) {
      return { open: false, reason: "selection_range", trigger: "", startIdx: -1, endIdx: start, query: "", rawQuery: "" };
    }
    const beforeCursor = str.slice(0, start);
    const found = findActiveTrigger(beforeCursor);
    if (!found) {
      return { open: false, reason: "no_trigger", trigger: "", startIdx: -1, endIdx: start, query: "", rawQuery: "" };
    }

    const { trigger, startIdx, rawQuery } = found;
    if (dismissedAt && dismissedAt.trigger === trigger && dismissedAt.startIdx === startIdx) {
      return {
        open: false,
        reason: "dismissed",
        keepDismissed: true,
        trigger,
        startIdx,
        endIdx: start,
        query: rawQuery.trim(),
        rawQuery,
      };
    }

    if (trigger === "@") {
      if (/^\s/.test(rawQuery)) {
        return { open: false, reason: "leading_space", trigger, startIdx, endIdx: start, query: "", rawQuery };
      }
      if (/\s{2,}/.test(rawQuery)) {
        return { open: false, reason: "double_space", trigger, startIdx, endIdx: start, query: rawQuery.trim(), rawQuery };
      }

      const list = Array.isArray(knownMentions) ? knownMentions : [];
      const sortedByLen = [...list]
        .filter((m) => m && String(m.name || "").trim())
        .sort((a, b) => String(b.name).length - String(a.name).length);
      const rawLow = rawQuery.toLowerCase();

      // Longest known-mention match + whitespace terminates the mention unless a longer known name still matches.
      for (const m of sortedByLen) {
        const name = String(m.name).trim();
        const nameLow = name.toLowerCase();
        if (rawLow.startsWith(nameLow) && rawQuery.length > name.length && /\s/.test(rawQuery.charAt(name.length))) {
          const hasLongerCandidate = sortedByLen.some((other) => {
            const oName = String(other.name).trim();
            return oName.length > name.length && oName.toLowerCase().startsWith(rawLow);
          });
          if (!hasLongerCandidate) {
            return {
              open: false,
              reason: "mention_completed",
              completedMention: name,
              trigger,
              startIdx,
              endIdx: start,
              query: name,
              rawQuery,
            };
          }
          break;
        }
      }

      const qTrim = rawQuery.trim();
      const qLow = qTrim.toLowerCase();
      const hasTrailingSpace = /\s$/.test(rawQuery);
      const filtered = list.filter((x) => {
        const name = String(x?.name || "").trim();
        if (!name) return false;
        if (!qLow) return true;
        const nameLow = name.toLowerCase();
        if (hasTrailingSpace) return nameLow.startsWith(rawLow);
        return (
          nameLow.includes(qLow) ||
          String(x?.desc || "").toLowerCase().includes(qLow) ||
          String(x?.kind || "").toLowerCase().includes(qLow)
        );
      });

      const exactMatch = filtered.some((x) => String(x.name || "").trim().toLowerCase() === qLow);
      const allowCustom = Boolean(qTrim) && !exactMatch && isValidCustomMentionQuery(rawQuery);
      if (!filtered.length && !allowCustom) {
        return { open: false, reason: "entered_body_text", trigger, startIdx, endIdx: start, query: qTrim, rawQuery };
      }

      return {
        open: true,
        reason: "active",
        trigger,
        startIdx,
        endIdx: start,
        query: qTrim,
        rawQuery,
        matchedMentions: filtered,
        allowCustom,
        customName: allowCustom ? qTrim : "",
      };
    }

    if (rawQuery.length > 36 || /\s{2,}/.test(rawQuery)) {
      return { open: false, reason: "query_too_long", trigger, startIdx, endIdx: start, query: rawQuery.trim(), rawQuery };
    }
    if (trigger === "/" && /\s/.test(rawQuery) && rawQuery.trim().length > 20) {
      return { open: false, reason: "entered_body_text", trigger, startIdx, endIdx: start, query: rawQuery.trim(), rawQuery };
    }

    return {
      open: true,
      reason: "active",
      trigger,
      startIdx,
      endIdx: start,
      query: rawQuery.trim(),
      rawQuery,
    };
  }

  function normalizeMentionGroupMeta(kind) {
    const raw = String(kind || "").trim();
    const low = raw.toLowerCase();
    if (low === "mcp" || raw === "本机 MCP") return { id: "mcp", title: "本机 MCP", order: 1 };
    if (raw === "常用" || raw === "最近使用") return { id: "recent", title: "最近使用", order: 2 };
    if (raw === "桌面版 Gemini" || low === "desktop") return { id: "desktop", title: "桌面版 Gemini", order: 3 };
    if (low === "skill" || low === "skills") return { id: "skill", title: "Skill", order: 4 };
    if (raw === "扩展" || raw === "关联的应用" || low === "gemini" || raw === "应用" || low === "app") {
      return { id: "apps", title: "关联的应用", order: 5 };
    }
    if (raw === "自定义" || low === "custom") return { id: "custom", title: "自定义", order: 99 };
    return { id: "other:" + (raw || "default"), title: raw || "其他", order: 50 };
  }

  function groupComposerCmdItems(trigger, items) {
    const list = Array.isArray(items) ? items : [];
    if (trigger !== "@") {
      const flat = list.map((it, idx) => ({ ...it, flatIdx: idx }));
      return {
        groups: flat.length ? [{ id: "all", title: "", items: flat }] : [],
        orderedItems: flat,
      };
    }

    const bucketMap = new Map();
    for (const it of list) {
      const meta = normalizeMentionGroupMeta(it?.kind);
      if (!bucketMap.has(meta.id)) {
        bucketMap.set(meta.id, { id: meta.id, title: meta.title, order: meta.order, items: [] });
      }
      bucketMap.get(meta.id).items.push(it);
    }

    const groups = [...bucketMap.values()].sort((a, b) => a.order - b.order);
    const orderedItems = [];
    for (const g of groups) {
      g.items = g.items.map((it) => {
        const entry = { ...it, flatIdx: orderedItems.length };
        orderedItems.push(entry);
        return entry;
      });
    }
    return { groups, orderedItems };
  }

  function longestCommonSubstringInfo(a, b) {
    const m = a.length;
    const n = b.length;
    if (!m || !n) return { length: 0, startA: 0, startB: 0 };
    let prevRow = new Array(n + 1).fill(0);
    let bestLen = 0;
    let bestEndA = 0;
    let bestEndB = 0;
    for (let i = 1; i <= m; i += 1) {
      const curRow = new Array(n + 1).fill(0);
      for (let j = 1; j <= n; j += 1) {
        if (a[i - 1] === b[j - 1]) {
          const val = prevRow[j - 1] + 1;
          curRow[j] = val;
          if (val > bestLen) {
            bestLen = val;
            bestEndA = i;
            bestEndB = j;
          }
        }
      }
      prevRow = curRow;
    }
    return { length: bestLen, startA: bestEndA - bestLen, startB: bestEndB - bestLen };
  }

  function isLikelyVoiceSegmentReset(prevRaw, nextRaw) {
    const prev = normalizeForDedup(prevRaw);
    const next = normalizeForDedup(nextRaw);
    if (!prev || !next) return false;
    if (next.startsWith(prev) || prev.startsWith(next)) return false;
    if (next.includes(prev) || prev.includes(next)) return false;
    let common = 0;
    const lim = Math.min(prev.length, next.length);
    while (common < lim && prev[common] === next[common]) common += 1;
    // In-place ASR revision (e.g. "为什么是" -> "这是为什么") shares a major contiguous
    // core near the start of `prev` and must replace rather than commit+duplicate.
    const lcs = longestCommonSubstringInfo(prev, next);
    if (prev.length < 4) {
      // Short utterance followed by completely unrelated text is a new segment —
      // commit the short utterance instead of overwriting/deleting it.
      return lcs.length === 0;
    }
    if (lcs.length >= 2 && lcs.startA < 4 && lcs.length >= lim * 0.45) {
      return false;
    }
    if (next.length < prev.length * 0.55) return true;
    if (next.length >= 2 && common < 2) return true;
    return false;
  }

  function normalizeForDedup(str) {
    return String(str || "").trim().replace(LEADING_PUNCT_RE, "").replace(TRAILING_PUNCT_RE, "");
  }

  function dedupeVoiceOverlap(committedRaw, incomingRaw) {
    const committed = String(committedRaw || "");
    const incoming = String(incomingRaw || "");
    if (!committed || !incoming) return incoming;

    const committedCore = committed.replace(TRAILING_PUNCT_RE, "");
    const incomingTrim = incoming.trim();
    if (!committedCore || !incomingTrim) return incoming;

    const incomingCore = incomingTrim.replace(TRAILING_PUNCT_RE, "");
    if (incomingCore.length >= 2 && committedCore.endsWith(incomingCore)) {
      return "";
    }

    // Strip any suffix of committedCore (>= 2 chars) that repeats at the start of incoming.
    const leadingSpacesLen = incoming.length - incoming.trimStart().length;
    const incomingLead = incoming.slice(leadingSpacesLen);
    const maxOverlap = Math.min(committedCore.length, incomingLead.length);
    for (let len = maxOverlap; len >= 2; len -= 1) {
      const tail = committedCore.slice(committedCore.length - len);
      if (incomingLead.startsWith(tail)) {
        return incomingLead.slice(len);
      }
    }
    return incoming;
  }

  function createVoiceComposerController() {
    let sessionSeq = 0;
    let activeSessionId = 0;
    let minAcceptedSessionId = 1;
    let phase = "idle"; // "idle" | "starting" | "listening" | "stopping"
    let anchor = null;

    function isStaleSession(sessionId) {
      if (sessionId == null) return false;
      const num = Number(sessionId);
      if (!Number.isFinite(num)) return false;
      return num < minAcceptedSessionId || num !== activeSessionId;
    }

    function computeOutput() {
      if (!anchor) return { value: "", caret: 0 };
      const spoken = (anchor.committedText || "") + (anchor.activeText || "");
      return {
        value: anchor.prefix + spoken + anchor.suffix,
        caret: anchor.prefix.length + spoken.length,
      };
    }

    return {
      getSnapshot() {
        return {
          phase,
          activeSessionId,
          minAcceptedSessionId,
          frozen: Boolean(anchor?.frozen),
          hasAnchor: Boolean(anchor),
          committedText: anchor?.committedText || "",
          activeText: anchor?.activeText || "",
        };
      },

      beginSession({ currentValue = "", selectionStart, selectionEnd } = {}) {
        const val = String(currentValue || "");
        const start = typeof selectionStart === "number" ? Math.max(0, Math.min(val.length, selectionStart)) : val.length;
        const end = typeof selectionEnd === "number" ? Math.max(start, Math.min(val.length, selectionEnd)) : start;
        sessionSeq += 1;
        activeSessionId = sessionSeq;
        minAcceptedSessionId = sessionSeq;
        phase = "starting";
        anchor = {
          prefix: val.slice(0, start),
          suffix: val.slice(end),
          committedText: "",
          activeText: "",
          frozen: false,
          committedResultKeys: new Set(),
        };
        return { sessionId: activeSessionId };
      },

      onState(nextState, { sessionId = null } = {}) {
        if (isStaleSession(sessionId)) {
          return { accepted: false, reason: "stale_session", listening: phase === "listening" };
        }
        if (nextState === "listening") {
          if (phase === "idle" || !anchor) {
            return { accepted: false, reason: "session_idle", listening: false };
          }
          phase = "listening";
          return { accepted: true, listening: true };
        }
        phase = "idle";
        activeSessionId = 0;
        anchor = null;
        return { accepted: true, listening: false };
      },

      onManualEdit() {
        if (!anchor) return { frozen: false };
        anchor.frozen = true;
        anchor.activeText = "";
        return { frozen: true };
      },

      reanchorSession({ currentValue = "", selectionStart, selectionEnd } = {}) {
        if (phase !== "listening" && phase !== "starting") {
          return { reanchored: false, sessionId: activeSessionId };
        }
        const val = String(currentValue || "");
        const start = typeof selectionStart === "number" ? Math.max(0, Math.min(val.length, selectionStart)) : val.length;
        const end = typeof selectionEnd === "number" ? Math.max(start, Math.min(val.length, selectionEnd)) : start;
        sessionSeq += 1;
        activeSessionId = sessionSeq;
        minAcceptedSessionId = sessionSeq;
        phase = "listening";
        anchor = {
          prefix: val.slice(0, start),
          suffix: val.slice(end),
          committedText: "",
          activeText: "",
          frozen: false,
          committedResultKeys: new Set(),
        };
        return { reanchored: true, sessionId: activeSessionId };
      },

      onPartial(text, { sessionId = null, resultIndex = null } = {}) {
        if (phase !== "listening" && phase !== "starting") {
          return { applied: false, reason: "not_listening" };
        }
        if (isStaleSession(sessionId)) {
          return { applied: false, reason: "stale_session" };
        }
        if (!anchor) {
          return { applied: false, reason: "no_anchor" };
        }
        if (anchor.frozen) {
          return { applied: false, reason: "anchor_frozen" };
        }
        if (resultIndex != null && anchor.committedResultKeys.has("idx:" + String(resultIndex))) {
          return { applied: false, reason: "already_finalized_index" };
        }

        phase = "listening";
        const nextText = String(text || "");
        if (!nextText.trim()) {
          return { applied: false, reason: "empty_partial" };
        }
        const prevActive = anchor.activeText;
        if (prevActive) {
          const dedupedNext = dedupeVoiceOverlap(anchor.committedText, nextText);
          if (!dedupedNext.trim()) {
            return { applied: false, reason: "no_shrink_empty_dedup" };
          }
          if (isLikelyVoiceSegmentReset(prevActive, dedupedNext)) {
            const prevDeduped = dedupeVoiceOverlap(anchor.committedText, prevActive);
            if (prevDeduped) anchor.committedText += prevDeduped;
            anchor.activeText = dedupeVoiceOverlap(anchor.committedText, nextText);
          } else {
            const normPrev = normalizeForDedup(prevActive);
            const normNext = normalizeForDedup(dedupedNext);
            // Monotonic non-regression: never shrink or roll back already-transcribed text.
            if (normPrev && normNext.length < normPrev.length) {
              return { applied: false, reason: "no_shrink_partial" };
            }
            if (normPrev && normNext === normPrev && dedupedNext.length < prevActive.length) {
              return { applied: false, reason: "no_shrink_partial" };
            }
            anchor.activeText = dedupedNext;
          }
        } else {
          anchor.activeText = dedupeVoiceOverlap(anchor.committedText, nextText);
        }
        const out = computeOutput();
        return { applied: true, value: out.value, caret: out.caret };
      },

      onFinal(text, { sessionId = null, resultIndex = null, keepAlive = false } = {}) {
        if (phase === "idle") {
          return { applied: false, reason: "session_idle", ended: true };
        }
        if (isStaleSession(sessionId)) {
          return { applied: false, reason: "stale_session", ended: false };
        }
        if (!anchor) {
          phase = "idle";
          activeSessionId = 0;
          return { applied: false, reason: "no_anchor", ended: true };
        }

        const shouldEnd = !keepAlive || phase === "stopping";
        if (anchor.frozen) {
          if (shouldEnd) {
            phase = "idle";
            activeSessionId = 0;
            anchor = null;
          }
          return { applied: false, reason: "anchor_frozen", ended: shouldEnd };
        }

        if (resultIndex != null) {
          const idxKey = "idx:" + String(resultIndex);
          if (anchor.committedResultKeys.has(idxKey)) {
            if (shouldEnd) {
              phase = "idle";
              activeSessionId = 0;
              anchor = null;
            }
            return { applied: false, reason: "duplicate_result_index", ended: shouldEnd };
          }
          anchor.committedResultKeys.add(idxKey);
        }

        const incoming = String(text || "");
        const prevActive = anchor.activeText;
        if (!incoming && !prevActive) {
          anchor.activeText = "";
          if (shouldEnd) {
            phase = "idle";
            activeSessionId = 0;
            anchor = null;
          }
          return { applied: false, reason: "empty_final", ended: shouldEnd };
        }

        if (prevActive && incoming) {
          const dedupedPrev = dedupeVoiceOverlap(anchor.committedText, prevActive);
          const dedupedInc = dedupeVoiceOverlap(anchor.committedText, incoming);
          if (dedupedPrev && dedupedInc && isLikelyVoiceSegmentReset(dedupedPrev, dedupedInc)) {
            anchor.committedText += dedupedPrev;
            const second = dedupeVoiceOverlap(anchor.committedText, incoming);
            if (second) anchor.committedText += second;
          } else {
            const normPrev = normalizeForDedup(dedupedPrev);
            const normInc = normalizeForDedup(dedupedInc);
            // Monotonic non-regression: never let a shorter/truncated final roll back activeText.
            const chosen = (!dedupedInc || (normPrev && normInc.length < normPrev.length) || (normPrev && normInc === normPrev && dedupedInc.length < dedupedPrev.length))
              ? dedupedPrev
              : dedupedInc;
            if (chosen) anchor.committedText += chosen;
          }
          anchor.activeText = "";
        } else {
          const rawSegment = incoming || prevActive;
          const normSeg = normalizeForDedup(rawSegment);
          const normCommitted = normalizeForDedup(anchor.committedText);
          if (!prevActive && normSeg && normCommitted && normCommitted.endsWith(normSeg)) {
            if (shouldEnd) {
              phase = "idle";
              activeSessionId = 0;
              anchor = null;
            }
            return { applied: false, reason: "duplicate_final_text", ended: shouldEnd };
          }
          const deduped = dedupeVoiceOverlap(anchor.committedText, rawSegment);
          if (deduped) {
            anchor.committedText += deduped;
          }
          anchor.activeText = "";
        }
        const out = computeOutput();
        if (shouldEnd) {
          phase = "idle";
          activeSessionId = 0;
          anchor = null;
        }
        return { applied: true, value: out.value, caret: out.caret, ended: shouldEnd };
      },

      requestStop() {
        if (phase === "idle") {
          return { shouldStopNative: false, sessionId: 0 };
        }
        phase = "stopping";
        return { shouldStopNative: true, sessionId: activeSessionId };
      },

      cancelSession() {
        const wasActive = phase !== "idle";
        const stoppedSessionId = activeSessionId;
        const hadAnchor = Boolean(anchor);
        const restoredValue = anchor ? (anchor.prefix + anchor.suffix) : "";
        const restoredCaret = anchor ? anchor.prefix.length : 0;
        sessionSeq += 1;
        minAcceptedSessionId = sessionSeq + 1;
        activeSessionId = 0;
        phase = "idle";
        anchor = null;
        return {
          shouldStopNative: wasActive,
          stoppedSessionId,
          restored: hadAnchor,
          value: restoredValue,
          caret: restoredCaret,
          invalidatedBeforeSessionId: minAcceptedSessionId,
        };
      },

      invalidateForSend() {
        const wasActive = phase !== "idle";
        const stoppedSessionId = activeSessionId;
        sessionSeq += 1;
        minAcceptedSessionId = sessionSeq + 1;
        activeSessionId = 0;
        phase = "idle";
        anchor = null;
        return {
          shouldStopNative: wasActive,
          stoppedSessionId,
          invalidatedBeforeSessionId: minAcceptedSessionId,
        };
      },

      resetOnError() {
        phase = "idle";
        activeSessionId = 0;
        anchor = null;
      },
    };
  }

  // =========================================================================
  // Single-instance main-composer queue-edit state machine
  // =========================================================================

  const NON_EDITABLE_QUEUE_STATUSES = new Set(["sent", "done", "in_progress", "dispatching"]);

  function cloneComposerImage(im) {
    if (!im || typeof im !== "object") return null;
    return {
      name: String(im.name || ""),
      base64: im.base64 ? String(im.base64) : "",
      dataUrl: im.dataUrl ? String(im.dataUrl) : "",
      url: im.url ? String(im.url) : "",
      existingIndex: Number.isInteger(im.existingIndex) ? im.existingIndex : null,
      isExisting: Boolean(im.isExisting),
    };
  }

  function cloneComposerFile(f) {
    if (!f || typeof f !== "object") return null;
    return {
      name: String(f.name || ""),
      size: Number(f.size || 0),
      text: typeof f.text === "string" ? f.text : "",
      url: f.url ? String(f.url) : "",
      existingIndex: Number.isInteger(f.existingIndex) ? f.existingIndex : null,
      isExisting: Boolean(f.isExisting),
    };
  }

  function cloneComposerTarget(target) {
    if (!target || typeof target !== "object") {
      return { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" };
    }
    return {
      mode: String(target.mode || "auto"),
      session_key: String(target.session_key || ""),
      session_title: String(target.session_title || ""),
      gemini_conv_id: String(target.gemini_conv_id || ""),
    };
  }

  function cloneComposerSnapshot(snap) {
    const s = snap && typeof snap === "object" ? snap : {};
    return {
      text: String(s.text || ""),
      images: Array.isArray(s.images) ? s.images.map(cloneComposerImage).filter(Boolean) : [],
      files: Array.isArray(s.files) ? s.files.map(cloneComposerFile).filter(Boolean) : [],
      target: cloneComposerTarget(s.target),
      skipMcp: Boolean(s.skipMcp),
      channel: s.channel === "web" ? "web" : "app",
      timingMode: s.timingMode === "scheduled" ? "scheduled" : "now",
      scheduledAt: String(s.scheduledAt || ""),
    };
  }

  function isQueueTaskEditable(task) {
    if (!task || typeof task !== "object" || !task.id) return false;
    const st = String(task.status || "pending").toLowerCase();
    if (NON_EDITABLE_QUEUE_STATUSES.has(st)) return false;
    const schedSt = String(task.schedule_status || "").toLowerCase();
    if (schedSt === "sending") return false;
    return true;
  }

  function buildEditorSnapshotFromTask(task) {
    const id = String(task.id);
    const existingImages = Array.isArray(task.images) && task.images.length
      ? task.images.map((im, idx) => ({
          name: String(im?.name || ("图片 " + (idx + 1))),
          base64: "",
          dataUrl: "",
          url: String(im?.url || ""),
          existingIndex: Number.isInteger(im?.index) ? im.index : idx,
          isExisting: true,
        }))
      : (task.has_image
          ? [{
              name: "附带图片",
              base64: "",
              dataUrl: "",
              url: "/api/cooperation/queue/" + encodeURIComponent(id) + "/image",
              existingIndex: 0,
              isExisting: true,
            }]
          : []);
    const existingFiles = (Array.isArray(task.attachments) ? task.attachments : [])
      .filter((a) => a && !a.cleaned)
      .map((a, idx) => {
        const attIdx = Number.isInteger(a.index) ? a.index : idx;
        return {
          name: String(a.name || ("附件 " + (idx + 1))),
          size: Number(a.size || 0),
          text: "",
          url: "/api/cooperation/queue/" + encodeURIComponent(id) + "/attachments/" + encodeURIComponent(String(attIdx)),
          existingIndex: attIdx,
          isExisting: true,
        };
      });
    const sKey = String(task.session_key || "sess_default");
    const sTitle = String(task.session_title || (sKey === "sess_default" ? "默认会话" : sKey));
    const isNewTarget = sKey === "sess_new" || sKey.startsWith("sess_new_");
    const target = isNewTarget
      ? { mode: "new", session_key: "", session_title: "新会话", gemini_conv_id: "" }
      : (sKey && sKey !== "sess_default"
          ? { mode: "session", session_key: sKey, session_title: sTitle, gemini_conv_id: String(task.gemini_conv_id || "") }
          : { mode: "auto", session_key: "", session_title: "", gemini_conv_id: "" });
    return {
      text: String(task.content || ""),
      images: existingImages,
      files: existingFiles,
      target,
      skipMcp: Boolean(task.skip_mcp),
      channel: String(task.target_channel || "").toLowerCase() === "web" ? "web" : "app",
      timingMode: task.scheduled_at && (task.schedule_status === "scheduled" || task.schedule_status === "due" || task.schedule_status === "failed" || task.schedule_status === "expired") ? "scheduled" : "now",
      scheduledAt: String(task.scheduled_at || ""),
    };
  }

  function createQueueEditComposerState() {
    return {
      mode: "compose",
      editingTaskId: null,
      editingSessionKey: "",
      draftSnapshot: null,
      initialEditSnapshot: null,
      speechEpoch: 0,
    };
  }

  function attachmentSignature(list, kind) {
    if (!Array.isArray(list)) return "";
    return list.map((x) => {
      if (kind === "image") {
        return x.isExisting
          ? ("E:" + x.existingIndex + ":" + x.name)
          : ("N:" + x.name + ":" + (x.base64 ? x.base64.length : 0));
      }
      return x.isExisting
        ? ("E:" + x.existingIndex + ":" + x.name + ":" + x.size)
        : ("N:" + x.name + ":" + x.size + ":" + (x.text ? x.text.length : 0));
    }).join("|");
  }

  function isQueueEditDirty(editState, currentComposer) {
    if (!editState || editState.mode !== "edit_queue" || !editState.initialEditSnapshot) return false;
    const init = editState.initialEditSnapshot;
    const cur = cloneComposerSnapshot(currentComposer);
    if (cur.text !== init.text) return true;
    if (attachmentSignature(cur.images, "image") !== attachmentSignature(init.images, "image")) return true;
    if (attachmentSignature(cur.files, "file") !== attachmentSignature(init.files, "file")) return true;
    if (cur.skipMcp !== init.skipMcp) return true;
    if (cur.channel !== init.channel) return true;
    if (cur.timingMode !== init.timingMode) return true;
    if (cur.timingMode === "scheduled" && cur.scheduledAt !== init.scheduledAt) return true;
    if (cur.target.mode !== init.target.mode || cur.target.session_key !== init.target.session_key) return true;
    return false;
  }

  function enterQueueEditState(editState, { currentComposer, task } = {}) {
    const prev = editState || createQueueEditComposerState();
    if (!isQueueTaskEditable(task)) {
      return {
        ok: false,
        reason: "TASK_NOT_EDITABLE",
        nextState: prev,
        editorState: null,
        effects: {},
      };
    }
    const taskId = String(task.id);
    const prevTaskId = prev.mode === "edit_queue" && prev.editingTaskId && prev.editingTaskId !== taskId
      ? prev.editingTaskId
      : null;
    // Preserve original compose draft when switching directly from editing item A to item B
    const draftSnapshot = prev.mode === "compose"
      ? cloneComposerSnapshot(currentComposer)
      : (prev.draftSnapshot ? cloneComposerSnapshot(prev.draftSnapshot) : null);
    const editorState = buildEditorSnapshotFromTask(task);
    const nextState = {
      mode: "edit_queue",
      editingTaskId: taskId,
      editingSessionKey: String(task.session_key || "sess_default"),
      draftSnapshot,
      initialEditSnapshot: cloneComposerSnapshot(editorState),
      speechEpoch: (Number(prev.speechEpoch) || 0) + 1,
    };
    return {
      ok: true,
      nextState,
      editorState: cloneComposerSnapshot(editorState),
      effects: {
        stopSpeech: true,
        closePopups: true,
        focusInput: true,
        unlockPreviousTaskId: prevTaskId,
      },
    };
  }

  function commitQueueEditState(editState, currentComposer) {
    const prev = editState || createQueueEditComposerState();
    if (prev.mode !== "edit_queue" || !prev.editingTaskId) {
      return { ok: false, reason: "NOT_EDITING", nextState: prev, payload: null, restoreComposer: null, effects: {} };
    }
    const cur = cloneComposerSnapshot(currentComposer);
    const trimmedText = cur.text.trim();
    if (!trimmedText && cur.images.length === 0 && cur.files.length === 0) {
      return { ok: false, reason: "EMPTY_CONTENT", nextState: prev, payload: null, restoreComposer: null, effects: {} };
    }
    const keep_image_indices = cur.images
      .filter((im) => im.isExisting && Number.isInteger(im.existingIndex))
      .map((im) => im.existingIndex);
    const addedImages = cur.images
      .filter((im) => !im.isExisting && im.base64)
      .map((im) => ({ base64: im.base64, name: im.name }));
    const keep_attachment_indices = cur.files
      .filter((f) => f.isExisting && Number.isInteger(f.existingIndex))
      .map((f) => f.existingIndex);
    const addedFiles = cur.files
      .filter((f) => !f.isExisting)
      .map((f) => ({ name: f.name, text: f.text }));
    const restoreComposer = prev.draftSnapshot
      ? cloneComposerSnapshot(prev.draftSnapshot)
      : cloneComposerSnapshot({});
    const nextState = {
      mode: "compose",
      editingTaskId: null,
      editingSessionKey: "",
      draftSnapshot: null,
      initialEditSnapshot: null,
      speechEpoch: (Number(prev.speechEpoch) || 0) + 1,
    };
    return {
      ok: true,
      payload: {
        taskId: prev.editingTaskId,
        content: trimmedText,
        keep_image_indices,
        images: addedImages,
        keep_attachment_indices,
        attachments: addedFiles,
        target: cur.target,
        skipMcp: cur.skipMcp,
        channel: cur.channel,
        timingMode: cur.timingMode,
        scheduledAt: cur.scheduledAt,
      },
      nextState,
      restoreComposer,
      effects: {
        stopSpeech: true,
        closePopups: true,
        scheduleDrain: true,
      },
    };
  }

  function cancelQueueEditState(editState, { hasOpenPopup = false } = {}) {
    const prev = editState || createQueueEditComposerState();
    if (prev.mode !== "edit_queue" || !prev.editingTaskId) {
      return { exited: false, nextState: prev, restoreComposer: null, effects: {} };
    }
    if (hasOpenPopup) {
      return { exited: false, nextState: prev, restoreComposer: null, effects: { closePopups: true } };
    }
    const unlockTaskId = prev.editingTaskId;
    const restoreComposer = prev.draftSnapshot
      ? cloneComposerSnapshot(prev.draftSnapshot)
      : cloneComposerSnapshot({});
    const nextState = {
      mode: "compose",
      editingTaskId: null,
      editingSessionKey: "",
      draftSnapshot: null,
      initialEditSnapshot: null,
      speechEpoch: (Number(prev.speechEpoch) || 0) + 1,
    };
    return {
      exited: true,
      nextState,
      restoreComposer,
      effects: {
        stopSpeech: true,
        closePopups: true,
        unlockTaskId,
        scheduleDrain: true,
      },
    };
  }

  function reconcileQueueEditState(editState, currentComposer, activeQueueItems) {
    const prev = editState || createQueueEditComposerState();
    if (prev.mode !== "edit_queue" || !prev.editingTaskId) {
      return { changed: false, removed: false, keptEdits: false, nextState: prev, restoreComposer: null, effects: {} };
    }
    const list = Array.isArray(activeQueueItems) ? activeQueueItems : [];
    const found = list.find((x) => x && String(x.id) === prev.editingTaskId);
    if (found && isQueueTaskEditable(found)) {
      return { changed: false, removed: false, keptEdits: false, nextState: prev, restoreComposer: null, effects: {} };
    }
    const dirty = isQueueEditDirty(prev, currentComposer);
    const nextState = {
      mode: "compose",
      editingTaskId: null,
      editingSessionKey: "",
      draftSnapshot: null,
      initialEditSnapshot: null,
      speechEpoch: (Number(prev.speechEpoch) || 0) + 1,
    };
    const restoreComposer = dirty
      ? null
      : (prev.draftSnapshot ? cloneComposerSnapshot(prev.draftSnapshot) : cloneComposerSnapshot({}));
    return {
      changed: true,
      removed: true,
      keptEdits: dirty,
      nextState,
      restoreComposer,
      effects: {
        notifyRemoved: true,
        stopSpeech: true,
      },
    };
  }

  function shouldBlockSessionDispatchForEdit(editState, sessionKey, sessionPendingItems) {
    if (!editState || editState.mode !== "edit_queue" || !editState.editingTaskId) return false;
    const list = Array.isArray(sessionPendingItems) ? sessionPendingItems : [];
    if (!list.length) return false;
    // Block session dispatch only when the HEAD pending item of this session is being edited
    // so subsequent items in the same session never jump ahead, while other sessions (or items
    // ahead of a non-head edited item) dispatch freely.
    const head = list[0];
    return Boolean(head && String(head.id) === String(editState.editingTaskId));
  }

  return {
    isValidCustomMentionQuery,
    resolveComposerCmdState,
    groupComposerCmdItems,
    isLikelyVoiceSegmentReset,
    dedupeVoiceOverlap,
    createVoiceComposerController,
    createQueueEditComposerState,
    isQueueTaskEditable,
    isQueueEditDirty,
    enterQueueEditState,
    commitQueueEditState,
    cancelQueueEditState,
    reconcileQueueEditState,
    shouldBlockSessionDispatchForEdit,
  };
}

const helpers = createComposerStateHelpers();

export const {
  isValidCustomMentionQuery,
  resolveComposerCmdState,
  groupComposerCmdItems,
  isLikelyVoiceSegmentReset,
  dedupeVoiceOverlap,
  createVoiceComposerController,
  createQueueEditComposerState,
  isQueueTaskEditable,
  isQueueEditDirty,
  enterQueueEditState,
  commitQueueEditState,
  cancelQueueEditState,
  reconcileQueueEditState,
  shouldBlockSessionDispatchForEdit,
} = helpers;

export const COMPOSER_STATE_CLIENT_SCRIPT = `  const __gcComposerState = (${createComposerStateHelpers.toString()})();`;
