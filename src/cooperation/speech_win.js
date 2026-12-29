import { spawn } from "node:child_process";

/**
 * Local Windows Speech Recognition bridge (100% on-device via .NET System.Speech.Recognition).
 * Never uploads audio. Emits the exact unified speech bridge protocol:
 *   { type: "state", state: "listening" | "stopped", onDevice: true, engine: "windows_speech", locale }
 *   { type: "partial", text }
 *   { type: "final", text, reason }
 *   { type: "error", code, message, settingsPath, target, canOpenSettings }
 */

export function buildWindowsSpeechScript({ locale = "zh-CN", silenceTimeoutMs = 3500, keepAlive = false } = {}) {
  const safeLocale = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(String(locale || ""))
    ? String(locale)
    : "zh-CN";
  const isKeepAlive = Boolean(keepAlive) || Number(silenceTimeoutMs) === 0;
  const clampedMs = Math.max(1500, Math.min(15000, Math.round(Number(silenceTimeoutMs) || 3500)));

  return `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8

function Emit-Json($obj) {
  $json = ($obj | ConvertTo-Json -Compress -Depth 4)
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

try {
  Add-Type -AssemblyName System.Speech
} catch {
  Emit-Json @{
    type = 'error'
    code = 'recognizer_unavailable'
    message = '无法加载 Windows 本地语音识别组件（System.Speech），可使用 Win+H 系统听写。'
    settingsPath = '设置 → 时间和语言 → 语音'
    target = 'speech'
    canOpenSettings = $true
  }
  Emit-Json @{ type = 'state'; state = 'stopped' }
  exit 0
}

$installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
if ($installed.Count -eq 0) {
  Emit-Json @{
    type = 'error'
    code = 'recognizer_unavailable'
    message = '未检测到 Windows 本地语音识别语言包（不上传录音）。请在「设置 → 时间和语言 → 语音」添加中文语音包，或按 Win+H 使用系统听写。'
    settingsPath = '设置 → 时间和语言 → 语音'
    target = 'speech'
    canOpenSettings = $true
  }
  Emit-Json @{ type = 'state'; state = 'stopped' }
  exit 0
}

$chosen = $installed | Where-Object { $_.Culture.Name -ieq '${safeLocale}' } | Select-Object -First 1
if (-not $chosen) {
  $chosen = $installed | Where-Object { $_.Culture.Name -like 'zh-*' } | Select-Object -First 1
}
if (-not $chosen) {
  $chosen = $installed | Select-Object -First 1
}

$engine = $null
try {
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosen)
  $grammar = New-Object System.Speech.Recognition.DictationGrammar
  $engine.LoadGrammar($grammar)
  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)
  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(${clampedMs})
  $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(${clampedMs})
  $engine.SetInputToDefaultAudioDevice()
} catch {
  $msg = $_.Exception.Message
  $isDenied = $msg -match 'Access is denied|E_ACCESSDENIED|permission|0x80070005|0x8004503a'
  $isNoMic = $msg -match 'No audio|device|wave|microphone|0x80045017'
  if ($isDenied) {
    Emit-Json @{
      type = 'error'
      code = 'mic_denied'
      message = '麦克风权限未开启。请前往「设置 → 隐私和安全性 → 麦克风」允许桌面应用访问麦克风后重试。'
      settingsPath = '设置 → 隐私和安全性 → 麦克风'
      target = 'microphone'
      canOpenSettings = $true
    }
  } elseif ($isNoMic) {
    Emit-Json @{
      type = 'error'
      code = 'no_microphone'
      message = '未检测到可用麦克风输入设备，请检查 Windows 声音输入设置。'
      settingsPath = '设置 → 系统 → 声音'
      target = 'microphone'
      canOpenSettings = $true
    }
  } else {
    Emit-Json @{
      type = 'error'
      code = 'recognition_failed'
      message = "Windows 本地语音识别初始化失败：$msg"
      settingsPath = '设置 → 隐私和安全性 → 麦克风'
      target = 'microphone'
      canOpenSettings = $true
    }
  }
  if ($engine) { try { $engine.Dispose() } catch {} }
  Emit-Json @{ type = 'state'; state = 'stopped' }
  exit 0
}

$state = [hashtable]::Synchronized(@{
  committed = ''
  hypothesis = ''
  lastActivity = [DateTime]::UtcNow
  hasSpeech = $false
  done = $false
  reason = 'user_stop'
})

$hypSub = Register-ObjectEvent -InputObject $engine -EventName 'SpeechHypothesized' -MessageData $state -Action {
  $st = $Event.MessageData
  $txt = ''
  try { $txt = [string]$Event.SourceEventArgs.Result.Text } catch {}
  if ($txt) {
    $st.hypothesis = $txt
    $st.hasSpeech = $true
    $st.lastActivity = [DateTime]::UtcNow
    $full = ($st.committed + $txt).Trim()
    $json = (@{ type = 'partial'; text = $full } | ConvertTo-Json -Compress -Depth 4)
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
  }
}

$recSub = Register-ObjectEvent -InputObject $engine -EventName 'SpeechRecognized' -MessageData $state -Action {
  $st = $Event.MessageData
  $txt = ''
  try { $txt = [string]$Event.SourceEventArgs.Result.Text } catch {}
  if ($txt) {
    $st.committed = ($st.committed + $txt).Trim()
    $st.hypothesis = ''
    $st.hasSpeech = $true
    $st.lastActivity = [DateTime]::UtcNow
    $json = (@{ type = 'partial'; text = $st.committed } | ConvertTo-Json -Compress -Depth 4)
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
  }
}

$stdinTask = [Console]::In.ReadLineAsync()
$engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
Emit-Json @{
  type = 'state'
  state = 'listening'
  onDevice = $true
  engine = 'windows_speech'
  locale = $chosen.Culture.Name
}

$keepAlive = ${isKeepAlive ? "$true" : "$false"}
$silenceMs = ${clampedMs}
$initialMs = 8000
while (-not $state.done) {
  Start-Sleep -Milliseconds 120
  if ($stdinTask.IsCompleted) {
    $line = ''
    try { $line = [string]$stdinTask.Result } catch {}
    if (-not $line -or $line.Trim().ToUpperInvariant() -eq 'STOP') {
      $state.reason = 'user_stop'
      $state.done = $true
      break
    }
    $stdinTask = [Console]::In.ReadLineAsync()
  }
  if (-not $keepAlive) {
    $elapsed = ([DateTime]::UtcNow - $state.lastActivity).TotalMilliseconds
    if ($state.hasSpeech -and $elapsed -ge $silenceMs) {
      $state.reason = 'silence_timeout'
      $state.done = $true
      break
    }
    if ((-not $state.hasSpeech) -and $elapsed -ge $initialMs) {
      $state.reason = 'silence_timeout'
      $state.done = $true
      break
    }
  }
}

try { $engine.RecognizeAsyncStop() } catch {}
Start-Sleep -Milliseconds 220
try { Unregister-Event -SubscriptionId $hypSub.Id -ErrorAction SilentlyContinue } catch {}
try { Unregister-Event -SubscriptionId $recSub.Id -ErrorAction SilentlyContinue } catch {}
try { $engine.Dispose() } catch {}

$finalText = ($state.committed + $state.hypothesis).Trim()
Emit-Json @{
  type = 'final'
  text = $finalText
  reason = $state.reason
}
Emit-Json @{ type = 'state'; state = 'stopped' }
`.trim();
}

export function classifySpeechProtocolEvent(rawLine) {
  const trimmed = String(rawLine || "").trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  try {
    const obj = JSON.parse(trimmed);
    if (!obj || typeof obj !== "object") return null;
    const t = String(obj.type || "").toLowerCase();
    if (t === "level") {
      return { type: "level", rms: Number(obj.rms) || 0 };
    }
    if (t === "partial") {
      return {
        type: "partial",
        text: String(obj.text || ""),
        ...(obj.sessionId != null ? { sessionId: obj.sessionId } : {}),
        ...(obj.resultIndex != null ? { resultIndex: obj.resultIndex } : {}),
      };
    }
    if (t === "final") {
      return {
        type: "final",
        text: String(obj.text || ""),
        reason: String(obj.reason || "user_stop"),
        ...(obj.keepAlive ? { keepAlive: true } : {}),
        ...(obj.sessionId != null ? { sessionId: obj.sessionId } : {}),
        ...(obj.resultIndex != null ? { resultIndex: obj.resultIndex } : {}),
      };
    }
    if (t === "state") {
      return {
        type: "state",
        state: obj.state === "listening" ? "listening" : "stopped",
        onDevice: obj.onDevice !== false,
        engine: String(obj.engine || "windows_speech"),
        locale: String(obj.locale || "zh-CN"),
      };
    }
    if (t === "error") {
      return {
        type: "error",
        code: String(obj.code || "recognition_failed"),
        message: String(obj.message || "本地语音识别失败"),
        settingsPath: String(obj.settingsPath || ""),
        target: String(obj.target || ""),
        canOpenSettings: Boolean(obj.canOpenSettings),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function createWindowsSpeechBridge({
  spawnImpl = spawn,
  platform = process.platform,
  emitEvent = () => {},
} = {}) {
  let child = null;
  let listening = false;
  let stopping = false;
  let killTimer = null;
  let stdoutBuf = "";
  let emittedTerminal = false;

  function isSupported() {
    return platform === "win32";
  }

  function getStatus() {
    return {
      ok: true,
      platform,
      supported: isSupported(),
      engine: isSupported() ? "windows_speech" : "",
      listening,
      onDevice: true,
    };
  }

  function cleanupChild() {
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
    child = null;
    listening = false;
    stopping = false;
    stdoutBuf = "";
  }

  function start({ locale = "zh-CN", silenceTimeoutMs = 3500, keepAlive = false } = {}) {
    if (!isSupported()) {
      const evt = {
        type: "error",
        code: "bridge_unavailable",
        message: "当前平台未启用本地服务端 Windows 语音桥。",
        settingsPath: "",
        target: "",
        canOpenSettings: false,
      };
      emitEvent(evt);
      return { ok: false, error: evt.message, code: evt.code };
    }

    if (child) {
      stop();
    }

    const script = buildWindowsSpeechScript({ locale, silenceTimeoutMs, keepAlive });
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    emittedTerminal = false;
    stopping = false;
    stdoutBuf = "";

    try {
      child = spawnImpl("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-EncodedCommand",
        encoded,
      ], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      cleanupChild();
      const evt = {
        type: "error",
        code: "recognizer_unavailable",
        message: `无法启动 Windows 语音识别进程：${err?.message || err}`,
        settingsPath: "设置 → 时间和语言 → 语音",
        target: "speech",
        canOpenSettings: true,
      };
      emitEvent(evt);
      emitEvent({ type: "state", state: "stopped" });
      return { ok: false, error: evt.message, code: evt.code };
    }

    listening = true;
    const activeChild = child;

    activeChild.stdout?.on("data", (chunk) => {
      stdoutBuf += String(chunk || "");
      let idx;
      while ((idx = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, idx);
        stdoutBuf = stdoutBuf.slice(idx + 1);
        const evt = classifySpeechProtocolEvent(line);
        if (!evt) continue;
        if (evt.type === "state") {
          listening = evt.state === "listening";
          if (evt.state === "stopped") emittedTerminal = true;
        }
        if (evt.type === "final" || evt.type === "error") {
          emittedTerminal = true;
        }
        emitEvent(evt);
      }
    });

    activeChild.on("error", (err) => {
      if (child !== activeChild) return;
      cleanupChild();
      if (!emittedTerminal) {
        emittedTerminal = true;
        emitEvent({
          type: "error",
          code: "recognizer_unavailable",
          message: `Windows 语音识别启动失败：${err?.message || err}`,
          settingsPath: "设置 → 时间和语言 → 语音",
          target: "speech",
          canOpenSettings: true,
        });
        emitEvent({ type: "state", state: "stopped" });
      }
    });

    activeChild.on("close", () => {
      if (child !== activeChild) return;
      const hadTerminal = emittedTerminal;
      cleanupChild();
      if (!hadTerminal) {
        emitEvent({ type: "state", state: "stopped" });
      }
    });

    return { ok: true, listening: true, engine: "windows_speech", onDevice: true };
  }

  function stop() {
    if (!child) {
      listening = false;
      emitEvent({ type: "state", state: "stopped" });
      return { ok: true, stopped: true };
    }
    if (stopping) return { ok: true, stopping: true };
    stopping = true;
    const activeChild = child;
    try {
      activeChild.stdin?.write("STOP\n");
      activeChild.stdin?.end();
    } catch {}
    killTimer = setTimeout(() => {
      if (child === activeChild) {
        try { activeChild.kill(); } catch {}
        cleanupChild();
        if (!emittedTerminal) {
          emittedTerminal = true;
          emitEvent({ type: "state", state: "stopped" });
        }
      }
    }, 1500);
    return { ok: true, stopping: true };
  }

  function openSettings(target = "microphone") {
    if (!isSupported()) {
      return { ok: false, error: "仅 Windows 平台支持打开系统语音/麦克风设置" };
    }
    const uri = target === "speech"
      ? "ms-settings:privacy-speech"
      : "ms-settings:privacy-microphone";
    try {
      const p = spawnImpl("explorer.exe", [uri], {
        windowsHide: true,
        detached: true,
        stdio: "ignore",
      });
      p.unref?.();
      return { ok: true, uri };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  return {
    isSupported,
    getStatus,
    start,
    stop,
    openSettings,
  };
}
