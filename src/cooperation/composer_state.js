// Pure state-machine helpers for the Queue composer (@/&// mention autocomplete + voice-to-text).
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
      if (ch !== "@" && ch !== "&" && ch !== "/") continue;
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

  function isLikelyVoiceSegmentReset(prevRaw, nextRaw) {
    const prev = String(prevRaw || "").trim();
    const next = String(nextRaw || "").trim();
    if (prev.length < 4 || !next) return false;
    if (next.startsWith(prev) || prev.startsWith(next)) return false;
    let common = 0;
    const lim = Math.min(prev.length, next.length);
    while (common < lim && prev[common] === next[common]) common += 1;
    if (next.length < prev.length * 0.55) return true;
    if (next.length >= 2 && common < 2 && !prev.includes(next)) return true;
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
        if (anchor.activeText && isLikelyVoiceSegmentReset(anchor.activeText, nextText)) {
          const prevDeduped = dedupeVoiceOverlap(anchor.committedText, anchor.activeText);
          if (prevDeduped) anchor.committedText += prevDeduped;
        }
        anchor.activeText = dedupeVoiceOverlap(anchor.committedText, nextText);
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
        const rawSegment = incoming || anchor.activeText;
        if (!rawSegment) {
          anchor.activeText = "";
          if (shouldEnd) {
            phase = "idle";
            activeSessionId = 0;
            anchor = null;
          }
          return { applied: false, reason: "empty_final", ended: shouldEnd };
        }

        const normSeg = normalizeForDedup(rawSegment);
        const normCommitted = normalizeForDedup(anchor.committedText);
        if (!anchor.activeText && normSeg && normCommitted && normCommitted.endsWith(normSeg)) {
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

  return {
    isValidCustomMentionQuery,
    resolveComposerCmdState,
    groupComposerCmdItems,
    isLikelyVoiceSegmentReset,
    dedupeVoiceOverlap,
    createVoiceComposerController,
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
} = helpers;

export const COMPOSER_STATE_CLIENT_SCRIPT = `  const __gcComposerState = (${createComposerStateHelpers.toString()})();`;
