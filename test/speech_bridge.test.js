/**
 * Unified Local Voice-to-Text Bridge Tests (Mac Swift Speech + Windows System.Speech):
 * - Unified bridge protocol: start / stop / partial(text) / final(text) / error(code) / state
 * - Windows PowerShell script safety: locale sanitization, clamped silenceTimeoutMs, -MessageData event scoping, on-device System.Speech
 * - Windows bridge lifecycle: start -> partial -> stop -> final -> state:stopped; mic_denied / no_microphone errors; unsupported platform guard; openSettings URI
 * - macOS native contract: SFSpeechRecognizer on-device (requiresOnDeviceRecognition = true), AVAudioEngine, Info.plist usage strings, audio-input entitlement
 * - Frontend contract: single web implementation, stop-before-state-reset on send, manual send (never auto-sends), Fn / Win+H fallback hints
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

import {
  buildWindowsSpeechScript,
  classifySpeechProtocolEvent,
  createWindowsSpeechBridge,
} from "../src/cooperation/speech_win.js";
import { renderCooperationBody } from "../src/cooperation/web_html_body.js";
const BODY_HTML = renderCooperationBody();
import { CLIENT_SCRIPT_PART as SEND_JS } from "../src/cooperation/web_client_send.js";

import { fileURLToPath } from "node:url";
const rootDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const swiftBridgeSrc = fs.readFileSync(
  path.join(rootDir, "apps/chouchoupaw-menubar/speech_bridge.swift"),
  "utf8"
);
const buildShSrc = fs.readFileSync(
  path.join(rootDir, "apps/chouchoupaw-menubar/build.sh"),
  "utf8"
);
const entitlementsSrc = fs.readFileSync(
  path.join(rootDir, "apps/chouchoupaw-menubar/entitlements.plist"),
  "utf8"
);

// 1. Protocol event classifier (partial / final / state / error / invalid)
assert.deepEqual(
  classifySpeechProtocolEvent(JSON.stringify({ type: "partial", text: "你好" })),
  { type: "partial", text: "你好" }
);
assert.deepEqual(
  classifySpeechProtocolEvent(JSON.stringify({ type: "final", text: "你好世界", reason: "silence_timeout" })),
  { type: "final", text: "你好世界", reason: "silence_timeout" }
);
assert.deepEqual(
  classifySpeechProtocolEvent(JSON.stringify({ type: "state", state: "listening", onDevice: true, engine: "windows_speech", locale: "zh-CN" })),
  { type: "state", state: "listening", onDevice: true, engine: "windows_speech", locale: "zh-CN" }
);
assert.deepEqual(
  classifySpeechProtocolEvent(JSON.stringify({
    type: "error",
    code: "mic_denied",
    message: "麦克风权限未开启",
    settingsPath: "设置 → 隐私和安全性 → 麦克风",
    target: "microphone",
    canOpenSettings: true,
  })),
  {
    type: "error",
    code: "mic_denied",
    message: "麦克风权限未开启",
    settingsPath: "设置 → 隐私和安全性 → 麦克风",
    target: "microphone",
    canOpenSettings: true,
  }
);
assert.equal(classifySpeechProtocolEvent("non-json log line"), null);

// 2. PowerShell script builder: locale sanitization, timeout clamping, -MessageData scoping
const psScript = buildWindowsSpeechScript({ locale: "zh-CN; rm -rf /", silenceTimeoutMs: 500 });
assert.ok(psScript.includes("zh-CN"), "invalid locale falls back to zh-CN");
assert.equal(psScript.includes("rm -rf"), false, "locale injection must be stripped");
assert.ok(psScript.includes("FromMilliseconds(1500)"), "silenceTimeoutMs clamps lower bound to 1500ms");
assert.ok(psScript.includes("-MessageData $state"), "Register-ObjectEvent must pass $state via -MessageData");
assert.ok(psScript.includes("$Event.MessageData"), "Event action must read synchronized state from $Event.MessageData");
assert.ok(psScript.includes("System.Speech.Recognition.SpeechRecognitionEngine"), "Uses on-device System.Speech");

// 3. Windows bridge unsupported platform (macOS/Linux)
{
  const events = [];
  const bridge = createWindowsSpeechBridge({ platform: "darwin", emitEvent: (e) => events.push(e) });
  assert.equal(bridge.isSupported(), false);
  assert.equal(bridge.getStatus().supported, false);
  const startRes = bridge.start();
  assert.equal(startRes.ok, false);
  assert.equal(startRes.code, "bridge_unavailable");
  assert.equal(events[0]?.type, "error");
  assert.equal(bridge.openSettings("microphone").ok, false);
}

// 4. Windows bridge full mocked lifecycle (start -> partial -> stop -> final -> stopped + openSettings)
{
  const events = [];
  const spawns = [];
  let stdinWritten = "";
  let mockProc = null;

  const mockSpawn = (cmd, args) => {
    spawns.push({ cmd, args });
    if (cmd === "explorer.exe") {
      return { unref() {} };
    }
    const p = new EventEmitter();
    p.stdout = new EventEmitter();
    p.stderr = new EventEmitter();
    p.stdin = {
      write(chunk) {
        stdinWritten += String(chunk);
        if (stdinWritten.includes("STOP")) {
          p.stdout.emit("data", JSON.stringify({ type: "final", text: "测试语音输入", reason: "user_stop" }) + "\n");
          p.stdout.emit("data", JSON.stringify({ type: "state", state: "stopped" }) + "\n");
          p.emit("close", 0);
        }
      },
      end() {},
    };
    p.kill = () => {};
    mockProc = p;
    return p;
  };

  const bridge = createWindowsSpeechBridge({
    platform: "win32",
    spawnImpl: mockSpawn,
    emitEvent: (e) => events.push(e),
  });

  assert.equal(bridge.isSupported(), true);
  assert.equal(bridge.getStatus().engine, "windows_speech");
  const startRes = bridge.start({ locale: "zh-CN", silenceTimeoutMs: 3500 });
  assert.equal(startRes.ok, true);
  assert.equal(spawns[0].cmd, "powershell.exe");

  mockProc.stdout.emit("data", JSON.stringify({ type: "state", state: "listening", onDevice: true, locale: "zh-CN" }) + "\n");
  mockProc.stdout.emit("data", JSON.stringify({ type: "partial", text: "测试语音" }) + "\n");

  const stopRes = bridge.stop();
  assert.equal(stopRes.ok, true);
  assert.ok(stdinWritten.includes("STOP"), "stop() must write STOP to PowerShell stdin");

  assert.equal(events.some((e) => e.type === "state" && e.state === "listening"), true);
  assert.equal(events.some((e) => e.type === "partial" && e.text === "测试语音"), true);
  assert.equal(events.some((e) => e.type === "final" && e.text === "测试语音输入" && e.reason === "user_stop"), true);
  assert.equal(events.some((e) => e.type === "state" && e.state === "stopped"), true);

  const micSettings = bridge.openSettings("microphone");
  assert.equal(micSettings.ok, true);
  assert.equal(micSettings.uri, "ms-settings:privacy-microphone");
  const spSettings = bridge.openSettings("speech");
  assert.equal(spSettings.ok, true);
  assert.equal(spSettings.uri, "ms-settings:privacy-speech");
}

// 5. macOS Swift + Info.plist + Entitlements invariants
assert.ok(swiftBridgeSrc.includes("SFSpeechRecognizer"), "Mac bridge uses SFSpeechRecognizer");
assert.ok(swiftBridgeSrc.includes("AVAudioEngine"), "Mac bridge uses AVAudioEngine");
assert.ok(swiftBridgeSrc.includes("requiresOnDeviceRecognition = true"), "Mac bridge enforces on-device recognition (no audio upload)");
assert.ok(swiftBridgeSrc.includes("zh-CN"), "Mac bridge defaults to Chinese locale");
assert.ok(swiftBridgeSrc.includes("mic_denied") && swiftBridgeSrc.includes("speech_denied") && swiftBridgeSrc.includes("no_microphone"), "Mac bridge emits structured permission/device error codes");
assert.ok(swiftBridgeSrc.includes("tapInstalled"), "Mac bridge guards removeTap with tapInstalled");
assert.ok(buildShSrc.includes("NSMicrophoneUsageDescription"), "Info.plist declares microphone usage description");
assert.ok(buildShSrc.includes("NSSpeechRecognitionUsageDescription"), "Info.plist declares speech recognition usage description");
assert.ok(entitlementsSrc.includes("com.apple.security.device.audio-input"), "Entitlements declare audio-input");

// 6. Web layer invariants (single UI, real-time partial, final caret at end, no auto-send, stop before reset, fallback hints)
assert.ok(BODY_HTML.includes('id="btnQueueVoice"'), "Composer renders microphone button");
assert.ok(BODY_HTML.includes('id="queueVoiceInlineBar"'), "Composer renders inline footer voice bar replacing stop slot");
assert.ok(BODY_HTML.includes('id="queueVoiceNotice"'), "Composer renders voice error notice banner");
const footerBlock = BODY_HTML.match(/<div class="unified-composer-footer">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>/);
assert.ok(footerBlock && footerBlock[1].includes('id="queueVoiceInlineBar"'), "Inline voice bar sits inside unified-composer-footer");
assert.ok(
  /<div class="unified-composer-footer-left">[\s\S]*?id="btnAddQueueImages"[\s\S]*?id="queueVoiceInlineBar"[\s\S]*?<\/div>\s*<div class="unified-composer-footer-right">/.test(BODY_HTML),
  "Inline voice bar sits inside unified-composer-footer-left so attachment and right-side send controls stay accessible while recording"
);
assert.ok(SEND_JS.includes("window.__gcSpeechBridgeEvent ="), "Unified native-to-web event handler exists");
assert.ok(SEND_JS.includes("inputEl.setSelectionRange(caret, caret)"), "Caret moves to end of recognized text");
assert.ok(SEND_JS.includes("连按两下 Fn") && SEND_JS.includes("Win+H"), "System dictation fallback shortcut hints exist");
const stopActiveBlock = SEND_JS.match(/window\.__gcStopVoiceInputIfActive = \(\) => \{([\s\S]*?)\};/);
assert.ok(stopActiveBlock, "__gcStopVoiceInputIfActive must exist");
assert.ok(
  stopActiveBlock[1].indexOf("stopVoiceInput({ force: true })") < stopActiveBlock[1].indexOf("setMicVisualState(false)"),
  "__gcStopVoiceInputIfActive must send stop signal BEFORE clearing visual listening state"
);

// 7. Continuous keep-alive, pause-reset segment preservation, inline start/stop-only pill, full-width waveform & light/dark surfaces
assert.deepEqual(
  classifySpeechProtocolEvent(JSON.stringify({ type: "level", rms: 0.42 })),
  { type: "level", rms: 0.42 }
);
assert.deepEqual(
  classifySpeechProtocolEvent(JSON.stringify({ type: "final", text: "第一段话", reason: "segment_commit", keepAlive: true })),
  { type: "final", text: "第一段话", reason: "segment_commit", keepAlive: true }
);
const keepAlivePsScript = buildWindowsSpeechScript({ locale: "zh-CN", silenceTimeoutMs: 0, keepAlive: true });
assert.ok(keepAlivePsScript.includes("$keepAlive = $true"), "Windows speech script supports continuous keepAlive without silence auto-stop");
assert.ok(swiftBridgeSrc.includes("keepAliveMode"), "Mac Swift bridge supports continuous keepAlive mode");
assert.ok(swiftBridgeSrc.includes("isLikelySegmentReset"), "Mac Swift bridge detects Apple Speech pause-reset and commits previous segment");
assert.ok(swiftBridgeSrc.includes("scheduleTaskRotation"), "Mac Swift bridge seamlessly rotates SFSpeechRecognitionTask without dropping audioEngine");
assert.ok(swiftBridgeSrc.includes('"type": "level"'), "Mac Swift bridge emits real-time mic RMS level events for waveform");
assert.ok(SEND_JS.includes("isLikelyVoiceSegmentReset"), "Web voice handler guards against partial reset wiping prior Chinese text");
assert.ok(SEND_JS.includes("gc_queue_draft_v1"), "Queue composer persists unsent draft across tab switches");
assert.ok(SEND_JS.includes("pushVoiceWaveSample"), "Voice pill renders live audio waveform bars");
assert.ok(SEND_JS.includes("syncVoiceWaveBarCount"), "Voice pill dynamically scales bar count to fill full width");
assert.equal(SEND_JS.includes("data-voice-send"), false, "Voice UI must NOT include up-arrow send button");
assert.ok(SEND_JS.includes("data-voice-discard"), "Voice bar includes left trash/discard button");
assert.ok(SEND_JS.includes("data-voice-stop"), "Voice bar includes right stop button");
assert.ok(SEND_JS.includes("is-voice-recording"), "Voice recording toggles footer replacement state");
const hudCssSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/hud/hud.css"), "utf8");
assert.ok(hudCssSrc.includes(".unified-composer-footer.is-voice-recording > .unified-composer-footer-left"), "hud.css hides redundant footer-left controls while recording");
assert.ok(hudCssSrc.includes(".unified-composer-footer.is-voice-recording > .unified-composer-footer-right"), "hud.css hides footer-right controls while recording so waveform pill spans full width");
assert.ok(hudCssSrc.includes("flex-wrap: nowrap !important"), "hud.css prevents footer wrapping while voice recording pill is active");
assert.ok(hudCssSrc.includes(':root[data-theme="light"] .queue-voice-inline-pill'), "hud.css styles dedicated light/white background voice pill");
assert.ok(hudCssSrc.includes(':root[data-theme="dark"] .queue-voice-inline-pill'), "hud.css styles dedicated dark/black background voice pill");
assert.ok(hudCssSrc.includes(".voice-pill-wave"), "hud.css styles live full-width waveform bars");
assert.equal(hudCssSrc.includes(".voice-pill-send"), false, "hud.css removes blue up-arrow send button styling");

console.log("PASS: speech_bridge.test.js (unified protocol, Win System.Speech lifecycle, Mac Swift on-device & plist/entitlements, Web UI invariants)");
