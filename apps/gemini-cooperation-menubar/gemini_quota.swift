import ApplicationServices
import Carbon
import Cocoa
import CryptoKit
import ServiceManagement
import UserNotifications
import WebKit
#if SPARKLE_ENABLED
import Sparkle
#endif

// Gemini official quota reading via settings window.
// Split from main.swift (pure move; private -> internal for cross-file access).

extension AppDelegate {

    /// Strictly detects Gemini.app main chat windows so quota sync NEVER targets or clicks inside a chat window
    /// (even if the user's conversation title contains "设置", "用量", "Settings", or "Usage").
    func isGeminiChatWindow(_ win: AXUIElement) -> Bool {
        let title = axStringAttr(win, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = title.lowercased()
        if lower == "gemini" || lower.hasPrefix("gemini - ") || lower.hasPrefix("gemini – ") || lower.hasPrefix("gemini — ") {
            return true
        }
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !stack.isEmpty && visited < 180 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let axId = axStringAttr(el, "AXIdentifier")
            if axId == "sidebar_header_search"
                || axId == "sidebar_toggle"
                || axId == "tab_stop_model_selector"
                || axId == "mic_button"
                || axId.hasPrefix("sidebar.conversation.") {
                return true
            }
            if axId == "settings_search_field" || axId == "smart_model_selection_toggle" {
                return false
            }
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == "AXMenuButton" {
                let desc = axStringAttr(el, kAXDescriptionAttribute as String).lowercased()
                if desc.contains("账号和设置") || desc.contains("account and settings") {
                    return true
                }
            }
            if depth < 8 {
                for k in axChildren(el).reversed() { stack.append((k, depth + 1)) }
            }
        }
        return false
    }

    func isGeminiSettingsWindow(_ win: AXUIElement) -> Bool {
        // Hard guard: NEVER mistake a chat window for Settings, regardless of conversation title!
        if isGeminiChatWindow(win) {
            return false
        }
        let title = axStringAttr(win, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = title.lowercased()
        let subrole = axStringAttr(win, kAXSubroleAttribute as String)
        let knownTitles: Set<String> = [
            "设置", "偏好设置", "用量限额", "用量", "常规", "外观", "快捷键",
            "个性化智能服务", "gemini 的声音", "speak to window", "任务", "浏览器",
            "扩展程序", "权限", "关于", "调试",
            "settings", "preferences", "usage limits", "usage", "general",
            "appearance", "shortcuts", "extensions", "permissions", "about", "debug",
        ]

        // Require positive structural proof of a real Settings/Usage window (never blind title substring matching)
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        var hasSettingsMarker = false
        while !stack.isEmpty && visited < 240 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let axId = axStringAttr(el, "AXIdentifier")
            if axId == "sidebar_header_search"
                || axId == "sidebar_toggle"
                || axId == "tab_stop_model_selector"
                || axId == "mic_button"
                || axId.hasPrefix("sidebar.conversation.") {
                return false
            }
            if axId == "settings_search_field" || axId == "smart_model_selection_toggle" {
                hasSettingsMarker = true
                break
            }
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXTextFieldRole as String) || role == (kAXStaticTextRole as String) || role == "AXHeading" {
                let txt = [
                    axStringAttr(el, kAXTitleAttribute as String),
                    axStringAttr(el, kAXDescriptionAttribute as String),
                    axStringAttr(el, kAXValueAttribute as String),
                ].joined(separator: " ")
                if txt.contains("搜索设置") || txt.contains("Search Settings")
                    || txt.contains("当前用量") || txt.contains("每周限额")
                    || txt.contains("Current usage") || txt.contains("Weekly limit")
                    || txt.contains("方案的用量限额") {
                    hasSettingsMarker = true
                    break
                }
            }
            if depth < 10 {
                let kids = axChildren(el)
                for k in kids.reversed() { stack.append((k, depth + 1)) }
            }
        }
        if hasSettingsMarker {
            return true
        }
        return (subrole == "AXDialog" || subrole == "AXStandardWindow") && knownTitles.contains(lower)
    }

    func findGeminiSettingsWindow(_ appEl: AXUIElement) -> AXUIElement? {
        let (focused, all) = getGeminiWindows(appEl, includeDialogs: true)
        // Prefer AXDialog windows first (Gemini.app Settings is an AXDialog, never an AXStandardWindow chat)
        for w in all {
            if axStringAttr(w, kAXSubroleAttribute as String) == "AXDialog" && isGeminiSettingsWindow(w) {
                return w
            }
        }
        if let f = focused, isGeminiSettingsWindow(f) { return f }
        for w in all {
            if isGeminiSettingsWindow(w) { return w }
        }
        return nil
    }

    @discardableResult
    func openGeminiSettingsViaMenuBar(_ appEl: AXUIElement) -> Bool {
        var mbRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appEl, kAXMenuBarAttribute as CFString, &mbRef) == .success,
              let mb = mbRef else {
            return false
        }
        let menuBar = mb as! AXUIElement
        let barItems = axChildren(menuBar)
        // Skip barItem[0] which is ALWAYS the macOS Apple () menu ("系统设置…")!
        // Only inspect the app's own menu (index 1, titled "Gemini").
        let appMenus = barItems.dropFirst().filter { item in
            let mt = axStringAttr(item, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return mt != "apple" && mt != ""
        }
        for item in appMenus.prefix(2) {
            for sub in axChildren(item) {
                for menuItem in axChildren(sub) {
                    let t = axStringAttr(menuItem, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                    let lower = t.lowercased()
                    if t.contains("系统") || lower.contains("system") { continue }
                    if t.hasPrefix("设置") || t.contains("偏好") || lower.hasPrefix("settings") || lower.hasPrefix("preferences") {
                        if AXUIElementPerformAction(menuItem, kAXPressAction as CFString) == .success {
                            return true
                        }
                    }
                }
            }
        }
        return false
    }

    func clickScreenPoint(_ point: CGPoint) {
        let src = CGEventSource(stateID: .hidSystemState)
        if let move = CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left),
           let down = CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
           let up = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) {
            move.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: 0.02)
            down.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: 0.03)
            up.post(tap: .cghidEventTap)
        }
    }

    @discardableResult
    func clickUsageTabInSettings(_ win: AXUIElement) -> Bool {
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        var matchedEl: AXUIElement? = nil
        while !stack.isEmpty && visited < 300 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let title = axStringAttr(el, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
            let desc = axStringAttr(el, kAXDescriptionAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
            let val = axStringAttr(el, kAXValueAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
            let labels = [title, desc, val].filter { !$0.isEmpty }
            let isUsage = labels.contains { s in
                let lower = s.lowercased()
                return s == "用量限额" || s == "用量" || lower == "usage limits" || lower == "usage"
            }
            if isUsage {
                matchedEl = el
                // Prefer selecting parent AXRow (SwiftUI Outline sidebar rows respond cleanly to AXSelected)
                var parentRef: CFTypeRef?
                var cur = el
                for _ in 0..<4 {
                    if AXUIElementCopyAttributeValue(cur, kAXParentAttribute as CFString, &parentRef) == .success,
                       let p = parentRef {
                        let parentEl = p as! AXUIElement
                        let pRole = axStringAttr(parentEl, kAXRoleAttribute as String)
                        if pRole == "AXRow" {
                            if AXUIElementSetAttributeValue(parentEl, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success {
                                return true
                            }
                        }
                        if AXUIElementPerformAction(parentEl, kAXPressAction as CFString) == .success {
                            return true
                        }
                        cur = parentEl
                    } else {
                        break
                    }
                }
                if AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
                    return true
                }
                break
            }
            if depth < 12 {
                let kids = axChildren(el)
                for k in kids.reversed() { stack.append((k, depth + 1)) }
            }
        }
        // Fallback: only physically click matched sidebar item when window is visible (NEVER click through a minimized window)
        let isMinimized = axBoolAttr(win, kAXMinimizedAttribute as String, defaultValue: false)
        if !isMinimized, let el = matchedEl, let f = axFrame(el), f.width > 4, f.height > 4 {
            clickScreenPoint(CGPoint(x: f.midX, y: f.midY))
            return true
        }
        return false
    }

    func collectSettingsUsageTokens(_ win: AXUIElement) -> [String] {
        var tokens: [String] = []
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !stack.isEmpty && visited < 480 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXStaticTextRole as String) || role == "AXHeading" || role == (kAXGroupRole as String) || role == (kAXButtonRole as String) || role == "AXLink" || role == "AXUnknown" {
                let candidates = [
                    axStringAttr(el, kAXValueAttribute as String),
                    axStringAttr(el, kAXTitleAttribute as String),
                    axStringAttr(el, kAXDescriptionAttribute as String),
                ]
                for raw in candidates {
                    let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !s.isEmpty && s.count <= 240 {
                        if tokens.last != s {
                            tokens.append(s)
                        }
                    }
                }
            }
            if depth < 16 {
                let kids = axChildren(el)
                for k in kids.reversed() { stack.append((k, depth + 1)) }
            }
        }
        return tokens
    }

    func extractFirstRegexGroup(_ text: String, pattern: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return nil }
        let ns = text as NSString
        guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)), m.numberOfRanges >= 2 else {
            return nil
        }
        let r = m.range(at: 1)
        if r.location == NSNotFound { return nil }
        return ns.substring(with: r).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func normalizeResetTimeString(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return "" }
        // Fix glued date+time like "12月 1618:58" -> "12月 16 18:58"
        if let re = try? NSRegularExpression(pattern: "(月\\s*\\d{1,2})(\\d{2}:\\d{2})") {
            let ns = s as NSString
            s = re.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: ns.length), withTemplate: "$1 $2")
        }
        return s
    }

    func parseUsageSection(_ sectionLines: [String]) -> (Double?, String) {
        let joined = sectionLines.joined(separator: "\n")
        var pct: Double? = nil
        if let m = extractFirstRegexGroup(joined, pattern: "(?:已使用|used)\\s*(\\d+(?:\\.\\d+)?)\\s*%") ??
                   extractFirstRegexGroup(joined, pattern: "(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:used|已使用)?") {
            if let v = Double(m), v >= 0 && v <= 100 {
                pct = v
            }
        }
        var resetStr = ""
        for (idx, line) in sectionLines.enumerated() {
            if let m = extractFirstRegexGroup(line, pattern: "重置时间[：:]\\s*(.+)$") ??
                       extractFirstRegexGroup(line, pattern: "Resets?(?:\\s+(?:at|on|in))?[：:]?\\s*(.+)$") {
                resetStr = m
                // If line had only date part and next line is HH:MM, append it
                if idx + 1 < sectionLines.count {
                    let next = sectionLines[idx + 1].trimmingCharacters(in: .whitespacesAndNewlines)
                    if next.range(of: "^\\d{1,2}:\\d{2}$", options: .regularExpression) != nil && !resetStr.contains(":") {
                        resetStr += " " + next
                    }
                }
                break
            } else if line == "重置时间：" || line == "重置时间:" || line == "重置时间" || line.lowercased() == "resets:" || line.lowercased() == "resets" {
                if idx + 1 < sectionLines.count {
                    resetStr = sectionLines[idx + 1]
                    if idx + 2 < sectionLines.count {
                        let next2 = sectionLines[idx + 2].trimmingCharacters(in: .whitespacesAndNewlines)
                        if next2.range(of: "^\\d{1,2}:\\d{2}$", options: .regularExpression) != nil && !resetStr.contains(":") {
                            resetStr += " " + next2
                        }
                    }
                    break
                }
            }
        }
        return (pct, normalizeResetTimeString(resetStr))
    }

    func parseGeminiUsageQuota(tokens: [String]) -> (Double?, String, Double?, String) {
        let curIdx = tokens.firstIndex { s in
            let l = s.lowercased()
            return s.contains("当前用量") || l.contains("current usage") || l.contains("session usage")
        }
        let wkIdx = tokens.firstIndex { s in
            let l = s.lowercased()
            return s.contains("每周限额") || s.contains("每周用量") || l.contains("weekly limit") || l.contains("weekly usage")
        }

        var curPct: Double? = nil
        var curReset = ""
        var wkPct: Double? = nil
        var wkReset = ""

        if let c = curIdx {
            let end = (wkIdx != nil && wkIdx! > c) ? wkIdx! : min(tokens.count, c + 12)
            let slice = Array(tokens[c..<end])
            (curPct, curReset) = parseUsageSection(slice)
        }
        if let w = wkIdx {
            let end = (curIdx != nil && curIdx! > w) ? curIdx! : min(tokens.count, w + 12)
            let slice = Array(tokens[w..<end])
            (wkPct, wkReset) = parseUsageSection(slice)
        }
        return (curPct, curReset, wkPct, wkReset)
    }

    func closeGeminiSettingsWindow(_ win: AXUIElement) {
        var closeBtnRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(win, kAXCloseButtonAttribute as CFString, &closeBtnRef) == .success,
           let closeBtn = closeBtnRef {
            if AXUIElementPerformAction(closeBtn as! AXUIElement, kAXPressAction as CFString) == .success {
                return
            }
        }
    }

    func parseGeminiUsageExtras(tokens: [String]) -> (Int?, String) {
        var credits: Int? = nil
        var updatedLabel = ""
        for s in tokens {
            if credits == nil {
                if let m = extractFirstRegexGroup(s, pattern: "剩余点数[：:]\\s*(\\d+)") ??
                           extractFirstRegexGroup(s, pattern: "(?:remaining\\s+credits|credits\\s+remaining)[：:]?\\s*(\\d+)") {
                    credits = Int(m)
                }
            }
            if updatedLabel.isEmpty {
                if s.hasPrefix("更新时间") || s.lowercased().hasPrefix("updated") {
                    updatedLabel = s
                }
            }
        }
        return (credits, updatedLabel)
    }

    func buildGeminiQuotaPayload(tokens: [String]) -> [String: Any]? {
        let (curPct, curReset, wkPct, wkReset) = parseGeminiUsageQuota(tokens: tokens)
        if curPct == nil && wkPct == nil { return nil }
        let (credits, updatedLabel) = parseGeminiUsageExtras(tokens: tokens)
        var payload: [String: Any] = [
            "ok": true,
            "current_reset": curReset,
            "weekly_reset": wkReset,
            "updated_label": updatedLabel,
        ]
        if let c = curPct { payload["current_used_pct"] = c }
        if let w = wkPct { payload["weekly_used_pct"] = w }
        if let cr = credits { payload["ai_credits_remaining"] = cr }
        return payload
    }

    /// Silently clicks the Refresh / 刷新 button inside Gemini.app's Settings -> Usage window via AXPress (zero focus steal).
    func clickRefreshButtonInSettings(_ win: AXUIElement) -> Bool {
        // Hard safety guard: NEVER click inside a chat window or non-Usage Settings pane!
        guard isGeminiSettingsWindow(win) else {
            return false
        }
        let winTitle = axStringAttr(win, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let isUsageWindowTitle = (winTitle == "用量限额" || winTitle == "用量" || winTitle == "usage limits" || winTitle == "usage")
        let hasUsageContent = buildGeminiQuotaPayload(tokens: collectSettingsUsageTokens(win)) != nil
        guard isUsageWindowTitle || hasUsageContent else {
            return false
        }

        func axFrame(_ el: AXUIElement) -> CGRect {
            var pRef: CFTypeRef?
            var sRef: CFTypeRef?
            var pt = CGPoint.zero
            var sz = CGSize.zero
            if AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &pRef) == .success,
               let pv = pRef, CFGetTypeID(pv) == AXValueGetTypeID() {
                AXValueGetValue(pv as! AXValue, .cgPoint, &pt)
            }
            if AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sRef) == .success,
               let sv = sRef, CFGetTypeID(sv) == AXValueGetTypeID() {
                AXValueGetValue(sv as! AXValue, .cgSize, &sz)
            }
            return CGRect(origin: pt, size: sz)
        }

        var stack: [(AXUIElement, Int, Bool)] = [(win, 0, false)]
        var visited = 0
        var toolbarFrame = CGRect.zero
        var rightmostToolbarBtn: (el: AXUIElement, maxX: CGFloat)? = nil

        while !stack.isEmpty && visited < 440 {
            let (el, depth, inToolbar) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == "AXOutline" {
                continue
            }
            var nowInToolbar = inToolbar
            if role == "AXToolbar" {
                nowInToolbar = true
                toolbarFrame = axFrame(el)
            }
            if role == (kAXButtonRole as String) {
                let subrole = axStringAttr(el, kAXSubroleAttribute as String)
                if subrole == "AXCloseButton" || subrole == "AXMinimizeButton" || subrole == "AXFullScreenButton" || subrole == "AXZoomButton" {
                    continue
                }
                let enabled = axBoolAttr(el, kAXEnabledAttribute as String, defaultValue: true)
                if enabled {
                    let labels = [
                        axStringAttr(el, kAXTitleAttribute as String),
                        axStringAttr(el, kAXDescriptionAttribute as String),
                        axStringAttr(el, kAXHelpAttribute as String),
                        axStringAttr(el, kAXIdentifierAttribute as String),
                    ]
                    let isRefresh = labels.contains { raw in
                        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                        if s.isEmpty || s.count > 32 { return false }
                        return s == "刷新" || s == "refresh" || s == "reload" || s == "重新加载"
                            || s.contains("刷新用量") || s.contains("refresh usage") || s.contains("reload")
                    }
                    if isRefresh {
                        if AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
                            return true
                        }
                    }
                    // Gemini.app's Settings -> Usage refresh button sits at the far right of AXToolbar
                    // as an unlabeled AXButton (empty title/description/help/id, unlike "隐藏边栏" or any menu button).
                    if nowInToolbar {
                        let nonEmptyLabels = labels.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty }
                        let isForbiddenButton = nonEmptyLabels.contains { s in
                            s.contains("边栏") || s.contains("sidebar") || s.contains("隐藏") || s.contains("hide")
                                || s.contains("关闭") || s.contains("close") || s.contains("缩放") || s.contains("zoom")
                                || s.contains("更多") || s.contains("more") || s.contains("菜单") || s.contains("menu")
                                || s.contains("删除") || s.contains("delete") || s.contains("共享") || s.contains("share")
                                || s.contains("搜索") || s.contains("search")
                        }
                        if !isForbiddenButton && nonEmptyLabels.isEmpty {
                            let f = axFrame(el)
                            let minRightX = toolbarFrame.width > 100 ? (toolbarFrame.minX + toolbarFrame.width * 0.65) : 0
                            if f.minX >= minRightX && f.width >= 20 && f.width <= 72 {
                                var actRef: CFArray?
                                if AXUIElementCopyActionNames(el, &actRef) == .success,
                                   let acts = actRef as? [String],
                                   acts.contains(kAXPressAction as String) {
                                    if rightmostToolbarBtn == nil || f.maxX > rightmostToolbarBtn!.maxX {
                                        rightmostToolbarBtn = (el, f.maxX)
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if depth < 16 {
                let kids = axChildren(el)
                for k in kids.reversed() { stack.append((k, depth + 1, nowInToolbar)) }
            }
        }
        if let toolbarBtn = rightmostToolbarBtn?.el {
            if AXUIElementPerformAction(toolbarBtn, kAXPressAction as CFString) == .success {
                return true
            }
        }
        return false
    }

    func isFreshUpdatedLabel(_ label: String) -> Bool {
        let l = label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return l.contains("刚刚") || l.contains("just now") || l.contains("seconds ago") || l.contains("秒前")
    }

    func settingsWindowHasProgressIndicator(_ win: AXUIElement) -> Bool {
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !stack.isEmpty && visited < 260 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXProgressIndicatorRole as String) || role == "AXBusyIndicator" {
                if isVisibleProgressIndicator(el) { return true }
            }
            if depth < 14 && role != (kAXStaticTextRole as String) && role != (kAXOutlineRole as String) {
                for k in axChildren(el).reversed() { stack.append((k, depth + 1)) }
            }
        }
        return false
    }

    /// Clicks Refresh inside Settings -> Usage via AXPress and polls until live data actually updates (up to maxWaitSeconds).
    func refreshAndReadSettingsUsage(_ sWin: AXUIElement, maxWaitSeconds: TimeInterval = 6.0) -> (payload: [String: Any]?, refreshed: Bool) {
        let beforeTokens = collectSettingsUsageTokens(sWin)
        let beforePayload = buildGeminiQuotaPayload(tokens: beforeTokens)
        let beforeCur = beforePayload?["current_used_pct"] as? Double
        let beforeWk = beforePayload?["weekly_used_pct"] as? Double
        let beforeLabel = beforePayload?["updated_label"] as? String ?? ""

        var pressed = clickRefreshButtonInSettings(sWin)
        if !pressed {
            Thread.sleep(forTimeInterval: 0.35)
            pressed = clickRefreshButtonInSettings(sWin)
        }
        if !pressed {
            return (beforePayload, false)
        }

        let startTs = CFAbsoluteTimeGetCurrent()
        var sawSpinner = false
        var retriedPress = false
        var latestPayload = beforePayload

        Thread.sleep(forTimeInterval: 0.40)
        while true {
            let elapsed = CFAbsoluteTimeGetCurrent() - startTs
            let hasSpinner = settingsWindowHasProgressIndicator(sWin)
            if hasSpinner {
                sawSpinner = true
            }
            let tokens = collectSettingsUsageTokens(sWin)
            if let p = buildGeminiQuotaPayload(tokens: tokens) {
                latestPayload = p
                let cur = p["current_used_pct"] as? Double
                let wk = p["weekly_used_pct"] as? Double
                let lbl = p["updated_label"] as? String ?? ""
                let numbersChanged = (cur != beforeCur) || (wk != beforeWk)
                let labelBecameFresh = isFreshUpdatedLabel(lbl) && !isFreshUpdatedLabel(beforeLabel)
                if !hasSpinner && (numbersChanged || labelBecameFresh || (sawSpinner && elapsed >= 0.8)) {
                    return (p, true)
                }
                if !hasSpinner && isFreshUpdatedLabel(lbl) && elapsed >= 1.5 {
                    return (p, true)
                }
                // If SwiftUI toolbar wasn't ready on 1st press and label is still stale after 1.8s, retry press once
                if !retriedPress && !hasSpinner && !sawSpinner && !isFreshUpdatedLabel(lbl) && elapsed >= 1.8 {
                    retriedPress = true
                    _ = clickRefreshButtonInSettings(sWin)
                }
            }
            if elapsed >= maxWaitSeconds {
                return (latestPayload, true)
            }
            Thread.sleep(forTimeInterval: 0.20)
        }
    }

    func postPassiveQuotaDirectlyToServer(_ payload: [String: Any]) {
        guard !cooperationToken.isEmpty else { return }
        guard let url = URL(string: "http://127.0.0.1:3848/api/cooperation/quota/gemini-app") else { return }
        var body: [String: Any] = [
            "current_reset": payload["current_reset"] ?? "",
            "weekly_reset": payload["weekly_reset"] ?? "",
            "updated_label": payload["updated_label"] ?? "",
            "source": "gemini_app_passive_ax",
        ]
        if let c = payload["current_used_pct"] { body["current_used_pct"] = c }
        if let w = payload["weekly_used_pct"] { body["weekly_used_pct"] = w }
        if let cr = payload["ai_credits_remaining"] { body["ai_credits_remaining"] = cr }
        guard let jsonData = try? JSONSerialization.data(withJSONObject: body) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(cooperationToken, forHTTPHeaderField: "X-Cooperation-Token")
        req.httpBody = jsonData
        req.timeoutInterval = 4.0
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    func minimizeOrCloseGeminiSettingsWindow(_ win: AXUIElement) {
        // Minimize so Channel B stays alive 100% silently in background (zero popups forever!).
        // Fall back to close only if macOS refuses to minimize the Settings window.
        if AXUIElementSetAttributeValue(win, kAXMinimizedAttribute as CFString, kCFBooleanTrue) == .success {
            return
        }
        var minBtnRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(win, kAXMinimizeButtonAttribute as CFString, &minBtnRef) == .success,
           let minBtn = minBtnRef,
           AXUIElementPerformAction(minBtn as! AXUIElement, kAXPressAction as CFString) == .success {
            return
        }
        closeGeminiSettingsWindow(win)
    }

    /// Silently opens Gemini.app Settings via menu bar AXPress WITHOUT activating Gemini.app (zero focus steal!),
    /// switches it to the Usage pane, and minimizes it into the Dock so Channel B runs 100% invisibly 24/7.
    func bootstrapBackgroundSettingsUsageWindow(_ appEl: AXUIElement) -> AXUIElement? {
        guard openGeminiSettingsViaMenuBar(appEl) else { return nil }
        var sWin: AXUIElement? = nil
        for _ in 0..<14 {
            Thread.sleep(forTimeInterval: 0.06)
            if let w = findGeminiSettingsWindow(appEl) {
                sWin = w
                break
            }
        }
        guard let win = sWin else { return nil }
        minimizeOrCloseGeminiSettingsWindow(win)
        if buildGeminiQuotaPayload(tokens: collectSettingsUsageTokens(win)) == nil {
            _ = clickUsageTabInSettings(win)
            Thread.sleep(forTimeInterval: 0.35)
        }
        minimizeOrCloseGeminiSettingsWindow(win)
        logPaste("bootstrapped background minimized Usage window silently")
        return win
    }

    /// Passive zero-flash background read (every 5s): if Gemini.app already has its Usage window open (or minimized),
    /// or silently bootstraps & minimizes it once in background without stealing focus, then refreshes every 15s!
    func maybePassiveReadGeminiQuota() {
        let now = Date().timeIntervalSince1970
        if now - lastPassiveQuotaCheckTime < 25.0 { return }
        lastPassiveQuotaCheckTime = now
        sidebarCacheLock.lock()
        let userBusy = activeUserActionCount > 0
        sidebarCacheLock.unlock()
        if userBusy { return }
        guard AXIsProcessTrusted(),
              let geminiApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first else {
            return
        }
        let appEl = AXUIElementCreateApplication(geminiApp.processIdentifier)
        var foundWin = findGeminiSettingsWindow(appEl)
        if foundWin == nil && (now - lastSilentSettingsBootstrapTime >= 300.0) {
            lastSilentSettingsBootstrapTime = now
            foundWin = bootstrapBackgroundSettingsUsageWindow(appEl)
        }
        guard let sWin = foundWin else { return }

        // If minimized Settings window is on another tab (e.g. "常规"), silently switch it back to "用量限额"
        if axBoolAttr(sWin, kAXMinimizedAttribute as String, defaultValue: false),
           buildGeminiQuotaPayload(tokens: collectSettingsUsageTokens(sWin)) == nil {
            _ = clickUsageTabInSettings(sWin)
            Thread.sleep(forTimeInterval: 0.35)
        }

        var payload: [String: Any]? = nil
        let shouldAutoRefresh = pendingQuotaRefreshAfterReply || (now - lastPassiveQuotaRefreshClickTime >= 120.0)
        if shouldAutoRefresh {
            lastPassiveQuotaRefreshClickTime = now
            pendingQuotaRefreshAfterReply = false
            let res = refreshAndReadSettingsUsage(sWin, maxWaitSeconds: 4.5)
            payload = res.payload
            if res.refreshed {
                self.logPaste("passiveQuotaAutoRefresh ok cur=\(payload?["current_used_pct"] ?? "nil") wk=\(payload?["weekly_used_pct"] ?? "nil") label=\(payload?["updated_label"] ?? "")")
            }
        } else {
            let tokens = collectSettingsUsageTokens(sWin)
            payload = buildGeminiQuotaPayload(tokens: tokens)
        }

        guard let finalPayload = payload else { return }
        // Push directly over loopback HTTP so Channel B updates 24/7 even when the menubar popover is closed!
        postPassiveQuotaDirectlyToServer(finalPayload)
        if let data = try? JSONSerialization.data(withJSONObject: finalPayload),
           let jsonStr = String(data: data, encoding: .utf8) {
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__onPassiveGeminiQuotaUpdate && window.__onPassiveGeminiQuotaUpdate(\(jsonStr));", completionHandler: nil)
            }
        }
        maybePassiveReadMuseQuota()
    }

    func syncGeminiAppOfficialQuota(silentOnly: Bool = true, completion: @escaping ([String: Any]) -> Void) {
        guard AXIsProcessTrusted() else {
            completion(["ok": false, "hint": "需要辅助功能权限才能自动读取 Gemini.app 的用量面板"])
            return
        }
        guard let geminiApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first else {
            completion(["ok": false, "hint": "Gemini.app 未运行，请先打开 Gemini.app"])
            return
        }

        // Zero-flash silent path: use existing Settings window OR silently bootstrap & minimize via menu bar AXPress (zero focus steal!)
        let preAppEl = AXUIElementCreateApplication(geminiApp.processIdentifier)
        if let existingSettingsWin = findGeminiSettingsWindow(preAppEl) {
            DispatchQueue.global(qos: .userInteractive).async { [weak self] in
                guard let self else { return }
                if self.buildGeminiQuotaPayload(tokens: self.collectSettingsUsageTokens(existingSettingsWin)) == nil {
                    _ = self.clickUsageTabInSettings(existingSettingsWin)
                    Thread.sleep(forTimeInterval: 0.40)
                }
                self.lastPassiveQuotaRefreshClickTime = Date().timeIntervalSince1970
                let res = self.refreshAndReadSettingsUsage(existingSettingsWin, maxWaitSeconds: 5.0)
                if let directPayload = res.payload {
                    self.logPaste("syncGeminiQuota fastPassiveHit refreshed=\(res.refreshed) cur=\(directPayload["current_used_pct"] ?? "nil") wk=\(directPayload["weekly_used_pct"] ?? "nil") label=\(directPayload["updated_label"] ?? "")")
                    self.postPassiveQuotaDirectlyToServer(directPayload)
                    completion(directPayload)
                    return
                }
                completion(["ok": false, "hint": "未能从已打开的 Gemini 设置窗口读取用量"])
            }
            return
        }

        // Try zero-focus-steal background menu-bar bootstrap before ever activating Gemini.app!
        DispatchQueue.global(qos: .userInteractive).async { [weak self] in
            guard let self else { return }
            self.lastSilentSettingsBootstrapTime = Date().timeIntervalSince1970
            if let bgWin = self.bootstrapBackgroundSettingsUsageWindow(preAppEl) {
                Thread.sleep(forTimeInterval: 0.25)
                self.lastPassiveQuotaRefreshClickTime = Date().timeIntervalSince1970
                let res = self.refreshAndReadSettingsUsage(bgWin, maxWaitSeconds: 5.5)
                if let directPayload = res.payload {
                    self.logPaste("syncGeminiQuota silentBootstrapHit refreshed=\(res.refreshed) cur=\(directPayload["current_used_pct"] ?? "nil") wk=\(directPayload["weekly_used_pct"] ?? "nil")")
                    self.postPassiveQuotaDirectlyToServer(directPayload)
                    completion(directPayload)
                    return
                }
            }
            if silentOnly {
                completion([
                    "ok": false,
                    "silent_skip": true,
                    "hint": "已跳过弹窗：请确认 Gemini.app 已登录，或安装 Chrome 扩展 extensions/gemini-web-bridge 无感刷新",
                ])
                return
            }
            self.fallbackForegroundSyncGeminiQuota(geminiApp: geminiApp, completion: completion)
        }
    }

    func fallbackForegroundSyncGeminiQuota(geminiApp: NSRunningApplication, completion: @escaping ([String: Any]) -> Void) {

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let restoreCooperationFocus = self.panel?.isVisible ?? false
            let prevFrontApp = NSWorkspace.shared.frontmostApplication
            let finishAndRestore: ([String: Any]) -> Void = { payload in
                DispatchQueue.main.async { [weak self] in
                    if restoreCooperationFocus {
                        self?.showPanel()
                    } else if let prev = prevFrontApp,
                              prev.bundleIdentifier != "com.google.GeminiMacOS",
                              prev.bundleIdentifier != Bundle.main.bundleIdentifier {
                        prev.activate(options: [])
                    }
                }
                completion(payload)
            }

            self.activateGeminiApp()
            self.waitForFrontmost(bundleId: "com.google.GeminiMacOS", attemptsLeft: 25) { becameFront in
                if !becameFront {
                    finishAndRestore(["ok": false, "hint": "未能唤醒 Gemini.app"])
                    return
                }

                DispatchQueue.global(qos: .userInteractive).async {
                    let appEl = AXUIElementCreateApplication(geminiApp.processIdentifier)
                    var settingsWin = self.findGeminiSettingsWindow(appEl)
                    var openedSettings = false

                    if settingsWin == nil {
                        openedSettings = true
                        let openedByMenu = self.openGeminiSettingsViaMenuBar(appEl)
                        if !openedByMenu {
                            self.postKeyPress(keyCode: CGKeyCode(kVK_ANSI_Comma), flags: .maskCommand)
                        }
                        for _ in 0..<20 {
                            Thread.sleep(forTimeInterval: 0.08)
                            if let w = self.findGeminiSettingsWindow(appEl) {
                                settingsWin = w
                                break
                            }
                        }
                    }

                    guard let sWin = settingsWin else {
                        let (_, allWins) = self.getGeminiWindows(appEl, includeDialogs: true)
                        let titles = allWins.map { self.axStringAttr($0, kAXTitleAttribute as String) }.joined(separator: ", ")
                        self.logPaste("syncGeminiQuota settingsWindowNotFound wins=[\(titles)]")
                        finishAndRestore(["ok": false, "hint": "未找到 Gemini.app 设置窗口，请确认 Gemini.app 已登录"])
                        return
                    }

                    // Check if already showing Usage content; if not, click "用量限额 / Usage limits" tab
                    var tokens = self.collectSettingsUsageTokens(sWin)
                    var payload = self.buildGeminiQuotaPayload(tokens: tokens)
                    if payload == nil {
                        _ = self.clickUsageTabInSettings(sWin)
                    }

                    // Poll up to ~2.4s for usage pane to mount, then trigger live Refresh so 1st click always gets fresh data!
                    for attempt in 0..<20 {
                        if let p = payload, p["current_used_pct"] != nil && p["weekly_used_pct"] != nil { break }
                        if payload != nil && attempt >= 4 { break }
                        if attempt == 6 && payload == nil {
                            _ = self.clickUsageTabInSettings(sWin)
                        }
                        Thread.sleep(forTimeInterval: 0.12)
                        tokens = self.collectSettingsUsageTokens(sWin)
                        payload = self.buildGeminiQuotaPayload(tokens: tokens)
                    }

                    if payload != nil {
                        self.lastPassiveQuotaRefreshClickTime = Date().timeIntervalSince1970
                        // Wait briefly so SwiftUI AXToolbar finishes mounting the Refresh button after tab switch
                        Thread.sleep(forTimeInterval: 0.30)
                        let freshRes = self.refreshAndReadSettingsUsage(sWin, maxWaitSeconds: 6.0)
                        if let fp = freshRes.payload {
                            payload = fp
                        }
                    }

                    if openedSettings {
                        self.minimizeOrCloseGeminiSettingsWindow(sWin)
                        Thread.sleep(forTimeInterval: 0.05)
                    }

                    if let finalPayload = payload {
                        self.logPaste("syncGeminiQuota ok cur=\(finalPayload["current_used_pct"] ?? "nil") curReset=\(finalPayload["current_reset"] ?? "") wk=\(finalPayload["weekly_used_pct"] ?? "nil") wkReset=\(finalPayload["weekly_reset"] ?? "") credits=\(finalPayload["ai_credits_remaining"] ?? "nil") label=\(finalPayload["updated_label"] ?? "")")
                        finishAndRestore(finalPayload)
                        return
                    }

                    let sample = tokens.prefix(20).joined(separator: " | ")
                    self.logPaste("syncGeminiQuota parseMiss sample=\(sample)")
                    finishAndRestore([
                        "ok": false,
                        "hint": "已打开 Gemini 设置但未读取到「当前用量 / 每周限额」，请手动切到「设置 → 用量限额」后再试一次",
                    ])
                }
            }
        }
    }

    // MARK: - Open Gemini.app Official Account Switcher UI (No credential tampering)
    func findGeminiProfileButton(_ win: AXUIElement) -> AXUIElement? {
        guard let winFrame = axFrame(win) else { return nil }
        let bottomThreshold = winFrame.maxY - 120
        let leftThreshold = winFrame.minX + 300
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        var fallbackBottomLeftBtn: AXUIElement? = nil

        while !stack.isEmpty && visited < 260 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXButtonRole as String) || role == "AXPopUpButton" || role == "AXMenuButton" {
                let axId = axStringAttr(el, "AXIdentifier").lowercased()
                if axId.hasPrefix("sidebar.conversation.") { continue }
                let title = axStringAttr(el, kAXTitleAttribute as String)
                let desc = axStringAttr(el, kAXDescriptionAttribute as String)
                let combined = "\(axId) \(title) \(desc)".lowercased()
                let isAccountKeyword =
                    combined.contains("account") ||
                    combined.contains("profile") ||
                    combined.contains("avatar") ||
                    combined.contains("账号") ||
                    combined.contains("账户") ||
                    combined.contains("个人资料") ||
                    combined.contains("@")
                if isAccountKeyword {
                    return el
                }
                if let f = axFrame(el),
                   f.minX < leftThreshold,
                   f.maxY >= bottomThreshold,
                   f.width >= 24, f.width <= 260,
                   f.height >= 24, f.height <= 80 {
                    if combined.contains("pro") || combined.contains("ultra") || combined.contains("设置") || combined.contains("setting") {
                        fallbackBottomLeftBtn = el
                    } else if fallbackBottomLeftBtn == nil {
                        fallbackBottomLeftBtn = el
                    }
                }
            }
            if depth < 12 {
                let kids = axChildren(el)
                for k in kids.reversed() { stack.append((k, depth + 1)) }
            }
        }
        return fallbackBottomLeftBtn
    }

    func openGeminiOfficialAccountSwitcher(completion: @escaping ([String: Any]) -> Void) {
        guard let geminiApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first else {
            completion(["ok": false, "hint": "Gemini.app 未运行，请先打开 Gemini.app"])
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.activateGeminiApp()
            self.waitForFrontmost(bundleId: "com.google.GeminiMacOS", attemptsLeft: 25) { becameFront in
                if !becameFront {
                    completion(["ok": false, "hint": "未能唤醒 Gemini.app"])
                    return
                }
                guard AXIsProcessTrusted() else {
                    completion([
                        "ok": true,
                        "method": "activated_only",
                        "hint": "已切到 Gemini.app，请点击左下角头像切换账号，切完后回协作点「刷新 / 同步官方用量」",
                    ])
                    return
                }
                DispatchQueue.global(qos: .userInteractive).async {
                    let appEl = AXUIElementCreateApplication(geminiApp.processIdentifier)
                    let (focused, all) = self.getGeminiWindows(appEl)
                    if let mainWin = focused ?? all.first,
                       let profileBtn = self.findGeminiProfileButton(mainWin),
                       AXUIElementPerformAction(profileBtn, kAXPressAction as CFString) == .success {
                        self.logPaste("openGeminiAccountSwitcher clicked profile button")
                        completion([
                            "ok": true,
                            "method": "profile_button",
                            "hint": "已呼出 Gemini.app 账号菜单，切换完成后回协作点「同步官方用量」即可更新",
                        ])
                        return
                    }
                    // Fallback: open Gemini.app Settings (⌘,) so user can switch/sign-in cleanly
                    self.postKeyPress(keyCode: CGKeyCode(kVK_ANSI_Comma), flags: .maskCommand)
                    self.logPaste("openGeminiAccountSwitcher fallback settings")
                    completion([
                        "ok": true,
                        "method": "settings",
                        "hint": "已打开 Gemini.app 设置窗口，切换账号后回协作点「同步官方用量」即可更新",
                    ])
                }
            }
        }
    }

    // MARK: - Muse.app (com.meta.endo) Settings -> Usage AX Sync (Zero Focus Steal)

    func readMuseUsageSnapshotFromWindow(_ win: AXUIElement) -> [String: Any]? {
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        var seenUsageHeading = false
        var usedPct: Double? = nil
        var planLabel = ""
        var resetLabel = ""

        while !stack.isEmpty && visited < 2200 {
            let (el, depth) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            let title = axStringAttr(el, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
            let desc = axStringAttr(el, kAXDescriptionAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
            let valStr = axStringAttr(el, kAXValueAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
            let combined = [title, desc, valStr].filter { !$0.isEmpty }.joined(separator: " ")

            if role == "AXHeading" || (role == (kAXStaticTextRole as String) && (combined == "使用情况" || combined.lowercased() == "usage")) {
                let lower = combined.lowercased()
                if combined.contains("使用情况") || lower.contains("usage") {
                    seenUsageHeading = true
                } else if seenUsageHeading && role == "AXHeading" {
                    // Reached the next Settings section (e.g. 外观 / Appearance) -> done!
                    break
                }
            }

            if seenUsageHeading {
                if role == "AXProgressIndicator" || role == "AXValueIndicator" {
                    var vRef: CFTypeRef?
                    var minRef: CFTypeRef?
                    var maxRef: CFTypeRef?
                    let hasVal = AXUIElementCopyAttributeValue(el, kAXValueAttribute as CFString, &vRef) == .success
                    _ = AXUIElementCopyAttributeValue(el, kAXMinValueAttribute as CFString, &minRef)
                    _ = AXUIElementCopyAttributeValue(el, kAXMaxValueAttribute as CFString, &maxRef)
                    let minVal = (minRef as? NSNumber)?.doubleValue ?? 0.0
                    let maxVal = (maxRef as? NSNumber)?.doubleValue ?? 100.0
                    if hasVal {
                        var rawVal: Double? = nil
                        if let n = vRef as? NSNumber {
                            rawVal = n.doubleValue
                        } else if let s = vRef as? String, let d = Double(s.trimmingCharacters(in: .whitespacesAndNewlines)) {
                            rawVal = d
                        }
                        if let d = rawVal {
                            if maxVal > minVal && maxVal <= 1.05 && d >= minVal && d <= maxVal {
                                usedPct = max(0, min(100, ((d - minVal) / (maxVal - minVal)) * 100.0))
                            } else if maxVal > minVal && maxVal != 100.0 && d >= minVal && d <= maxVal {
                                usedPct = max(0, min(100, ((d - minVal) / (maxVal - minVal)) * 100.0))
                            } else if d >= 0 && d <= 100 {
                                usedPct = d
                            }
                        }
                    }
                    if planLabel.isEmpty {
                        let cand = !title.isEmpty ? title : desc
                        if !cand.isEmpty && !cand.contains("使用情况") { planLabel = cand }
                    }
                } else if role == (kAXStaticTextRole as String) {
                    let txt = !valStr.isEmpty ? valStr : (!title.isEmpty ? title : desc)
                    if txt.isEmpty || txt == "使用情况" || txt.lowercased() == "usage" {
                        // skip heading mirror
                    } else if txt.contains("重置") || txt.lowercased().contains("reset") {
                        resetLabel = txt
                    } else if let pctMatch = txt.range(of: #"\d+(?:\.\d+)?\s*%"#, options: .regularExpression) {
                        let numStr = String(txt[pctMatch]).replacingOccurrences(of: "%", with: "").trimmingCharacters(in: .whitespaces)
                        if usedPct == nil, let d = Double(numStr), d >= 0 && d <= 100 {
                            usedPct = d
                        }
                    } else if planLabel.isEmpty && txt.count <= 24 {
                        planLabel = txt
                    }
                }
            }

            if depth < 16 {
                let kids = axChildren(el)
                for k in kids.reversed() { stack.append((k, depth + 1)) }
            }
        }

        guard let pct = usedPct else { return nil }
        return [
            "ok": true,
            "used_pct": pct,
            "plan": planLabel,
            "reset_label": resetLabel,
            "source": "muse_app_ax",
        ]
    }

    @discardableResult
    func openMuseSettingsViaMenuBar(_ appEl: AXUIElement) -> Bool {
        var mbRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appEl, kAXMenuBarAttribute as CFString, &mbRef) == .success,
              let mb = mbRef else {
            return false
        }
        let barItems = axChildren(mb as! AXUIElement)
        for item in barItems.dropFirst().prefix(2) {
            let mt = axStringAttr(item, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if mt == "apple" || mt == "" { continue }
            for sub in axChildren(item) {
                for mi in axChildren(sub) {
                    let t = axStringAttr(mi, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                    let low = t.lowercased()
                    if t.contains("系统") || low.contains("system") { continue }
                    if t == "设置" || t.hasPrefix("设置") || t.contains("偏好") || low.hasPrefix("settings") || low.hasPrefix("preferences") {
                        AXUIElementSetMessagingTimeout(mi, 0.45)
                        if AXUIElementPerformAction(mi, kAXPressAction as CFString) == .success {
                            return true
                        }
                    }
                }
            }
        }
        return false
    }

    func closeMuseSettingsOverlay(_ win: AXUIElement) {
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !stack.isEmpty && visited < 800 {
            let (el, d) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXButtonRole as String) {
                let title = axStringAttr(el, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                let desc = axStringAttr(el, kAXDescriptionAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                if title == "关闭" || desc == "关闭" || title.lowercased() == "close" || desc.lowercased() == "close" {
                    AXUIElementSetMessagingTimeout(el, 0.45)
                    _ = AXUIElementPerformAction(el, kAXPressAction as CFString)
                    return
                }
            }
            if d < 12 {
                for k in axChildren(el).reversed() { stack.append((k, d + 1)) }
            }
        }
    }

    func postMuseQuotaToServer(_ payload: [String: Any], accountId: String = "") {
        guard !cooperationToken.isEmpty else { return }
        guard let url = URL(string: "http://127.0.0.1:3848/api/cooperation/providers/muse-sync") else { return }
        var body: [String: Any] = [
            "usedPercent": payload["used_pct"] ?? 0,
            "plan": payload["plan"] ?? "",
            "resetLabel": payload["reset_label"] ?? "",
            "source": "muse_app_ax",
        ]
        if !accountId.isEmpty { body["accountId"] = accountId }
        guard let jsonData = try? JSONSerialization.data(withJSONObject: body) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(cooperationToken, forHTTPHeaderField: "X-Cooperation-Token")
        req.httpBody = jsonData
        req.timeoutInterval = 4.0
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    func syncMuseAppQuota(silentOnly: Bool = true, onlyIfRunning: Bool = false, accountId: String = "", completion: @escaping ([String: Any]) -> Void) {
        guard AXIsProcessTrusted() else {
            completion(["ok": false, "reason": "ax_denied", "hint": "没拿到辅助功能权限，请在系统设置 → 隐私与安全性 → 辅助功能允许 Gemini Cooperation"])
            return
        }
        var museApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.meta.endo").first
        if museApp == nil {
            if silentOnly || onlyIfRunning {
                completion(["ok": false, "silent_skip": true, "reason": "app_not_running", "hint": "Muse.app 没打开（后台不自动拉起）"])
                return
            }
            // Explicit user click: launch Muse.app so we can read Settings -> Usage
            if let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.meta.endo")
                ?? (FileManager.default.fileExists(atPath: "/Applications/Muse.app") ? URL(fileURLWithPath: "/Applications/Muse.app") : nil) {
                let cfg = NSWorkspace.OpenConfiguration()
                cfg.activates = false
                let sem = DispatchSemaphore(value: 0)
                NSWorkspace.shared.openApplication(at: appURL, configuration: cfg) { _, _ in sem.signal() }
                _ = sem.wait(timeout: .now() + 4.0)
                for _ in 0..<25 {
                    if let running = NSRunningApplication.runningApplications(withBundleIdentifier: "com.meta.endo").first {
                        museApp = running
                        break
                    }
                    Thread.sleep(forTimeInterval: 0.15)
                }
            }
        }
        guard let museApp else {
            completion(["ok": false, "reason": "app_not_running", "hint": "Muse.app 没打开，也未找到已安装的 Muse.app"])
            return
        }
        let appEl = AXUIElementCreateApplication(museApp.processIdentifier)
        var wins: [AXUIElement] = []
        for _ in 0..<(silentOnly ? 1 : 20) {
            var winsRef: CFTypeRef?
            AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winsRef)
            wins = (winsRef as? [AXUIElement]) ?? []
            if !wins.isEmpty { break }
            Thread.sleep(forTimeInterval: 0.15)
        }
        guard let primaryWin = wins.first else {
            completion(["ok": false, "reason": "no_window", "hint": "Muse.app 没有可见窗口，请先打开 Muse.app 主窗口"])
            return
        }

        // Fast zero-UI path: if Settings -> Usage is ALREADY open in any window, read silently!
        for w in wins {
            if let direct = readMuseUsageSnapshotFromWindow(w) {
                postMuseQuotaToServer(direct, accountId: accountId)
                logPaste("syncMuseAppQuota directHit used=\(direct["used_pct"] ?? "?") plan=\(direct["plan"] ?? "")")
                completion(direct)
                return
            }
        }

        // During background auto-refresh (silentOnly), NEVER click menus or pop open windows — zero interruption!
        if silentOnly {
            completion(["ok": false, "silent_skip": true, "hint": "后台自动刷新仅在 Muse 已打开用量页时静默读取，不自动弹窗打断"])
            return
        }
        let prevFrontApp = NSWorkspace.shared.frontmostApplication

        // Record current window/focus state, read fast via AX, close overlay, and restore immediately
        let wasMuseHidden = museApp.isHidden
        let wasMuseMinimized = axBoolAttr(primaryWin, kAXMinimizedAttribute as String, defaultValue: false)
        var wasCoopVisible = false
        DispatchQueue.main.sync { [weak self] in
            wasCoopVisible = self?.panel?.isVisible ?? false
        }

        guard openMuseSettingsViaMenuBar(appEl) else {
            completion(["ok": false, "reason": "settings_open_failed", "hint": "未能通过菜单栏打开 Muse.app 设置，请手动打开 Muse 设置页后重试"])
            return
        }
        var found: [String: Any]? = nil
        var firstFoundAt: CFAbsoluteTime = 0
        var initialPct: Double? = nil
        for _ in 0..<36 {
            Thread.sleep(forTimeInterval: 0.05)
            var curWinsRef: CFTypeRef?
            AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &curWinsRef)
            let curWins = (curWinsRef as? [AXUIElement]) ?? wins
            var latestSnap: [String: Any]? = nil
            for w in curWins {
                if let snap = readMuseUsageSnapshotFromWindow(w) {
                    latestSnap = snap
                    break
                }
            }
            if let snap = latestSnap {
                found = snap
                let curPct = snap["used_pct"] as? Double ?? 0
                let hasReset = !((snap["reset_label"] as? String ?? "").isEmpty)
                let now = CFAbsoluteTimeGetCurrent()
                if firstFoundAt == 0 {
                    firstFoundAt = now
                    initialPct = curPct
                }
                // Wait briefly (~350ms) after sheet mounts so Muse finishes its fresh network usage fetch
                // instead of grabbing a stale pre-fetch / 0% placeholder value.
                let elapsed = now - firstFoundAt
                let valueUpdated = initialPct != nil && abs(curPct - (initialPct ?? curPct)) >= 0.05
                if (valueUpdated && hasReset) || (elapsed >= 0.40 && hasReset && curPct > 0) || elapsed >= 0.85 {
                    break
                }
            }
        }
        closeMuseSettingsOverlay(primaryWin)

        // Restore Muse hidden/minimized state and previous foreground app focus immediately
        if wasMuseMinimized {
            _ = AXUIElementSetAttributeValue(primaryWin, kAXMinimizedAttribute as CFString, kCFBooleanTrue)
        }
        if wasMuseHidden {
            _ = museApp.hide()
        }
        DispatchQueue.main.async { [weak self] in
            if wasCoopVisible {
                self?.showPanel()
            } else if let prev = prevFrontApp,
                      prev.bundleIdentifier != "com.meta.endo",
                      prev.bundleIdentifier != Bundle.main.bundleIdentifier {
                prev.activate(options: [])
            }
        }

        if let snap = found {
            postMuseQuotaToServer(snap, accountId: accountId)
            logPaste("syncMuseAppQuota manualSyncOk used=\(snap["used_pct"] ?? "?") plan=\(snap["plan"] ?? "") reset=\(snap["reset_label"] ?? "")")
            completion(snap)
        } else {
            completion(["ok": false, "reason": "usage_not_found", "hint": "已打开 Muse 设置但未读到使用情况百分比，请确认 Muse 已登录"])
        }
    }

    func maybePassiveReadMuseQuota() {
        let now = Date().timeIntervalSince1970
        // Pure read-only AX check (<5ms, zero clicks, zero popups, never opens Muse Settings):
        // captures usage silently ONLY when the user already has Muse Settings -> Usage open.
        // Scheduled background sync is governed by the frontend 5x panel-sync interval.
        if now - lastPassiveMuseQuotaTime < 30.0 { return }
        lastPassiveMuseQuotaTime = now
        guard AXIsProcessTrusted(),
              let museApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.meta.endo").first else {
            return
        }
        let appEl = AXUIElementCreateApplication(museApp.processIdentifier)
        var winsRef: CFTypeRef?
        AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winsRef)
        let wins = (winsRef as? [AXUIElement]) ?? []
        for w in wins {
            if let direct = readMuseUsageSnapshotFromWindow(w) {
                postMuseQuotaToServer(direct)
                logPaste("maybePassiveReadMuseQuota directHit used=\(direct["used_pct"] ?? "?") plan=\(direct["plan"] ?? "")")
                return
            }
        }
    }

    // MARK: - WorkBuddy (com.tencent.workbuddy.mac) C-Route Read-Only Credits Panel AX Sync

    private func parseWbNumber(_ raw: String) -> Double? {
        let cleaned = raw.replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, let v = Double(cleaned), v >= 0 else { return nil }
        return v
    }

    private func parseWbDateIso(_ raw: String) -> String {
        let pattern = #"\d{4}[/-]\d{1,2}[/-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?"#
        guard let r = raw.range(of: pattern, options: .regularExpression) else { return "" }
        let matched = String(raw[r]).replacingOccurrences(of: "/", with: "-")
        let parts = matched.split(separator: " ")
        if parts.count == 2 { return "\(parts[0])T\(parts[1])+08:00" }
        return "\(parts[0])T00:00:00+08:00"
    }

    func readWorkBuddyCreditsFromWindow(_ win: AXUIElement) -> [String: Any]? {
        var texts: [String] = []
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !stack.isEmpty && visited < 4500 {
            let (el, d) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXStaticTextRole as String) || role == "AXHeading" {
                let v = axStringAttr(el, kAXValueAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                let t = axStringAttr(el, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                let s = !v.isEmpty ? v : t
                if !s.isEmpty && s.count <= 140 { texts.append(s) }
            }
            if d < 26 {
                for k in axChildren(el).reversed() { stack.append((k, d + 1)) }
            }
        }
        guard !texts.isEmpty else { return nil }

        var totalAvail: Double? = nil
        var planLabel = ""
        var resetAt = ""
        var packages: [[String: Any]] = []
        var planSum: Double = 0
        var rewardSum: Double = 0
        var addonSum: Double = 0
        var hasPlan = false
        var hasReward = false
        var hasAddon = false

        // Parse "已使用 8.35/500 剩余98%" style lines near a pool heading.
        func parsePoolUsage(near idx: Int) -> (used: Double?, total: Double?, pct: Double?) {
            var used: Double? = nil
            var total: Double? = nil
            var pct: Double? = nil
            for j in idx..<min(texts.count, idx + 8) {
                let t = texts[j]
                if j > idx && (t == "套餐基础积分" || t == "平台奖励积分" || t.contains("加购") || t.contains("加油包")) {
                    break
                }
                if let m = t.range(of: #"已使用\s*([0-9][0-9,]*\.?[0-9]*)\s*/\s*([0-9][0-9,]*\.?[0-9]*)"#, options: .regularExpression) {
                    let seg = String(t[m])
                    let nums = seg.split(whereSeparator: { !$0.isNumber && $0 != "." && $0 != "," }).compactMap { parseWbNumber(String($0)) }
                    if nums.count >= 2 { used = nums[0]; total = nums[1] }
                }
                if let m = t.range(of: #"剩余\s*([0-9]+\.?[0-9]*)\s*%"#, options: .regularExpression) {
                    let seg = String(t[m])
                    let nums = seg.split(whereSeparator: { !$0.isNumber && $0 != "." }).compactMap { Double(String($0)) }
                    if let v = nums.first { pct = v }
                }
            }
            return (used, total, pct)
        }

        func parsePoolDate(near idx: Int, keywords: [String]) -> String {
            for j in (idx + 1)..<min(texts.count, idx + 7) {
                let t = texts[j]
                if t == "套餐基础积分" || t == "平台奖励积分" || t.contains("加购") || t.contains("加油包") { break }
                if keywords.contains(where: { t.lowercased().contains($0) }) {
                    let iso = parseWbDateIso(t)
                    if !iso.isEmpty { return iso }
                }
            }
            return ""
        }

        for (idx, txt) in texts.enumerated() {
            if planLabel.isEmpty && (txt == "体验版" || txt == "个人版" || txt == "免费版" || txt == "标准版" || txt == "专业版" || txt == "企业版" || txt == "Pro" || txt == "Free" || txt == "Standard") {
                planLabel = txt
            }
            if totalAvail == nil && (txt == "可用积分" || txt.lowercased() == "available credits") {
                if idx > 0, let prev = parseWbNumber(texts[idx - 1]) {
                    totalAvail = prev
                } else if idx + 1 < texts.count, let next = parseWbNumber(texts[idx + 1]) {
                    totalAvail = next
                }
            }
            if txt == "套餐基础积分" || txt.contains("套餐基础") || txt.lowercased().contains("plan credit") || txt.lowercased().contains("base credit") {
                let usage = parsePoolUsage(near: idx)
                let remOpt: Double? = (idx + 1 < texts.count ? parseWbNumber(texts[idx + 1]) : nil)
                    ?? ((usage.total != nil && usage.used != nil) ? max(0, (usage.total ?? 0) - (usage.used ?? 0)) : nil)
                if let rem = remOpt {
                    let dt = parsePoolDate(near: idx, keywords: ["下次刷新", "刷新", "reset", "refresh"])
                    if !dt.isEmpty && resetAt.isEmpty { resetAt = dt }
                    var pkg: [String: Any] = ["name": "套餐基础积分", "remaining": rem, "expiresAt": dt, "pool": "plan"]
                    if let t = usage.total { pkg["total"] = t }
                    if let u = usage.used { pkg["used"] = u }
                    if let pc = usage.pct { pkg["remainingPct"] = pc }
                    packages.append(pkg)
                    planSum += rem
                    hasPlan = true
                }
            } else if txt == "平台奖励积分" || txt.contains("奖励积分") || txt.contains("赠送积分") || txt.lowercased().contains("bonus credit") || txt.lowercased().contains("reward credit") {
                let usage = parsePoolUsage(near: idx)
                let remOpt: Double? = (idx + 1 < texts.count ? parseWbNumber(texts[idx + 1]) : nil)
                    ?? ((usage.total != nil && usage.used != nil) ? max(0, (usage.total ?? 0) - (usage.used ?? 0)) : nil)
                if let rem = remOpt {
                    let dt = parsePoolDate(near: idx, keywords: ["到期", "expire"])
                    var pkg: [String: Any] = ["name": "平台奖励积分", "remaining": rem, "expiresAt": dt, "pool": "reward"]
                    if let t = usage.total { pkg["total"] = t }
                    if let u = usage.used { pkg["used"] = u }
                    if let pc = usage.pct { pkg["remainingPct"] = pc }
                    packages.append(pkg)
                    rewardSum += rem
                    hasReward = true
                }
            } else if txt.contains("加购") || txt.contains("加油包") || txt.lowercased().contains("add-on") {
                let usage = parsePoolUsage(near: idx)
                let remOpt: Double? = (idx + 1 < texts.count ? parseWbNumber(texts[idx + 1]) : nil)
                    ?? ((usage.total != nil && usage.used != nil) ? max(0, (usage.total ?? 0) - (usage.used ?? 0)) : nil)
                if let rem = remOpt {
                    let dt = parsePoolDate(near: idx, keywords: ["到期", "expire"])
                    var pkg: [String: Any] = ["name": "加购积分", "remaining": rem, "expiresAt": dt, "pool": "addon"]
                    if let t = usage.total { pkg["total"] = t }
                    if let u = usage.used { pkg["used"] = u }
                    if let pc = usage.pct { pkg["remainingPct"] = pc }
                    packages.append(pkg)
                    addonSum += rem
                    hasAddon = true
                }
            }
        }

        let hasAnyPool = hasPlan || hasReward || hasAddon
        let poolRemainingSum = (planSum + rewardSum + addonSum)
        let remaining: Double
        if hasAnyPool {
            remaining = (poolRemainingSum * 100).rounded() / 100
        } else if let t = totalAvail {
            remaining = t
        } else {
            return nil
        }

        var breakdown: [String: Double] = [:]
        if hasPlan { breakdown["plan"] = (planSum * 100).rounded() / 100 }
        if hasAddon && addonSum > 0 { breakdown["addon"] = (addonSum * 100).rounded() / 100 }
        if hasReward && rewardSum > 0 { breakdown["reward"] = (rewardSum * 100).rounded() / 100 }

        let totalSum = packages.reduce(0.0) { acc, pk in
            acc + ((pk["total"] as? Double) ?? 0)
        }

        var result: [String: Any] = [
            "ok": true,
            "remaining": remaining,
            "total": totalSum > 0 ? totalSum : NSNull(),
            "plan": planLabel,
            "breakdown": breakdown,
            "packages": packages,
            "reset_at": resetAt,
            "region": "cn",
            "source": "workbuddy_panel_ax",
        ]
        if let rawTotal = totalAvail {
            result["reported_remaining"] = rawTotal
        }
        return result
    }

    @discardableResult
    func openWorkBuddySettingsViaMenuBar(_ appEl: AXUIElement) -> Bool {
        var mbRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appEl, kAXMenuBarAttribute as CFString, &mbRef) == .success,
              let mb = mbRef else {
            return false
        }
        for item in axChildren(mb as! AXUIElement).dropFirst().prefix(2) {
            for sub in axChildren(item) {
                for mi in axChildren(sub) {
                    let t = axStringAttr(mi, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                    let low = t.lowercased()
                    if t.contains("系统") || low.contains("system") { continue }
                    if t.hasPrefix("设置") || t.contains("偏好") || low.hasPrefix("settings") || low.hasPrefix("preferences") {
                        AXUIElementSetMessagingTimeout(mi, 0.5)
                        if AXUIElementPerformAction(mi, kAXPressAction as CFString) == .success {
                            return true
                        }
                    }
                }
            }
        }
        return false
    }

    @discardableResult
    func clickWorkBuddyCreditsNavTab(_ win: AXUIElement) -> Bool {
        // Strictly read-only navigation tab ("套餐和积分" / "套餐与积分") — NEVER click purchase/redeem/check-in buttons.
        var stack: [(AXUIElement, Int)] = [(win, 0)]
        var visited = 0
        while !stack.isEmpty && visited < 1800 {
            let (el, d) = stack.removeLast()
            visited += 1
            let role = axStringAttr(el, kAXRoleAttribute as String)
            if role == (kAXButtonRole as String) || role == "AXRadioButton" || role == "AXTab" || role == "AXStaticText" || role == "AXRow" || role == "AXGroup" {
                let title = axStringAttr(el, kAXTitleAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                let val = axStringAttr(el, kAXValueAttribute as String).trimmingCharacters(in: .whitespacesAndNewlines)
                let label = !title.isEmpty ? title : val
                let low = label.lowercased()
                let isCreditsTab = label == "套餐和积分" || label == "套餐与积分"
                    || label.contains("套餐和积分") || label.contains("套餐与积分")
                    || (low.contains("plan") && low.contains("credit"))
                    || low == "credits" || low == "billing" || low == "subscription"
                if isCreditsTab {
                    AXUIElementSetMessagingTimeout(el, 0.5)
                    if AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
                        return true
                    }
                    // Fallback: try pressing parent element if the label was a nested AXStaticText
                    var parentRef: CFTypeRef?
                    if AXUIElementCopyAttributeValue(el, kAXParentAttribute as CFString, &parentRef) == .success,
                       let p = parentRef {
                        let parentEl = p as! AXUIElement
                        AXUIElementSetMessagingTimeout(parentEl, 0.5)
                        if AXUIElementPerformAction(parentEl, kAXPressAction as CFString) == .success {
                            return true
                        }
                    }
                }
            }
            if d < 24 {
                for k in axChildren(el).reversed() { stack.append((k, d + 1)) }
            }
        }
        return false
    }

    func postWorkBuddyQuotaToServer(_ payload: [String: Any], accountId: String = "") {
        guard !cooperationToken.isEmpty else { return }
        guard let url = URL(string: "http://127.0.0.1:3848/api/cooperation/providers/workbuddy-sync") else { return }
        var body: [String: Any] = [
            "remaining": payload["remaining"] ?? 0,
            "plan": payload["plan"] ?? "",
            "breakdown": payload["breakdown"] ?? [:],
            "packages": payload["packages"] ?? [],
            "resetAt": payload["reset_at"] ?? "",
            "region": payload["region"] ?? "cn",
            "source": "workbuddy_panel_ax",
        ]
        if !accountId.isEmpty { body["accountId"] = accountId }
        guard let jsonData = try? JSONSerialization.data(withJSONObject: body) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(cooperationToken, forHTTPHeaderField: "X-Cooperation-Token")
        req.httpBody = jsonData
        req.timeoutInterval = 4.0
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    private static let workBuddyCandidateBundleIds: [String] = [
        "com.tencent.workbuddy.mac",
        "com.tencent.workbuddy.intl.mac",
        "com.tencent.workbuddy.global.mac",
        "ai.workbuddy.mac",
        "com.workbuddy.mac",
        "com.tencent.workbuddy",
        "com.tencent.codebuddy.mac",
        "com.tencent.codebuddycn",
    ]

    private func isWorkBuddyHelperProcess(_ app: NSRunningApplication) -> Bool {
        let name = (app.localizedName ?? "").lowercased()
        let path = (app.bundleURL?.path ?? "").lowercased()
        let bid = (app.bundleIdentifier ?? "").lowercased()
        let helperTokens = ["helper", "renderer", "gpu", "plugin", "networking", "daemon", "crashpad", "xpc"]
        return helperTokens.contains(where: { name.contains($0) || path.contains($0) || bid.contains($0) })
    }

    private func scoreWorkBuddyCandidate(bundleId: String, name: String, path: String, preferredRegion: String) -> Int {
        let bid = bundleId.lowercased()
        let nm = name.lowercased()
        let pth = path.lowercased()
        let combined = "\(bid) \(nm) \(pth)"
        var score = 0
        if combined.contains("workbuddy") { score += 50 }
        else if combined.contains("codebuddy") { score += 20 }
        if combined.contains("workbuddy code") || combined.contains("codebuddycn") { score -= 15 }
        let looksIntl = combined.contains("intl") || combined.contains("global") || combined.contains("workbuddy.ai") || combined.contains("international")
        let looksCn = combined.contains("cn") || combined.contains("codebuddy.cn")
        if preferredRegion == "intl" {
            if looksIntl { score += 30 }
            else if !looksCn { score += 10 }
        } else if preferredRegion == "cn" {
            if looksCn { score += 20 }
            else if !looksIntl { score += 10 }
        }
        return score
    }

    private func findRunningWorkBuddyApp(preferredRegion: String = "") -> NSRunningApplication? {
        let knownSet = Set(Self.workBuddyCandidateBundleIds.map { $0.lowercased() })
        let running = NSWorkspace.shared.runningApplications.filter { app in
            if app.isTerminated || isWorkBuddyHelperProcess(app) { return false }
            let bid = (app.bundleIdentifier ?? "").lowercased()
            let nm = (app.localizedName ?? "").lowercased()
            let pth = (app.bundleURL?.lastPathComponent ?? "").lowercased()
            return knownSet.contains(bid)
                || bid.contains("workbuddy")
                || nm.contains("workbuddy")
                || pth.contains("workbuddy")
                || bid.contains("codebuddy")
        }
        guard !running.isEmpty else { return nil }
        let regularApps = running.filter { $0.activationPolicy == .regular }
        let pool = regularApps.isEmpty ? running : regularApps
        return pool.max { a, b in
            let sa = scoreWorkBuddyCandidate(
                bundleId: a.bundleIdentifier ?? "",
                name: a.localizedName ?? "",
                path: a.bundleURL?.path ?? "",
                preferredRegion: preferredRegion
            )
            let sb = scoreWorkBuddyCandidate(
                bundleId: b.bundleIdentifier ?? "",
                name: b.localizedName ?? "",
                path: b.bundleURL?.path ?? "",
                preferredRegion: preferredRegion
            )
            return sa < sb
        }
    }

    private func findInstalledWorkBuddyAppURL(preferredRegion: String = "") -> URL? {
        var candidates: [(url: URL, bundleId: String)] = []
        var seenPaths = Set<String>()
        for bid in Self.workBuddyCandidateBundleIds {
            if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bid) {
                if seenPaths.insert(url.path).inserted {
                    candidates.append((url, bid))
                }
            }
        }
        let searchDirs = [
            "/Applications",
            (NSHomeDirectory() as NSString).appendingPathComponent("Applications"),
        ]
        for dir in searchDirs {
            guard let items = try? FileManager.default.contentsOfDirectory(atPath: dir) else { continue }
            for item in items where item.lowercased().hasSuffix(".app") {
                let low = item.lowercased()
                guard low.contains("workbuddy") || low.contains("codebuddy") else { continue }
                let fullPath = (dir as NSString).appendingPathComponent(item)
                if seenPaths.insert(fullPath).inserted {
                    let url = URL(fileURLWithPath: fullPath)
                    let bid = Bundle(url: url)?.bundleIdentifier ?? ""
                    candidates.append((url, bid))
                }
            }
        }
        return candidates.max { a, b in
            let sa = scoreWorkBuddyCandidate(
                bundleId: a.bundleId,
                name: a.url.deletingPathExtension().lastPathComponent,
                path: a.url.path,
                preferredRegion: preferredRegion
            )
            let sb = scoreWorkBuddyCandidate(
                bundleId: b.bundleId,
                name: b.url.deletingPathExtension().lastPathComponent,
                path: b.url.path,
                preferredRegion: preferredRegion
            )
            return sa < sb
        }?.url
    }

    private func inferWorkBuddyRegion(app: NSRunningApplication, preferredRegion: String) -> String {
        let pref = preferredRegion.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if pref == "intl" || pref == "cn" { return pref }
        let combined = "\((app.bundleIdentifier ?? "").lowercased()) \((app.localizedName ?? "").lowercased()) \((app.bundleURL?.path ?? "").lowercased())"
        if combined.contains("intl") || combined.contains("global") || combined.contains("international") || combined.contains("workbuddy.ai") {
            return "intl"
        }
        return "cn"
    }

    func syncWorkBuddyAppQuota(silentOnly: Bool = true, accountId: String = "", preferredRegion: String = "", completion: @escaping ([String: Any]) -> Void) {
        guard AXIsProcessTrusted() else {
            completion(["ok": false, "reason": "ax_denied", "hint": "没拿到辅助功能权限，请在系统设置 → 隐私与安全性 → 辅助功能允许 Gemini Cooperation"])
            return
        }
        var wbApp = findRunningWorkBuddyApp(preferredRegion: preferredRegion)
        if wbApp == nil {
            if silentOnly {
                completion(["ok": false, "silent_skip": true, "reason": "app_not_running", "hint": "WorkBuddy 没打开（后台不自动拉起）"])
                return
            }
            if let appURL = findInstalledWorkBuddyAppURL(preferredRegion: preferredRegion) {
                let cfg = NSWorkspace.OpenConfiguration()
                cfg.activates = false
                let sem = DispatchSemaphore(value: 0)
                NSWorkspace.shared.openApplication(at: appURL, configuration: cfg) { _, _ in sem.signal() }
                _ = sem.wait(timeout: .now() + 4.0)
                for _ in 0..<25 {
                    if let running = findRunningWorkBuddyApp(preferredRegion: preferredRegion) {
                        wbApp = running
                        break
                    }
                    Thread.sleep(forTimeInterval: 0.15)
                }
            }
        }
        guard let wbApp else {
            completion(["ok": false, "reason": "app_not_running", "hint": "WorkBuddy 没打开，也未找到已安装的 WorkBuddy.app"])
            return
        }
        let resolvedRegion = inferWorkBuddyRegion(app: wbApp, preferredRegion: preferredRegion)

        let appEl = AXUIElementCreateApplication(wbApp.processIdentifier)
        AXUIElementSetAttributeValue(appEl, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)

        var winsRef: CFTypeRef?
        AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winsRef)
        var wins = (winsRef as? [AXUIElement]) ?? []

        // Fast zero-UI path: if 套餐与积分 is already visible, read directly
        for w in wins {
            if var direct = readWorkBuddyCreditsFromWindow(w) {
                direct["region"] = resolvedRegion
                postWorkBuddyQuotaToServer(direct, accountId: accountId)
                completion(direct)
                return
            }
        }
        // During background auto-refresh (silentOnly), NEVER click menus or pop open windows — zero interruption!
        if silentOnly {
            completion(["ok": false, "silent_skip": true, "hint": "后台自动刷新仅在 WorkBuddy 已打开积分页时静默读取，不自动弹窗打断"])
            return
        }
        let prevFrontApp = NSWorkspace.shared.frontmostApplication

        let wasHidden = wbApp.isHidden
        let wasMinimized = wins.first.map { axBoolAttr($0, kAXMinimizedAttribute as String, defaultValue: false) } ?? false
        var wasCoopVisible = false
        DispatchQueue.main.sync { [weak self] in
            wasCoopVisible = self?.panel?.isVisible ?? false
        }

        _ = openWorkBuddySettingsViaMenuBar(appEl)
        // Wait until the settings navigation tab ("套餐和积分" / "套餐与积分") appears and can be clicked across any open window.
        var clickedTab = false
        for _ in 0..<25 {
            Thread.sleep(forTimeInterval: 0.12)
            var curRef: CFTypeRef?
            AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &curRef)
            wins = (curRef as? [AXUIElement]) ?? []
            for w in wins {
                if clickWorkBuddyCreditsNavTab(w) {
                    clickedTab = true
                    break
                }
            }
            if clickedTab { break }
        }
        guard !wins.isEmpty else {
            completion(["ok": false, "reason": "no_window", "hint": "WorkBuddy 窗口未打开，请先打开 WorkBuddy 后重试"])
            return
        }

        var found: [String: Any]? = nil
        for _ in 0..<25 {
            Thread.sleep(forTimeInterval: 0.12)
            for w in wins {
                if let snap = readWorkBuddyCreditsFromWindow(w) {
                    found = snap
                    break
                }
            }
            if found != nil { break }
        }
        // Retry once if the tab switch didn't finish rendering before reading credits
        if found == nil {
            var curRef: CFTypeRef?
            AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &curRef)
            wins = (curRef as? [AXUIElement]) ?? wins
            for w in wins {
                if clickWorkBuddyCreditsNavTab(w) { break }
            }
            for attempt in 0..<48 {
                if attempt == 16 || attempt == 32 {
                    for w in wins { if clickWorkBuddyCreditsNavTab(w) { break } }
                }
                Thread.sleep(forTimeInterval: 0.25)
                for w in wins {
                    if let snap = readWorkBuddyCreditsFromWindow(w) {
                        found = snap
                        break
                    }
                }
                if found != nil { break }
            }
        }

        if wasMinimized, let firstWin = wins.first {
            _ = AXUIElementSetAttributeValue(firstWin, kAXMinimizedAttribute as CFString, kCFBooleanTrue)
        }
        if wasHidden { _ = wbApp.hide() }
        DispatchQueue.main.async { [weak self] in
            if wasCoopVisible {
                self?.showPanel()
            } else if let prev = prevFrontApp,
                      prev.processIdentifier != wbApp.processIdentifier,
                      prev.bundleIdentifier != Bundle.main.bundleIdentifier {
                prev.activate(options: [])
            }
        }

        if var snap = found {
            snap["region"] = resolvedRegion
            postWorkBuddyQuotaToServer(snap, accountId: accountId)
            logPaste("syncWorkBuddyAppQuota ok remaining=\(snap["remaining"] ?? "?") plan=\(snap["plan"] ?? "")")
            completion(snap)
        } else {
            completion(["ok": false, "reason": "credits_not_found", "hint": "这次没读到积分（页面可能还没加载完），已保留上次数字。点「打开 WorkBuddy 查看积分」等页面显示后，再点刷新即可"])
        }
    }
}
