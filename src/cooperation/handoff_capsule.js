// Unified Handoff Capsule module (Stage 1):
// Single source of truth for structured summary generation, freshness evaluation,
// local record assembly, capsule text formatting/parsing, and client-side editing.
// Exported for Node backend & tests AND serialized into Cooperation Panel client script.

function createHandoffCapsuleHelpers() {
  const DEFAULT_FRESHNESS_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours
  const ACTIVITY_GRACE_MS = 60 * 1000; // 60s skew grace between summary write and prompt log

  const STRUCTURED_FIELDS = [
    { key: "goal", label: "目标", placeholder: "本次会话的核心目标与要解决的问题…" },
    { key: "completed", label: "已完成", placeholder: "已经完成的事项与产出…" },
    { key: "in_progress", label: "进行中", placeholder: "当前做到哪一步、尚未收尾的工作…" },
    { key: "key_files_decisions", label: "关键文件与决策", placeholder: "涉及的关键文件路径、接口约定与重要决策…" },
    { key: "errors", label: "报错", placeholder: "当前报错、失败原因或阻塞点（无则写「无」）…" },
    { key: "next_steps", label: "下一步", placeholder: "新会话接手后立刻要做的下一步…" },
  ];

  const SOURCE_META = {
    checkpoint: {
      badge: "检查点无损续接",
      quotaHint: "0 额度",
      desc: "由服务端审计、Git 变更与已读台账自动生成的结构化检查点（不调模型、不花额度）",
    },
    fresh_summary: {
      badge: "本地新鲜总结",
      quotaHint: "0 额度",
      desc: "已复用本地新鲜总结（未发消息、不花额度）",
    },
    live_summary: {
      badge: "现总结",
      quotaHint: "已花 1 轮",
      desc: "由旧会话实时生成的结构化总结",
    },
    assembled_local: {
      badge: "现有记录拼装",
      quotaHint: "0 额度",
      desc: "由本地已有总结、备注、HANDOFF、近期提示词与 Git 状态拼装（未发消息、不花额度）",
    },
  };

  function emptyStructured() {
    return {
      goal: "",
      completed: "",
      in_progress: "",
      key_files_decisions: "",
      errors: "",
      next_steps: "",
    };
  }

  function normalizeStructured(raw) {
    const base = emptyStructured();
    if (!raw || typeof raw !== "object") return base;
    for (const f of STRUCTURED_FIELDS) {
      const val = raw[f.key];
      base[f.key] = val == null ? "" : String(val).trim();
    }
    return base;
  }

  function cleanSingleLine(raw, maxLen = 200) {
    const s = String(raw || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    return s.length > maxLen ? s.slice(0, maxLen) + "…" : s;
  }

  function stripInjectedHandoffBlock(raw) {
    let s = String(raw || "").trim();
    // Strip either new structured handoff block or legacy handoff block
    s = s.replace(/^\[续接历史会话：[^\]]*\][\s\S]*?(?=\n\n(?!-\s|#{1,3}\s|\d+\.\s)|$)/, "").trim();
    return s;
  }

  function parseTimestampMs(ts) {
    if (!ts) return 0;
    if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
    const ms = Date.parse(String(ts));
    return Number.isFinite(ms) ? ms : 0;
  }

  /**
   * Decide whether a conversation's stored summary is fresh, stale, or missing.
   * - missing: no summary text stored
   * - stale: newer activity happened after summaryUpdatedAt (+60s grace), or summary age > maxAgeMs
   * - fresh: stored summary exists and is still up to date -> reuse directly with 0 quota
   */
  function evaluateHandoffSummaryFreshness({
    summary = "",
    summaryUpdatedAt = "",
    latestActivityAt = "",
    nowMs = Date.now(),
    maxAgeMs = DEFAULT_FRESHNESS_MAX_AGE_MS,
  } = {}) {
    const cleanSummary = String(summary || "").trim();
    if (!cleanSummary) {
      return {
        freshness: "missing",
        reason: "no_summary",
        reason_label: "该会话暂无本地总结",
        summary_age_ms: null,
        has_newer_activity: false,
      };
    }

    const sumMs = parseTimestampMs(summaryUpdatedAt);
    const actMs = parseTimestampMs(latestActivityAt);
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const limitMs = Math.max(60_000, Number(maxAgeMs) || DEFAULT_FRESHNESS_MAX_AGE_MS);

    if (!sumMs) {
      return {
        freshness: "stale",
        reason: "missing_timestamp",
        reason_label: "已有总结缺少更新时间，可能已过期",
        summary_age_ms: null,
        has_newer_activity: Boolean(actMs),
      };
    }

    const ageMs = Math.max(0, now - sumMs);
    if (actMs && actMs > sumMs + ACTIVITY_GRACE_MS) {
      return {
        freshness: "stale",
        reason: "new_activity_after_summary",
        reason_label: "总结生成后该会话又有新对话记录，建议更新或改用拼装",
        summary_age_ms: ageMs,
        has_newer_activity: true,
      };
    }

    if (ageMs > limitMs) {
      const hours = Math.max(1, Math.round(ageMs / (60 * 60 * 1000)));
      return {
        freshness: "stale",
        reason: "summary_expired",
        reason_label: `已有总结生成于约 ${hours} 小时前，可能已过期`,
        summary_age_ms: ageMs,
        has_newer_activity: false,
      };
    }

    return {
      freshness: "fresh",
      reason: "fresh",
      reason_label: "本地已有新鲜总结，可直接复用（不发消息、不花额度）",
      summary_age_ms: ageMs,
      has_newer_activity: false,
    };
  }

  /**
   * Parse a structured summary (either markdown headings or `- 目标：...` bullets)
   * into the 6 canonical fields. Legacy unstructured summaries fall back cleanly into `goal`.
   */
  function parseStructuredSummary(rawText) {
    const out = emptyStructured();
    const text = String(rawText || "").replace(/\r\n?/g, "\n").trim();
    if (!text) return out;

    const labelMap = [
      { key: "goal", re: /^(?:[-*•]\s*|#{1,4}\s*|\*\*)?(?:目标|核心目标|任务目标|Goal)\s*(?:\*\*)?[:：]\s*(.*)$/i },
      { key: "completed", re: /^(?:[-*•]\s*|#{1,4}\s*|\*\*)?(?:已完成|完成情况|已做|Completed)\s*(?:\*\*)?[:：]\s*(.*)$/i },
      { key: "in_progress", re: /^(?:[-*•]\s*|#{1,4}\s*|\*\*)?(?:进行中|当前进度|正在做|In Progress)\s*(?:\*\*)?[:：]\s*(.*)$/i },
      { key: "key_files_decisions", re: /^(?:[-*•]\s*|#{1,4}\s*|\*\*)?(?:关键文件与决策|关键文件|核心决策|关键决策|Key Files(?:\s*(?:&|and)\s*Decisions)?)\s*(?:\*\*)?[:：]\s*(.*)$/i },
      { key: "errors", re: /^(?:[-*•]\s*|#{1,4}\s*|\*\*)?(?:报错|错误|已知问题|阻塞|报错与问题|Errors?|Blockers?)\s*(?:\*\*)?[:：]\s*(.*)$/i },
      { key: "next_steps", re: /^(?:[-*•]\s*|#{1,4}\s*|\*\*)?(?:下一步|下一步待办|待办|Next Steps?)\s*(?:\*\*)?[:：]\s*(.*)$/i },
    ];
    const headingOnlyMap = [
      { key: "goal", re: /^#{1,4}\s*(?:目标|核心目标|Goal)\s*$/i },
      { key: "completed", re: /^#{1,4}\s*(?:已完成|Completed)\s*$/i },
      { key: "in_progress", re: /^#{1,4}\s*(?:进行中|当前进度|In Progress)\s*$/i },
      { key: "key_files_decisions", re: /^#{1,4}\s*(?:关键文件与决策|关键文件|Key Files(?:\s*(?:&|and)\s*Decisions)?)\s*$/i },
      { key: "errors", re: /^#{1,4}\s*(?:报错|错误|阻塞|Errors?|Blockers?)\s*$/i },
      { key: "next_steps", re: /^#{1,4}\s*(?:下一步|下一步待办|Next Steps?)\s*$/i },
    ];

    const lines = text.split("\n");
    let currentKey = "";
    let matchedAny = false;
    const buffers = {
      goal: [],
      completed: [],
      in_progress: [],
      key_files_decisions: [],
      errors: [],
      next_steps: [],
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^\[续接历史会话：/.test(line)) continue;
      if (/^-\s*(?:来源|续接说明|会话摘要)[:：]/.test(line)) {
        currentKey = "";
        continue;
      }

      let hit = false;
      for (const m of labelMap) {
        const res = line.match(m.re);
        if (res) {
          currentKey = m.key;
          matchedAny = true;
          const rest = String(res[1] || "").trim();
          if (rest) buffers[currentKey].push(rest);
          hit = true;
          break;
        }
      }
      if (hit) continue;

      for (const hm of headingOnlyMap) {
        if (hm.re.test(line)) {
          currentKey = hm.key;
          matchedAny = true;
          hit = true;
          break;
        }
      }
      if (hit) continue;

      if (currentKey) {
        buffers[currentKey].push(line.replace(/^\s*[-*•]\s*/, ""));
      }
    }

    if (matchedAny) {
      for (const f of STRUCTURED_FIELDS) {
        out[f.key] = buffers[f.key].join("\n").trim();
      }
      return out;
    }

    // Fallback for legacy single-paragraph summary
    out.goal = text;
    return out;
  }

  /**
   * Build the structured live-summarize prompt sent to an old Gemini session.
   * Replaces the legacy brief-summary prompt with structured 6-section handoff output.
   */
  function buildStructuredSummarizePrompt({ title = "", session_key = "", gemini_conv_id = "" } = {}) {
    const safeTitle = String(title || session_key || "当前会话").trim();
    const argsParts = [`title: ${JSON.stringify(safeTitle)}`];
    if (session_key) argsParts.push(`session_key: ${JSON.stringify(String(session_key))}`);
    if (gemini_conv_id) argsParts.push(`gemini_conv_id: ${JSON.stringify(String(gemini_conv_id))}`);

    return [
      "请为当前会话生成一份结构化续接总结，供新会话无损承接（请保留准确的文件路径、决策细节与报错原文，不要过度压缩）。",
      "严格按以下结构输出：",
      "- 目标：<本次会话要解决的核心目标>",
      "- 已完成：<已经完成的工作与验证结果>",
      "- 进行中：<当前停在哪一步，尚未收尾的内容>",
      "- 关键文件与决策：<涉及的关键文件路径、设计/实现决策与约束>",
      "- 报错：<当前未解决的报错或阻塞点；若无写「无」>",
      "- 下一步：<新会话接手后最先要执行的具体动作>",
      "",
      `如果 MCP 工具 conv_organize 可用，请将上述完整结构化总结写入本会话的 summary 字段（${argsParts.join(", ")}）；保存完成后再简短回复「已保存结构化总结」。`,
    ].join("\n");
  }

  /**
   * Assemble structured handoff content purely from local records (0 quota):
   * existing summary field, session notes, workspace HANDOFF.md, recent prompts, and git status.
   */
  function assembleLocalHandoffStructured({
    existingSummary = "",
    notes = "",
    handoffSections = null,
    recentPrompts = [],
    git = null,
  } = {}) {
    const parsedExisting = existingSummary ? parseStructuredSummary(existingSummary) : emptyStructured();
    const hs = handoffSections && typeof handoffSections === "object" ? handoffSections : {};
    const prompts = Array.isArray(recentPrompts) ? recentPrompts.filter(Boolean) : [];
    const out = normalizeStructured(parsedExisting);

    // Goal: prefer existing summary goal -> HANDOFF Goal -> earliest/latest recent prompt
    if (!out.goal) {
      if (hs.goal) out.goal = String(hs.goal).trim();
      else if (prompts.length) out.goal = prompts[0];
    }

    // Completed: existing -> HANDOFF Completed
    if (!out.completed && hs.completed) {
      out.completed = String(hs.completed).trim();
    }

    // In Progress: existing -> HANDOFF In Progress -> latest user prompt
    if (!out.in_progress) {
      const parts = [];
      if (hs.in_progress) parts.push(String(hs.in_progress).trim());
      if (prompts.length) {
        const recentSlice = prompts.slice(-3);
        parts.push("近期提问：\n" + recentSlice.map((p, idx) => `${idx + 1}. ${p}`).join("\n"));
      }
      out.in_progress = parts.filter(Boolean).join("\n");
    } else if (prompts.length && !out.in_progress.includes(prompts[prompts.length - 1])) {
      out.in_progress = `${out.in_progress}\n近期提问：${prompts.slice(-2).join(" / ")}`;
    }

    // Key files & decisions: existing + notes + git status/commits
    const keyParts = [];
    if (out.key_files_decisions) keyParts.push(out.key_files_decisions);
    if (notes && String(notes).trim()) keyParts.push(`会话备注：${String(notes).trim()}`);
    if (git && git.hasGit) {
      const wsLabel = git.workspaceName ? `${git.workspaceName}${git.branch ? ` · ${git.branch}` : ""}` : (git.branch || "");
      if (wsLabel) keyParts.push(`工作区：${wsLabel}`);
      if (Array.isArray(git.statusLines) && git.statusLines.length) {
        keyParts.push(`未提交变更：${git.statusLines.slice(0, 8).join(" | ")}`);
      }
      if (Array.isArray(git.commits) && git.commits.length) {
        keyParts.push(`最近提交：${git.commits.slice(0, 3).join(" ; ")}`);
      }
    }
    out.key_files_decisions = keyParts.filter(Boolean).join("\n");

    // Errors: existing -> look for error keywords in prompts/notes -> default "无"
    if (!out.errors) {
      const errPrompt = prompts.find((p) => /报错|错误|失败|异常|error|fail|exception|bug/i.test(p));
      out.errors = errPrompt ? `近期提及问题：${errPrompt}` : "无";
    }

    // Next Steps: existing -> HANDOFF Next Steps -> latest prompt hint
    if (!out.next_steps) {
      if (hs.next_steps) out.next_steps = String(hs.next_steps).trim();
      else if (prompts.length) out.next_steps = `结合以上上下文继续推进：${prompts[prompts.length - 1]}`;
    }

    return out;
  }

  /**
   * Format a handoff capsule into the FULL text attached before the user's message on send.
   * Ensures sending ALWAYS includes full structured content rather than just a label.
   */
  function formatHandoffCapsuleText({
    title = "历史会话",
    source_type = "assembled_local",
    structured = null,
    fallbackText = "",
  } = {}) {
    const cleanTitle = String(title || "历史会话").trim() || "历史会话";
    const meta = SOURCE_META[source_type] || SOURCE_META.assembled_local;
    const s = normalizeStructured(structured);
    const hasAnyField = STRUCTURED_FIELDS.some((f) => Boolean(s[f.key]));
    if (!hasAnyField && fallbackText && String(fallbackText).trim()) {
      return String(fallbackText).trim();
    }

    const lines = [
      `[续接历史会话：${cleanTitle}]`,
      `- 来源：${meta.badge}（${meta.quotaHint}）`,
    ];
    for (const f of STRUCTURED_FIELDS) {
      const val = s[f.key];
      if (!val) continue;
      if (val.includes("\n")) {
        lines.push(`- ${f.label}：`);
        for (const sub of val.split("\n")) {
          const t = sub.trim();
          if (t) lines.push(`  ${t}`);
        }
      } else {
        lines.push(`- ${f.label}：${val}`);
      }
    }
    lines.push("- 续接说明：请基于以上结构化上下文直接继续，无需重复探索已有代码或结论。");
    return lines.join("\n");
  }

  /**
   * Create a canonical capsule object ready for UI preview/edit/carry/send.
   */
  function createHandoffCapsule({
    id = "",
    session_key = "",
    conv_id = "",
    gemini_conv_id = "",
    title = "历史会话",
    source_type = "assembled_local",
    status = "ready", // "ready" | "summarizing" | "failed"
    freshness = "missing",
    freshness_reason = "",
    freshness_label = "",
    structured = null,
    text = "",
    error = "",
    progress_text = "",
    summary_updated_at = "",
    created_at = "",
  } = {}) {
    const cleanTitle = String(title || session_key || "历史会话").trim() || "历史会话";
    const shortTitle = cleanTitle.length > 18 ? cleanTitle.slice(0, 18) + "…" : cleanTitle;
    const meta = SOURCE_META[source_type] || SOURCE_META.assembled_local;
    const normStruct = normalizeStructured(structured);
    const fullText = String(text || "").trim() || (status === "ready"
      ? formatHandoffCapsuleText({ title: cleanTitle, source_type, structured: normStruct })
      : "");
    return {
      id: id || `handoff_${Date.now().toString(36)}`,
      kind: "session_handoff",
      session_key: String(session_key || "").trim(),
      conv_id: String(conv_id || "").trim(),
      gemini_conv_id: String(gemini_conv_id || "").trim(),
      title: cleanTitle,
      label: `续接：${shortTitle}`,
      source_type: SOURCE_META[source_type] ? source_type : "assembled_local",
      source_badge: meta.badge,
      source_quota_hint: meta.quotaHint,
      source_desc: meta.desc,
      status: status === "summarizing" || status === "failed" ? status : "ready",
      freshness: freshness === "fresh" || freshness === "stale" ? freshness : "missing",
      freshness_reason: String(freshness_reason || ""),
      freshness_label: String(freshness_label || ""),
      structured: normStruct,
      text: fullText,
      error: String(error || ""),
      progress_text: String(progress_text || ""),
      summary_updated_at: String(summary_updated_at || ""),
      created_at: created_at || new Date().toISOString(),
    };
  }

  /**
   * Apply a structured field edit or full-text edit to a capsule immutably.
   */
  function updateHandoffCapsuleContent(capsule, patch = {}) {
    if (!capsule) return null;
    const next = { ...capsule };
    if (patch.structured && typeof patch.structured === "object") {
      next.structured = normalizeStructured({ ...capsule.structured, ...patch.structured });
      next.text = formatHandoffCapsuleText({
        title: next.title,
        source_type: next.source_type,
        structured: next.structured,
      });
    } else if (typeof patch.text === "string") {
      next.text = patch.text;
      next.structured = parseStructuredSummary(patch.text);
    }
    if (patch.status) next.status = patch.status;
    if (patch.error !== undefined) next.error = String(patch.error || "");
    if (patch.progress_text !== undefined) next.progress_text = String(patch.progress_text || "");
    if (patch.source_type && SOURCE_META[patch.source_type]) {
      next.source_type = patch.source_type;
      next.source_badge = SOURCE_META[patch.source_type].badge;
      next.source_quota_hint = SOURCE_META[patch.source_type].quotaHint;
      next.source_desc = SOURCE_META[patch.source_type].desc;
    }
    return next;
  }

  /**
   * Compose the final message sent to Gemini when a handoff capsule (and optional other chips)
   * is attached. Always includes the FULL capsule text, never just the capsule label.
   */
  function composeMessageWithHandoffCapsule(rawMessage, capsule, otherChipTexts = []) {
    const clean = String(rawMessage || "").trim();
    const parts = [];
    if (capsule && capsule.status === "ready" && String(capsule.text || "").trim()) {
      parts.push(String(capsule.text).trim());
    }
    for (const t of (Array.isArray(otherChipTexts) ? otherChipTexts : [])) {
      const ct = String(t || "").trim();
      if (ct) parts.push(ct);
    }
    if (clean) parts.push(clean);
    return parts.join("\n\n");
  }

  return {
    DEFAULT_FRESHNESS_MAX_AGE_MS,
    STRUCTURED_FIELDS,
    SOURCE_META,
    emptyStructured,
    normalizeStructured,
    cleanSingleLine,
    stripInjectedHandoffBlock,
    evaluateHandoffSummaryFreshness,
    parseStructuredSummary,
    buildStructuredSummarizePrompt,
    assembleLocalHandoffStructured,
    formatHandoffCapsuleText,
    createHandoffCapsule,
    updateHandoffCapsuleContent,
    composeMessageWithHandoffCapsule,
  };
}

const helpers = createHandoffCapsuleHelpers();

export const {
  DEFAULT_FRESHNESS_MAX_AGE_MS,
  STRUCTURED_FIELDS,
  SOURCE_META,
  emptyStructured,
  normalizeStructured,
  cleanSingleLine,
  stripInjectedHandoffBlock,
  evaluateHandoffSummaryFreshness,
  parseStructuredSummary,
  buildStructuredSummarizePrompt,
  assembleLocalHandoffStructured,
  formatHandoffCapsuleText,
  createHandoffCapsule,
  updateHandoffCapsuleContent,
  composeMessageWithHandoffCapsule,
} = helpers;

export const HANDOFF_CAPSULE_CLIENT_SCRIPT = `  const __gcHandoffCapsule = (window.__gcHandoffCapsule = (${createHandoffCapsuleHelpers.toString()})());`;
