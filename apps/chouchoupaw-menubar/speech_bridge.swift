import AVFoundation
import Cocoa
import Speech
import WebKit

/// Native macOS on-device Speech Recognition bridge for WKWebView.
/// Protocol (unified with Windows):
///   Web -> Native: { action: "start" | "stop" | "open_settings", locale?: "zh-CN", silenceTimeoutMs?: 0, keepAlive?: true, target?: "microphone" | "speech" }
///   Native -> Web: window.__gcSpeechBridgeEvent({ type: "state" | "partial" | "final" | "level" | "error", ... })
/// Privacy: Strictly on-device (`requiresOnDeviceRecognition = true`), never uploads audio.
final class SpeechBridgeManager {
    private let emitHandler: ([String: Any]) -> Void
    private var speechRecognizer: SFSpeechRecognizer?
    private let requestLock = NSLock()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private let audioEngine = AVAudioEngine()

    private var isListening = false
    private var isStopping = false
    private var tapInstalled = false
    private var hasEmittedFinal = false
    private var keepAliveMode = true
    private var sessionSeq: UInt64 = 0
    private var taskSeq: UInt64 = 0
    private var clientSessionId: Int? = nil
    private var lastTranscript: String = ""
    private var pendingStopReason: String = "user_stop"
    private var hasHeardSpeech = false
    private var lastRmsResetTime: CFAbsoluteTime = 0
    private var lastLevelEmitTime: CFAbsoluteTime = 0
    private var consecutiveRotateErrors: Int = 0
    private var lastRotateErrorTime: CFAbsoluteTime = 0

    private var silenceTimer: Timer?
    private var finalizeFallbackTimer: Timer?
    private var rotateTimer: Timer?
    private var silenceTimeoutSec: TimeInterval = 3.5
    private let initialSilenceTimeoutSec: TimeInterval = 8.0
    private let rmsSpeechThreshold: Float = 0.015

    init(emitHandler: @escaping ([String: Any]) -> Void) {
        self.emitHandler = emitHandler
    }

    func start(localeId: String = "zh-CN", silenceTimeoutMs: Int = 0, keepAlive: Bool = true, clientSessionId: Int? = nil) {
        DispatchQueue.main.async { [weak self] in
            self?.startOnMain(localeId: localeId, silenceTimeoutMs: silenceTimeoutMs, keepAlive: keepAlive, clientSessionId: clientSessionId)
        }
    }

    func rotate(clientSessionId: Int? = nil) {
        DispatchQueue.main.async { [weak self] in
            self?.rotateOnMain(clientSessionId: clientSessionId)
        }
    }

    func stop(reason: String = "user_stop") {
        DispatchQueue.main.async { [weak self] in
            self?.stopOnMain(reason: reason)
        }
    }

    func shutdown() {
        DispatchQueue.main.async { [weak self] in
            self?.teardownOnMain(emitStopped: false)
        }
    }

    private func setActiveRecognitionRequest(_ req: SFSpeechAudioBufferRecognitionRequest?) {
        requestLock.lock()
        recognitionRequest = req
        requestLock.unlock()
    }

    private func appendAudioBuffer(_ buffer: AVAudioPCMBuffer) {
        requestLock.lock()
        let req = recognitionRequest
        requestLock.unlock()
        req?.append(buffer)
    }

    private func endActiveRecognitionAudio() {
        requestLock.lock()
        let req = recognitionRequest
        requestLock.unlock()
        req?.endAudio()
    }

    private func startOnMain(localeId: String, silenceTimeoutMs: Int, keepAlive: Bool, clientSessionId: Int?) {
        teardownOnMain(emitStopped: false)
        sessionSeq &+= 1
        let seq = sessionSeq
        taskSeq = 0
        self.clientSessionId = clientSessionId
        lastTranscript = ""
        hasHeardSpeech = false
        hasEmittedFinal = false
        isStopping = false
        pendingStopReason = "user_stop"
        consecutiveRotateErrors = 0
        lastRotateErrorTime = 0
        keepAliveMode = keepAlive || silenceTimeoutMs <= 0
        if !keepAliveMode {
            let clampedMs = max(1500, min(15000, silenceTimeoutMs))
            silenceTimeoutSec = TimeInterval(clampedMs) / 1000.0
        }

        checkMicrophonePermission(seq: seq, localeId: localeId)
    }

    private func checkMicrophonePermission(seq: UInt64, localeId: String) {
        let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
        switch micStatus {
        case .authorized:
            checkSpeechPermission(seq: seq, localeId: localeId)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self, self.sessionSeq == seq else { return }
                    if granted {
                        self.checkSpeechPermission(seq: seq, localeId: localeId)
                    } else {
                        self.emitMicDenied()
                    }
                }
            }
        case .denied, .restricted:
            emitMicDenied()
        @unknown default:
            emitMicDenied()
        }
    }

    private func checkSpeechPermission(seq: UInt64, localeId: String) {
        let authStatus = SFSpeechRecognizer.authorizationStatus()
        switch authStatus {
        case .authorized:
            beginRecognitionSession(seq: seq, localeId: localeId)
        case .notDetermined:
            SFSpeechRecognizer.requestAuthorization { [weak self] status in
                DispatchQueue.main.async {
                    guard let self, self.sessionSeq == seq else { return }
                    if status == .authorized {
                        self.beginRecognitionSession(seq: seq, localeId: localeId)
                    } else {
                        self.emitSpeechDenied()
                    }
                }
            }
        case .denied, .restricted:
            emitSpeechDenied()
        @unknown default:
            emitSpeechDenied()
        }
    }

    private func beginRecognitionSession(seq: UInt64, localeId: String) {
        guard sessionSeq == seq else { return }

        let cleanedLocale = localeId.trimmingCharacters(in: .whitespacesAndNewlines)
        let preferredLocales = [
            cleanedLocale.isEmpty ? "zh-CN" : cleanedLocale,
            "zh-Hans-CN",
            "zh-CN",
            Locale.current.identifier,
        ]
        var recognizer: SFSpeechRecognizer?
        for id in preferredLocales {
            if let candidate = SFSpeechRecognizer(locale: Locale(identifier: id)) {
                recognizer = candidate
                break
            }
        }
        guard let recognizer else {
            emitError(
                code: "recognizer_unavailable",
                message: "系统语音识别器不可用，请检查 macOS 听写语言设置，或连按两下 Fn 使用系统听写。",
                settingsPath: "系统设置 → 键盘 → 听写",
                target: "speech",
                canOpenSettings: true
            )
            return
        }
        guard recognizer.isAvailable else {
            emitError(
                code: "recognizer_unavailable",
                message: "系统本地语音识别暂不可用，请稍后重试，或连按两下 Fn 使用系统听写。",
                settingsPath: "系统设置 → 键盘 → 听写",
                target: "speech",
                canOpenSettings: true
            )
            return
        }
        guard recognizer.supportsOnDeviceRecognition else {
            emitError(
                code: "on_device_unavailable",
                message: "当前系统尚未就绪中文离线语音模型（为保护隐私不上传录音），请在系统设置开启离线听写，或连按两下 Fn 使用系统听写。",
                settingsPath: "系统设置 → 键盘 → 听写",
                target: "speech",
                canOpenSettings: true
            )
            return
        }

        let inputNode = audioEngine.inputNode
        let inputFormat = inputNode.outputFormat(forBus: 0)
        guard inputFormat.sampleRate > 0 && inputFormat.channelCount > 0 else {
            emitError(
                code: "no_microphone",
                message: "未检测到可用麦克风输入设备，请检查系统声音输入设置。",
                settingsPath: "系统设置 → 声音 → 输入",
                target: "microphone",
                canOpenSettings: true
            )
            return
        }

        self.speechRecognizer = recognizer

        if tapInstalled {
            inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { [weak self] buffer, _ in
            guard let self else { return }
            self.appendAudioBuffer(buffer)
            let rms = SpeechBridgeManager.computeRms(buffer)
            let now = CFAbsoluteTimeGetCurrent()
            if now - self.lastLevelEmitTime >= 0.055 {
                self.lastLevelEmitTime = now
                let norm = min(1.0, max(0.0, (rms - 0.004) / 0.11))
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.sessionSeq == seq, self.isListening, !self.isStopping else { return }
                    self.emit([
                        "type": "level",
                        "rms": Double(norm),
                    ])
                }
            }
            if !self.keepAliveMode && rms >= self.rmsSpeechThreshold {
                if now - self.lastRmsResetTime >= 0.35 {
                    self.lastRmsResetTime = now
                    DispatchQueue.main.async { [weak self] in
                        guard let self, self.sessionSeq == seq, self.isListening, !self.isStopping else { return }
                        self.hasHeardSpeech = true
                        self.scheduleSilenceTimer(seq: seq, timeout: self.silenceTimeoutSec)
                    }
                }
            }
        }
        tapInstalled = true

        do {
            audioEngine.prepare()
            try audioEngine.start()
        } catch {
            if tapInstalled {
                inputNode.removeTap(onBus: 0)
                tapInstalled = false
            }
            setActiveRecognitionRequest(nil)
            emitError(
                code: "no_microphone",
                message: "无法启动麦克风录音（\(error.localizedDescription)），请检查麦克风设备或权限。",
                settingsPath: "系统设置 → 隐私与安全性 → 麦克风",
                target: "microphone",
                canOpenSettings: true
            )
            return
        }

        isListening = true
        emit([
            "type": "state",
            "state": "listening",
            "onDevice": true,
            "engine": "apple_speech",
            "locale": recognizer.locale.identifier,
            "keepAlive": keepAliveMode,
        ])
        if !keepAliveMode {
            scheduleSilenceTimer(seq: seq, timeout: initialSilenceTimeoutSec)
        }
        startRecognitionTask(seq: seq)
    }

    private func startRecognitionTask(seq: UInt64) {
        guard sessionSeq == seq, isListening, !isStopping, let recognizer = speechRecognizer else { return }

        rotateTimer?.invalidate()
        rotateTimer = nil
        recognitionTask?.cancel()
        recognitionTask = nil

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        if #available(macOS 13.0, *) {
            request.addsPunctuation = true
        }
        request.taskHint = .dictation
        setActiveRecognitionRequest(request)

        taskSeq &+= 1
        let curTaskSeq = taskSeq
        lastTranscript = ""

        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.sessionSeq == seq, self.taskSeq == curTaskSeq else { return }

                if let result {
                    let transcript = result.bestTranscription.formattedString
                    var emitPartialText: String? = nil
                    if !transcript.isEmpty {
                        self.consecutiveRotateErrors = 0
                        // Apple on-device dictation can reset formattedString after a pause inside the same task.
                        // Commit the previous segment before replacing so earlier spoken text is never lost.
                        let isReset = SpeechBridgeManager.isLikelySegmentReset(previous: self.lastTranscript, next: transcript)
                        if isReset && !self.lastTranscript.isEmpty {
                            let committed = self.lastTranscript
                            self.emit([
                                "type": "final",
                                "text": committed,
                                "reason": "segment_commit",
                                "keepAlive": true,
                            ])
                            self.lastTranscript = transcript
                            emitPartialText = transcript
                        } else {
                            let prevNorm = SpeechBridgeManager.stripEdgePunctuation(self.lastTranscript)
                            let curNorm = SpeechBridgeManager.stripEdgePunctuation(transcript)
                            // Monotonic non-regression: never let a shorter ASR fluctuation overwrite lastTranscript.
                            let isShrink = !prevNorm.isEmpty && (curNorm.count < prevNorm.count || (curNorm == prevNorm && transcript.count < self.lastTranscript.count))
                            if !isShrink {
                                self.lastTranscript = transcript
                                emitPartialText = transcript
                            }
                        }
                        self.hasHeardSpeech = true
                        if !self.isStopping && !self.keepAliveMode {
                            self.scheduleSilenceTimer(seq: seq, timeout: self.silenceTimeoutSec)
                        }
                    }

                    if result.isFinal {
                        let finalText = self.lastTranscript.isEmpty ? transcript : self.lastTranscript
                        if self.keepAliveMode && !self.isStopping {
                            if !finalText.isEmpty {
                                self.emit([
                                    "type": "final",
                                    "text": finalText,
                                    "reason": "segment_commit",
                                    "keepAlive": true,
                                ])
                            }
                            self.lastTranscript = ""
                            self.scheduleTaskRotation(seq: seq, delay: 0.12)
                            return
                        }
                        let reason = self.isStopping ? self.pendingStopReason : "recognizer_final"
                        self.finishWithFinal(text: finalText, reason: reason)
                        return
                    } else if !self.isStopping, let partialOut = emitPartialText, !partialOut.isEmpty {
                        self.emit([
                            "type": "partial",
                            "text": partialOut,
                        ])
                    }
                }

                if let error {
                    if self.isStopping {
                        self.finishWithFinal(text: self.lastTranscript, reason: self.pendingStopReason)
                        return
                    }
                    let nsErr = error as NSError
                    // Benign Apple Speech cancellation / silence / task-limit codes
                    // (1110 = no speech, 209/216/301 = canceled, 1101/1107 = local service reset)
                    let isBenignOrTimeout = (nsErr.code == 1110 || nsErr.code == 216 || nsErr.code == 209 || nsErr.code == 301 || nsErr.code == 1101 || nsErr.code == 1107)
                    if self.keepAliveMode {
                        if !self.lastTranscript.isEmpty {
                            self.emit([
                                "type": "final",
                                "text": self.lastTranscript,
                                "reason": "segment_commit",
                                "keepAlive": true,
                            ])
                            self.lastTranscript = ""
                        }
                        let now = CFAbsoluteTimeGetCurrent()
                        if !isBenignOrTimeout {
                            if now - self.lastRotateErrorTime < 5.0 {
                                self.consecutiveRotateErrors += 1
                            } else {
                                self.consecutiveRotateErrors = 1
                            }
                            self.lastRotateErrorTime = now
                        } else {
                            self.consecutiveRotateErrors = 0
                        }
                        if self.consecutiveRotateErrors < 5 {
                            self.scheduleTaskRotation(seq: seq, delay: isBenignOrTimeout ? 0.18 : 0.45)
                            return
                        }
                    } else if isBenignOrTimeout {
                        self.finishWithFinal(text: self.lastTranscript, reason: nsErr.code == 1110 ? "silence_timeout" : "user_stop")
                        return
                    }
                    let errMsg = error.localizedDescription
                    self.teardownOnMain(emitStopped: true)
                    self.emitError(
                        code: "recognition_failed",
                        message: "本地语音识别中断：\(errMsg)",
                        settingsPath: "",
                        target: "",
                        canOpenSettings: false
                    )
                }
            }
        }
    }

    private func rotateOnMain(clientSessionId: Int?) {
        guard isListening, !isStopping else { return }
        if let sid = clientSessionId {
            self.clientSessionId = sid
        }
        lastTranscript = ""
        rotateTimer?.invalidate()
        rotateTimer = nil
        endActiveRecognitionAudio()
        setActiveRecognitionRequest(nil)
        recognitionTask?.cancel()
        recognitionTask = nil
        startRecognitionTask(seq: sessionSeq)
    }

    private func scheduleTaskRotation(seq: UInt64, delay: TimeInterval) {
        rotateTimer?.invalidate()
        endActiveRecognitionAudio()
        setActiveRecognitionRequest(nil)
        recognitionTask?.cancel()
        recognitionTask = nil
        rotateTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            guard let self, self.sessionSeq == seq, self.isListening, !self.isStopping else { return }
            self.startRecognitionTask(seq: seq)
        }
    }

    private func stopOnMain(reason: String) {
        guard isListening else {
            emit(["type": "state", "state": "stopped"])
            return
        }
        if isStopping { return }
        isStopping = true
        pendingStopReason = reason
        silenceTimer?.invalidate()
        silenceTimer = nil
        rotateTimer?.invalidate()
        rotateTimer = nil

        if audioEngine.isRunning {
            audioEngine.stop()
        }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        endActiveRecognitionAudio()

        let seq = sessionSeq
        finalizeFallbackTimer?.invalidate()
        finalizeFallbackTimer = Timer.scheduledTimer(withTimeInterval: 0.45, repeats: false) { [weak self] _ in
            guard let self, self.sessionSeq == seq else { return }
            self.finishWithFinal(text: self.lastTranscript, reason: reason)
        }
    }

    private func finishWithFinal(text: String, reason: String) {
        if hasEmittedFinal { return }
        hasEmittedFinal = true
        let trimmed = text
        teardownOnMain(emitStopped: false)
        emit([
            "type": "final",
            "text": trimmed,
            "reason": reason,
        ])
        emit([
            "type": "state",
            "state": "stopped",
        ])
    }

    private func teardownOnMain(emitStopped: Bool) {
        silenceTimer?.invalidate()
        silenceTimer = nil
        finalizeFallbackTimer?.invalidate()
        finalizeFallbackTimer = nil
        rotateTimer?.invalidate()
        rotateTimer = nil

        if audioEngine.isRunning {
            audioEngine.stop()
        }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        audioEngine.reset()
        endActiveRecognitionAudio()
        setActiveRecognitionRequest(nil)
        recognitionTask?.cancel()
        recognitionTask = nil

        let wasListening = isListening
        isListening = false
        isStopping = false

        if emitStopped && wasListening {
            emit(["type": "state", "state": "stopped"])
        }
    }

    private func scheduleSilenceTimer(seq: UInt64, timeout: TimeInterval) {
        guard !keepAliveMode else { return }
        silenceTimer?.invalidate()
        silenceTimer = Timer.scheduledTimer(withTimeInterval: timeout, repeats: false) { [weak self] _ in
            guard let self, self.sessionSeq == seq, self.isListening, !self.isStopping else { return }
            self.stopOnMain(reason: "silence_timeout")
        }
    }

    private func emitMicDenied() {
        emitError(
            code: "mic_denied",
            message: "麦克风权限未开启。请前往「系统设置 → 隐私与安全性 → 麦克风」允许 ChouChouPaw 后重试。",
            settingsPath: "系统设置 → 隐私与安全性 → 麦克风",
            target: "microphone",
            canOpenSettings: true
        )
    }

    private func emitSpeechDenied() {
        emitError(
            code: "speech_denied",
            message: "语音识别权限未开启。请前往「系统设置 → 隐私与安全性 → 语音识别」允许 ChouChouPaw 后重试。",
            settingsPath: "系统设置 → 隐私与安全性 → 语音识别",
            target: "speech",
            canOpenSettings: true
        )
    }

    private func emitError(code: String, message: String, settingsPath: String, target: String, canOpenSettings: Bool) {
        emit([
            "type": "error",
            "code": code,
            "message": message,
            "settingsPath": settingsPath,
            "target": target,
            "canOpenSettings": canOpenSettings,
        ])
        emit(["type": "state", "state": "stopped"])
    }

    private func emit(_ payload: [String: Any]) {
        if let sid = clientSessionId, payload["sessionId"] == nil {
            var enriched = payload
            enriched["sessionId"] = sid
            emitHandler(enriched)
            return
        }
        emitHandler(payload)
    }

    private static func stripEdgePunctuation(_ str: String) -> String {
        let punct = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "，。！？、；：,.!?;:"))
        return str.trimmingCharacters(in: punct)
    }

    private static func longestCommonSubstringInfo(_ a: [Character], _ b: [Character]) -> (length: Int, startA: Int, startB: Int) {
        let m = a.count
        let n = b.count
        if m == 0 || n == 0 { return (0, 0, 0) }
        var prevRow = Array(repeating: 0, count: n + 1)
        var bestLen = 0
        var bestEndA = 0
        var bestEndB = 0
        for i in 1...m {
            var curRow = Array(repeating: 0, count: n + 1)
            for j in 1...n {
                if a[i - 1] == b[j - 1] {
                    let val = prevRow[j - 1] + 1
                    curRow[j] = val
                    if val > bestLen {
                        bestLen = val
                        bestEndA = i
                        bestEndB = j
                    }
                }
            }
            prevRow = curRow
        }
        return (bestLen, bestEndA - bestLen, bestEndB - bestLen)
    }

    private static func isLikelySegmentReset(previous: String, next: String) -> Bool {
        let prev = stripEdgePunctuation(previous)
        let cur = stripEdgePunctuation(next)
        guard !prev.isEmpty, !cur.isEmpty else { return false }
        if cur.hasPrefix(prev) || prev.hasPrefix(cur) { return false }
        if cur.contains(prev) || prev.contains(cur) { return false }
        let prevChars = Array(prev)
        let curChars = Array(cur)
        var commonPrefix = 0
        let limit = min(prevChars.count, curChars.count)
        while commonPrefix < limit && prevChars[commonPrefix] == curChars[commonPrefix] {
            commonPrefix += 1
        }
        let lcs = longestCommonSubstringInfo(prevChars, curChars)
        if prevChars.count < 4 {
            return lcs.length == 0
        }
        // If ASR revised the beginning of the same utterance (e.g. "为什么是" -> "这是为什么"),
        // most of the shorter string still matches near the start of `prev` -> NOT a segment reset.
        if lcs.length >= 2 && lcs.startA < 4 && Double(lcs.length) >= Double(limit) * 0.45 {
            return false
        }
        if Double(curChars.count) < Double(prevChars.count) * 0.55 {
            return true
        }
        if curChars.count >= 2 && commonPrefix < 2 {
            return true
        }
        return false
    }

    private static func computeRms(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let channelData = buffer.floatChannelData, buffer.frameLength > 0 else { return 0 }
        let samples = channelData[0]
        let count = Int(buffer.frameLength)
        var sumSq: Float = 0
        for i in 0..<count {
            let s = samples[i]
            sumSq += s * s
        }
        return sqrtf(sumSq / Float(count))
    }
}
