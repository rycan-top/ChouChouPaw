/**
 * Composer State Machine Tests:
 * 1. @ Mention popover termination & dictionary longest-match completion
 * 2. Custom mention validation (rejects prose sentences, punctuation, length/token overflow)
 * 3. Esc / outside-click sticky dismissal (does not reopen on same @; reopens on new @)
 * 4. Caret leaving @ token range closes popover
 * 5. Grouped popover ordering for keyboard navigation & light/dark UI contracts
 * 6. Voice-to-text interim replacement (never appends), final dedup (session + resultIndex + overlap)
 * 7. Manual edit during recording freezes anchor (typing/deleting never repeats prior transcript)
 * 8. Send no-echo across 3 timings: send while recording, send after stop, late final after send + synchronous draft clear
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  isValidCustomMentionQuery,
  resolveComposerCmdState,
  groupComposerCmdItems,
  dedupeVoiceOverlap,
  createVoiceComposerController,
} from "../src/cooperation/composer_state.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

const rootDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

const KNOWN_MENTIONS = [
  { name: "Jd Mcp Coding", desc: "本机 MCP 服务", kind: "MCP" },
  { name: "Google Drive", desc: "云端硬盘检索与文件", kind: "扩展" },
  { name: "Google Docs", desc: "文档读写", kind: "扩展" },
  { name: "Google", desc: "Google 基础", kind: "扩展" },
  { name: "Gmail", desc: "邮件查询与草稿", kind: "扩展" },
  { name: "apple-design", desc: "Apple HIG design skill", kind: "Skill" },
  { name: "选择窗口", desc: "选择要与 Gemini 共享的桌面窗口", kind: "桌面版 Gemini" },
];

// =========================================================================
// 1. @ Completion with multi-word known mentions (longest match + space)
// =========================================================================
{
  // Typing partial multi-word name keeps menu open and filters cleanly
  const r1 = resolveComposerCmdState({
    text: "@Jd Mcp",
    cursorStart: 7,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(r1.open, true);
  assert.equal(r1.matchedMentions.length, 1);
  assert.equal(r1.matchedMentions[0].name, "Jd Mcp Coding");

  // Completing known multi-word name + trailing space closes & binds
  const r2 = resolveComposerCmdState({
    text: "@Jd Mcp Coding ",
    cursorStart: 15,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(r2.open, false);
  assert.equal(r2.reason, "mention_completed");
  assert.equal(r2.completedMention, "Jd Mcp Coding");

  // Continuing to type Chinese body after completed known mention stays closed
  const fullSentence = "@Jd Mcp Coding 帮我按照思维导图的方式绘制一下feeds的";
  const r3 = resolveComposerCmdState({
    text: fullSentence,
    cursorStart: fullSentence.length,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(r3.open, false);
  assert.equal(r3.reason, "mention_completed");
  assert.equal(r3.completedMention, "Jd Mcp Coding");

  // Prefix ambiguity: "@Google " stays open because longer "Google Drive" & "Google Docs" still match
  const r4 = resolveComposerCmdState({
    text: "@Google ",
    cursorStart: 8,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(r4.open, true);
  assert.ok(r4.matchedMentions.some((m) => m.name === "Google Drive"));

  // Once user enters body after "@Google ", no longer known mention matches -> completes "Google" and closes
  const r5 = resolveComposerCmdState({
    text: "@Google 帮我查一下",
    cursorStart: 13,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(r5.open, false);
  assert.equal(r5.reason, "mention_completed");
  assert.equal(r5.completedMention, "Google");
}

// =========================================================================
// 2. Custom mention constraints: full sentence MUST NEVER be proposed as custom name
// =========================================================================
{
  assert.equal(isValidCustomMentionQuery("MyMcp"), true);
  assert.equal(isValidCustomMentionQuery("Jd Mcp Coding"), true);
  assert.equal(isValidCustomMentionQuery("my-server_01"), true);
  assert.equal(isValidCustomMentionQuery("飞书文档"), true);

  // Rejects leading space, double space, trailing space after 3 tokens, >3 tokens, punctuation, prose
  assert.equal(isValidCustomMentionQuery(" foo"), false);
  assert.equal(isValidCustomMentionQuery("foo  bar"), false);
  assert.equal(isValidCustomMentionQuery("Jd Mcp Coding "), false);
  assert.equal(isValidCustomMentionQuery("Jd Mcp Coding Extra"), false);
  assert.equal(isValidCustomMentionQuery("Jd Mcp Coding 帮我按照思维导图的方式绘制一下feeds的"), false);
  assert.equal(isValidCustomMentionQuery("Jd 帮我画图"), false);
  assert.equal(isValidCustomMentionQuery("飞书 帮我查一下"), false);
  assert.equal(isValidCustomMentionQuery("帮我按照思维导图绘制"), false);
  assert.equal(isValidCustomMentionQuery("foo,bar"), false);
  assert.equal(isValidCustomMentionQuery("foo。"), false);
  assert.equal(isValidCustomMentionQuery("a".repeat(29)), false);
  assert.equal(isValidCustomMentionQuery("MyTool help me"), false);

  // Exact screenshot p1 regression even when "Jd Mcp Coding" is NOT in known dictionary
  const p1Text = "@Jd Mcp Coding 帮我按照思维导图的方式绘制一下feeds的";
  const rUnknown = resolveComposerCmdState({
    text: p1Text,
    cursorStart: p1Text.length,
    knownMentions: [{ name: "Gmail", desc: "邮件", kind: "扩展" }],
  });
  assert.equal(rUnknown.open, false);
  assert.equal(rUnknown.reason, "entered_body_text");
  assert.ok(!rUnknown.allowCustom);
}

// =========================================================================
// 3. Esc / outside-click dismissal stays closed on same @, reopens on new @
// =========================================================================
{
  // Open at index 0
  const open1 = resolveComposerCmdState({
    text: "@Gma",
    cursorStart: 4,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(open1.open, true);
  assert.equal(open1.startIdx, 0);

  // User presses Esc -> dismissedAt = { trigger: "@", startIdx: 0 }
  const dismissedAt = { trigger: open1.trigger, startIdx: open1.startIdx };

  // Subsequent typing on the SAME @ stays dismissed
  const afterType = resolveComposerCmdState({
    text: "@Gmail",
    cursorStart: 6,
    knownMentions: KNOWN_MENTIONS,
    dismissedAt,
  });
  assert.equal(afterType.open, false);
  assert.equal(afterType.reason, "dismissed");
  assert.equal(afterType.keepDismissed, true);

  // Deleting characters on the SAME @ stays dismissed
  const afterDelete = resolveComposerCmdState({
    text: "@G",
    cursorStart: 2,
    knownMentions: KNOWN_MENTIONS,
    dismissedAt,
  });
  assert.equal(afterDelete.open, false);
  assert.equal(afterDelete.reason, "dismissed");

  // Typing a NEW @ at a new position opens immediately
  const newAt = resolveComposerCmdState({
    text: "@Gma @Dri",
    cursorStart: 9,
    knownMentions: KNOWN_MENTIONS,
    dismissedAt,
  });
  assert.equal(newAt.open, true);
  assert.equal(newAt.startIdx, 5);
  assert.equal(newAt.matchedMentions[0].name, "Google Drive");
}

// =========================================================================
// 4. Caret moving out of @ token range or selecting range closes popover
// =========================================================================
{
  // Caret moved before @
  const beforeAt = resolveComposerCmdState({
    text: "请帮我查 @Gmail",
    cursorStart: 2,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(beforeAt.open, false);
  assert.equal(beforeAt.reason, "no_trigger");

  // Caret on next line
  const nextLine = resolveComposerCmdState({
    text: "@Gma\n正文",
    cursorStart: 7,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(nextLine.open, false);
  assert.equal(nextLine.reason, "no_trigger");

  // Non-collapsed selection range
  const selected = resolveComposerCmdState({
    text: "@Gmail",
    cursorStart: 1,
    cursorEnd: 5,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(selected.open, false);
  assert.equal(selected.reason, "selection_range");

  // Email address (not preceded by start or whitespace) does not open
  const email = resolveComposerCmdState({
    text: "user@gmail",
    cursorStart: 10,
    knownMentions: KNOWN_MENTIONS,
  });
  assert.equal(email.open, false);
}

// =========================================================================
// 5. Grouped popover visual ordering matches flat keyboard navigation order
// =========================================================================
{
  const grouped = groupComposerCmdItems("@", [
    { action: "mention", name: "Gmail", desc: "邮件", kind: "扩展" },
    { action: "mention", name: "custom-x", desc: "自定义", kind: "自定义" },
    { action: "mention", name: "Jd Mcp Coding", desc: "本机 MCP", kind: "MCP" },
    { action: "mention", name: "apple-design", desc: "HIG", kind: "Skill" },
    { action: "mention", name: "选择窗口", desc: "共享窗口", kind: "桌面版 Gemini" },
  ]);
  assert.deepEqual(
    grouped.groups.map((g) => g.title),
    ["本机 MCP", "桌面版 Gemini", "Skill", "关联的应用", "自定义"],
  );
  // Every flatIdx is sequential 0..N-1 in exact rendered order so ArrowDown never jumps
  const flatIndices = grouped.groups.flatMap((g) => g.items.map((it) => it.flatIdx));
  assert.deepEqual(flatIndices, [0, 1, 2, 3, 4]);
  assert.deepEqual(
    grouped.orderedItems.map((it) => it.name),
    ["Jd Mcp Coding", "选择窗口", "apple-design", "Gmail", "custom-x"],
  );
}

// =========================================================================
// 6. Voice interim replacement (never appends) + final dedup & overlap strip
// =========================================================================
{
  // Overlap dedup handles p3's rolling-window tail repeat ("这样的一个形式。这样的一个形式")
  assert.equal(
    dedupeVoiceOverlap("分别用了ABC方法这样的一个形式。", "这样的一个形式"),
    "",
  );
  assert.equal(
    dedupeVoiceOverlap("分别用了ABC方法这样的一个形式。", "这样的一个形式，然后到D"),
    "，然后到D",
  );

  const vc = createVoiceComposerController();
  const { sessionId } = vc.beginSession({ currentValue: "@Jd Mcp Coding ", selectionStart: 15, selectionEnd: 15 });
  assert.equal(vc.onState("listening", { sessionId }).accepted, true);

  // Interim updates replace ONLY the unfinalized span, never append
  let r = vc.onPartial("帮我", { sessionId, resultIndex: 0 });
  assert.equal(r.applied, true);
  assert.equal(r.value, "@Jd Mcp Coding 帮我");

  r = vc.onPartial("帮我按照思维导图", { sessionId, resultIndex: 0 });
  assert.equal(r.applied, true);
  assert.equal(r.value, "@Jd Mcp Coding 帮我按照思维导图");

  r = vc.onPartial("帮我按照思维导图的方式绘制", { sessionId, resultIndex: 0 });
  assert.equal(r.applied, true);
  assert.equal(r.value, "@Jd Mcp Coding 帮我按照思维导图的方式绘制");

  // First final commits segment once
  const f1 = vc.onFinal("帮我按照思维导图的方式绘制。", { sessionId, resultIndex: 0, keepAlive: true });
  assert.equal(f1.applied, true);
  assert.equal(f1.value, "@Jd Mcp Coding 帮我按照思维导图的方式绘制。");
  assert.equal(f1.ended, false);

  // Duplicate final with SAME resultIndex is ignored
  const f1DupIdx = vc.onFinal("帮我按照思维导图的方式绘制。", { sessionId, resultIndex: 0, keepAlive: true });
  assert.equal(f1DupIdx.applied, false);
  assert.equal(f1DupIdx.reason, "duplicate_result_index");

  // Duplicate final WITHOUT resultIndex matching already-committed tail is ignored
  const f1DupText = vc.onFinal("帮我按照思维导图的方式绘制。", { sessionId, keepAlive: true });
  assert.equal(f1DupText.applied, false);
  assert.equal(f1DupText.reason, "duplicate_final_text");

  // Rolling window tail repeat partial ("方式绘制") is stripped cleanly
  const overlapPartial = vc.onPartial("方式绘制", { sessionId, resultIndex: 1 });
  assert.equal(overlapPartial.applied, true);
  assert.equal(overlapPartial.value, "@Jd Mcp Coding 帮我按照思维导图的方式绘制。");

  // New speech continues cleanly without duplicating previous sentence
  const p2 = vc.onPartial("方式绘制下一个节点", { sessionId, resultIndex: 1 });
  assert.equal(p2.applied, true);
  assert.equal(p2.value, "@Jd Mcp Coding 帮我按照思维导图的方式绘制。下一个节点");

  const f2 = vc.onFinal("方式绘制下一个节点", { sessionId, resultIndex: 1, keepAlive: false });
  assert.equal(f2.applied, true);
  assert.equal(f2.value, "@Jd Mcp Coding 帮我按照思维导图的方式绘制。下一个节点");
  assert.equal(f2.ended, true);
}

// =========================================================================
// 7. Manual edit during recording freezes anchor (typing/deleting never repeats!)
// =========================================================================
{
  const vc = createVoiceComposerController();
  const { sessionId } = vc.beginSession({ currentValue: "@Jd Mcp Coding ", selectionStart: 15, selectionEnd: 15 });
  vc.onState("listening", { sessionId });

  const p1 = vc.onPartial("帮我按照思维导图的方式绘制一下feeds的", { sessionId, resultIndex: 0 });
  assert.equal(p1.value, "@Jd Mcp Coding 帮我按照思维导图的方式绘制一下feeds的");

  // User deletes a character or types manually -> input handler calls onManualEdit()
  const editRes = vc.onManualEdit();
  assert.equal(editRes.frozen, true);
  assert.equal(vc.getSnapshot().frozen, true);

  // Subsequent cumulative partial from the same utterance MUST be ignored (no re-append!)
  const pAfterEdit = vc.onPartial("帮我按照思维导图的方式绘制一下feeds的流程图", { sessionId, resultIndex: 0 });
  assert.equal(pAfterEdit.applied, false);
  assert.equal(pAfterEdit.reason, "anchor_frozen");

  // Subsequent final on stop MUST ALSO be ignored (no duplicate echo!)
  vc.requestStop();
  const fAfterEdit = vc.onFinal("帮我按照思维导图的方式绘制一下feeds的流程图", { sessionId, resultIndex: 0, keepAlive: false });
  assert.equal(fAfterEdit.applied, false);
  assert.equal(fAfterEdit.reason, "anchor_frozen");
  assert.equal(fAfterEdit.ended, true);

  // Starting a brand-new recording session later gets a fresh unfrozen anchor
  const s2 = vc.beginSession({ currentValue: "@Jd Mcp Coding 修改后的文字", selectionStart: 21, selectionEnd: 21 });
  assert.notEqual(s2.sessionId, sessionId);
  assert.equal(vc.getSnapshot().frozen, false);
  const pNew = vc.onPartial("继续补充", { sessionId: s2.sessionId, resultIndex: 0 });
  assert.equal(pNew.applied, true);
  assert.equal(pNew.value, "@Jd Mcp Coding 修改后的文字继续补充");
}

// =========================================================================
// 8. Send no-echo across all 3 required timings + synchronous draft clearing
// =========================================================================
{
  // Helper simulating composer value + localStorage draft + voice controller
  function createComposerHarness() {
    const vc = createVoiceComposerController();
    let inputValue = "";
    let storedDraft = "";
    let nativeStops = 0;

    return {
      get value() { return inputValue; },
      get draft() { return storedDraft; },
      get nativeStops() { return nativeStops; },
      startVoice() {
        const { sessionId } = vc.beginSession({ currentValue: inputValue, selectionStart: inputValue.length, selectionEnd: inputValue.length });
        vc.onState("listening", { sessionId });
        return sessionId;
      },
      stopVoiceByUser() {
        const res = vc.requestStop();
        if (res.shouldStopNative) nativeStops += 1;
        return res;
      },
      emitBridge(evt) {
        if (evt.type === "partial") {
          const r = vc.onPartial(evt.text, { sessionId: evt.sessionId ?? null, resultIndex: evt.resultIndex ?? null });
          if (r.applied) { inputValue = r.value; storedDraft = r.value; }
          return r;
        }
        if (evt.type === "final") {
          const r = vc.onFinal(evt.text, { sessionId: evt.sessionId ?? null, resultIndex: evt.resultIndex ?? null, keepAlive: Boolean(evt.keepAlive) });
          if (r.applied) { inputValue = r.value; storedDraft = r.value; }
          return r;
        }
        if (evt.type === "state") {
          return vc.onState(evt.state, { sessionId: evt.sessionId ?? null });
        }
      },
      send() {
        const inv = vc.invalidateForSend();
        if (inv.shouldStopNative) nativeStops += 1;
        const sent = inputValue.trim();
        inputValue = "";
        storedDraft = "";
        return sent;
      },
      typeAfterSend(text) {
        inputValue = text;
        storedDraft = text;
      },
    };
  }

  // Timing A: Send WHILE recording (with late partial + late final arriving afterwards)
  {
    const h = createComposerHarness();
    const sid = h.startVoice();
    h.emitBridge({ type: "partial", text: "帮我分析链路", sessionId: sid });
    assert.equal(h.value, "帮我分析链路");
    assert.equal(h.draft, "帮我分析链路");

    const sent = h.send();
    assert.equal(sent, "帮我分析链路");
    assert.equal(h.nativeStops, 1, "send stops active voice session");
    assert.equal(h.value, "");
    assert.equal(h.draft, "");

    // Late partial & final (both with old sessionId AND without sessionId like legacy native bridge)
    assert.equal(h.emitBridge({ type: "partial", text: "帮我分析链路图", sessionId: sid }).applied, false);
    assert.equal(h.emitBridge({ type: "final", text: "帮我分析链路图", sessionId: sid }).applied, false);
    assert.equal(h.emitBridge({ type: "partial", text: "帮我分析链路图" }).applied, false);
    assert.equal(h.emitBridge({ type: "final", text: "帮我分析链路图" }).applied, false);
    assert.equal(h.emitBridge({ type: "state", state: "listening", sessionId: sid }).accepted, false);
    assert.equal(h.value, "", "composer must remain empty after send");
    assert.equal(h.draft, "", "persisted draft must remain empty after send");
  }

  // Timing B: Stop recording first, then send (both before and after stop's final arrives)
  {
    // B1: final arrives before send
    const h1 = createComposerHarness();
    const sid1 = h1.startVoice();
    h1.emitBridge({ type: "partial", text: "停录后发送测试", sessionId: sid1 });
    h1.stopVoiceByUser();
    h1.emitBridge({ type: "final", text: "停录后发送测试", sessionId: sid1 });
    assert.equal(h1.value, "停录后发送测试");
    assert.equal(h1.send(), "停录后发送测试");
    assert.equal(h1.value, "");
    assert.equal(h1.draft, "");

    // B2: user clicks Stop, then IMMEDIATELY clicks Send before native's 450ms final arrives
    const h2 = createComposerHarness();
    const sid2 = h2.startVoice();
    h2.emitBridge({ type: "partial", text: "刚停录立刻点发送", sessionId: sid2 });
    h2.stopVoiceByUser();
    assert.equal(h2.send(), "刚停录立刻点发送");
    assert.equal(h2.value, "");
    assert.equal(h2.draft, "");
    // 450ms later, native's finalizeFallbackTimer fires final
    const lateAfterStopSend = h2.emitBridge({ type: "final", text: "刚停录立刻点发送" });
    assert.equal(lateAfterStopSend.applied, false);
    assert.equal(h2.value, "", "late final after stop+send must NOT echo back");
    assert.equal(h2.draft, "");
  }

  // Timing C: Late final arrives after send AND user has already started typing a new message
  {
    const h = createComposerHarness();
    const sid = h.startVoice();
    h.emitBridge({ type: "partial", text: "第一句已经发出去的话", sessionId: sid });
    assert.equal(h.send(), "第一句已经发出去的话");
    h.typeAfterSend("第二句新内容");
    assert.equal(h.emitBridge({ type: "final", text: "第一句已经发出去的话", sessionId: sid }).applied, false);
    assert.equal(h.emitBridge({ type: "final", text: "第一句已经发出去的话" }).applied, false);
    assert.equal(h.value, "第二句新内容", "late final must never overwrite or append to new input");
    assert.equal(h.draft, "第二句新内容");
  }

  // Timing D: Trash/Cancel during recording restores pre-recording text and rejects late events
  {
    const vc = createVoiceComposerController();
    const { sessionId } = vc.beginSession({ currentValue: "已有草稿 ", selectionStart: 5, selectionEnd: 5 });
    vc.onState("listening", { sessionId });
    const p1 = vc.onPartial("临时口述内容", { sessionId, resultIndex: 0 });
    assert.equal(p1.value, "已有草稿 临时口述内容");
    const cancelled = vc.cancelSession();
    assert.equal(cancelled.shouldStopNative, true);
    assert.equal(cancelled.restored, true);
    assert.equal(cancelled.value, "已有草稿 ");
    assert.equal(cancelled.caret, 5);
    assert.equal(vc.onPartial("取消后晚到词", { sessionId }).applied, false);
    assert.equal(vc.onFinal("取消后晚到终态", { sessionId }).applied, false);
    assert.equal(vc.onFinal("取消后无ID终态").applied, false);
  }
}

// =========================================================================
// 9. Rendered HTML / CSS / Script wiring invariants
// =========================================================================
{
  const html = renderCooperationHtml("test-token");
  assert.ok(html.includes("__gcComposerState"), "HTML injects composer state machine helpers");
  assert.ok(html.includes("composer-cmd-group-label"), "HTML includes grouped @ popover styles/markup");
  assert.ok(html.includes("composer-cmd-foot"), "HTML includes @ popover footer hint");
  assert.ok(html.includes("__gcClearQueueDraft"), "HTML wires synchronous draft clearing");
  assert.ok(html.includes("voiceCtrl.onManualEdit()"), "Manual edit freezes voice anchor instead of re-splicing prefix");
  assert.ok(html.includes("width: min(480px, 100%)"), "@ popover has harmonized width instead of full-width floating card");
  assert.ok(html.includes(':root[data-theme="light"] .composer-cmd-popover'), "@ popover has dedicated light theme styling");
  assert.ok(html.includes(':root[data-theme="dark"] .composer-cmd-popover'), "@ popover has dedicated dark theme styling");
  assert.ok(html.includes("dismissCurrent: true"), "Esc / outside click records sticky dismissal for current @");

  // Verify bundled client script syntax compiles cleanly via Function constructor
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 2, "inline scripts present");
  for (const code of scripts) {
    assert.doesNotThrow(() => new Function(code), "inline client script must have valid JS syntax");
  }
}

console.log("PASS: composer_state.test.js (@ completion/custom/Esc/caret/groups, voice interim/dedup/manual-edit freeze, send no-echo 3 timings, HTML syntax)");
