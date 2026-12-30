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

// Menu bar, floating panel, hotkeys, notifications, reply monitor.
// Split from main.swift (pure move; private -> internal for cross-file access).

extension AppDelegate {
    func setupNotifications() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // Only auto-prompt system notifications once onboarding is completed; first launch uses the Onboarding wizard.
        if UserDefaults.standard.bool(forKey: "onboardingPromptedOnce") {
            center.getNotificationSettings { settings in
                if settings.authorizationStatus == .notDetermined {
                    center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
                }
            }
        }
    }

    func tr(_ zh: String, _ en: String) -> String {
        uiLanguage == "en" ? en : zh
    }

    func applyUiLanguage(_ lang: String) {
        let next = lang.lowercased().hasPrefix("en") ? "en" : "zh"
        uiLanguage = next
        UserDefaults.standard.set(next, forKey: "cooperationUiLanguage")
        setupMainMenu()
        pinMenuItem?.title = tr("窗口始终置顶", "Always on Top")
        notifyMenuItem?.title = tr("回复完成时系统通知", "Notify on Reply Complete")
        dockMenuItem?.title = tr("在 Dock 中显示图标", "Show Dock Icon")
        launchAtLoginMenuItem?.title = tr("开机自动启动", "Launch at Login")
    }

    func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        let aboutItem = NSMenuItem(title: tr("关于 ChouChouPaw", "About ChouChouPaw"), action: #selector(showAboutPanel), keyEquivalent: "")
        aboutItem.target = self
        appMenu.addItem(aboutItem)
        let updateItem = NSMenuItem(title: tr("检查更新…", "Check for Updates…"), action: #selector(checkForUpdatesAction), keyEquivalent: "")
        updateItem.target = self
        appMenu.addItem(updateItem)
        let onbItem = NSMenuItem(title: tr("首次启动向导…", "Onboarding Guide…"), action: #selector(openOnboardingWizardAction), keyEquivalent: "")
        onbItem.target = self
        appMenu.addItem(onbItem)
        appMenu.addItem(NSMenuItem.separator())
        let toggleWinItem = NSMenuItem(title: tr("显示 / 隐藏主窗口", "Show / Hide Main Window"), action: #selector(togglePanel), keyEquivalent: "")
        toggleWinItem.target = self
        appMenu.addItem(toggleWinItem)
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: tr("退出 ChouChouPaw", "Quit ChouChouPaw"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: tr("编辑", "Edit"))
        editMenu.addItem(withTitle: tr("撤销", "Undo"), action: Selector(("undo:")), keyEquivalent: "z")
        let redoItem = NSMenuItem(title: tr("重做", "Redo"), action: Selector(("redo:")), keyEquivalent: "Z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redoItem)
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: tr("剪切", "Cut"), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: tr("拷贝", "Copy"), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: tr("粘贴", "Paste"), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: tr("全选", "Select All"), action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: tr("窗口", "Window"))
        windowMenu.addItem(withTitle: tr("隐藏窗口", "Hide Window"), action: #selector(togglePanel), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
    }

    private func makeChouChouPawMenuBarIcon() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let img = NSImage(size: size, flipped: false) { _ in
            NSColor.black.setStroke()
            NSColor.black.setFill()

            // Ledge bar at bottom
            let ledge = NSBezierPath()
            ledge.lineWidth = 1.5
            ledge.lineCapStyle = .round
            ledge.move(to: NSPoint(x: 1.5, y: 3.4))
            ledge.line(to: NSPoint(x: 16.5, y: 3.4))
            ledge.stroke()

            // Cat head & ears silhouette (flipped:false => y increases upward)
            let head = NSBezierPath()
            head.lineWidth = 1.35
            head.lineJoinStyle = .round
            head.lineCapStyle = .round
            head.move(to: NSPoint(x: 3.8, y: 8.6))
            head.curve(to: NSPoint(x: 4.5, y: 15.2), controlPoint1: NSPoint(x: 3.4, y: 11.4), controlPoint2: NSPoint(x: 3.7, y: 14.4))
            head.curve(to: NSPoint(x: 7.4, y: 13.4), controlPoint1: NSPoint(x: 5.3, y: 15.7), controlPoint2: NSPoint(x: 6.7, y: 14.5))
            head.curve(to: NSPoint(x: 10.6, y: 13.4), controlPoint1: NSPoint(x: 8.4, y: 13.8), controlPoint2: NSPoint(x: 9.6, y: 13.8))
            head.curve(to: NSPoint(x: 13.5, y: 15.2), controlPoint1: NSPoint(x: 11.3, y: 14.5), controlPoint2: NSPoint(x: 12.7, y: 15.7))
            head.curve(to: NSPoint(x: 14.2, y: 8.6), controlPoint1: NSPoint(x: 14.3, y: 14.4), controlPoint2: NSPoint(x: 14.6, y: 11.4))
            head.curve(to: NSPoint(x: 12.8, y: 5.2), controlPoint1: NSPoint(x: 14.5, y: 6.8), controlPoint2: NSPoint(x: 13.9, y: 5.8))
            head.curve(to: NSPoint(x: 5.2, y: 5.2), controlPoint1: NSPoint(x: 10.8, y: 4.3), controlPoint2: NSPoint(x: 7.2, y: 4.3))
            head.curve(to: NSPoint(x: 3.8, y: 8.6), controlPoint1: NSPoint(x: 4.1, y: 5.8), controlPoint2: NSPoint(x: 3.5, y: 6.8))
            head.close()
            head.stroke()

            // Forehead tabby tuft (P2 signature)
            let tuft = NSBezierPath()
            tuft.move(to: NSPoint(x: 8.3, y: 13.5))
            tuft.line(to: NSPoint(x: 10.8, y: 13.2))
            tuft.line(to: NSPoint(x: 11.7, y: 10.6))
            tuft.line(to: NSPoint(x: 10.3, y: 10.8))
            tuft.line(to: NSPoint(x: 9.6, y: 12.2))
            tuft.line(to: NSPoint(x: 8.8, y: 11.3))
            tuft.close()
            tuft.fill()

            // Eyes
            NSBezierPath(ovalIn: NSRect(x: 6.0, y: 8.1, width: 1.7, height: 1.7)).fill()
            NSBezierPath(ovalIn: NSRect(x: 10.3, y: 8.1, width: 1.7, height: 1.7)).fill()

            // Tiny nose
            NSBezierPath(ovalIn: NSRect(x: 8.45, y: 6.7, width: 1.1, height: 0.85)).fill()

            // Left & right paws hanging over ledge
            let leftPaw = NSBezierPath(roundedRect: NSRect(x: 3.3, y: 1.5, width: 3.1, height: 3.5), xRadius: 1.4, yRadius: 1.4)
            leftPaw.fill()
            let rightPaw = NSBezierPath(roundedRect: NSRect(x: 11.6, y: 1.5, width: 3.1, height: 3.5), xRadius: 1.4, yRadius: 1.4)
            rightPaw.fill()
            return true
        }
        img.isTemplate = true
        img.accessibilityDescription = "ChouChouPaw"
        return img
    }

    func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            button.image = makeChouChouPawMenuBarIcon()
            button.target = self
            button.action = #selector(statusItemClicked(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }

        pinMenuItem = NSMenuItem(title: tr("窗口始终置顶", "Always on Top"), action: #selector(togglePinOnTop), keyEquivalent: "")
        pinMenuItem.target = self
        pinMenuItem.state = isPinnedOnTop ? .on : .off

        notifyMenuItem = NSMenuItem(title: tr("回复完成时系统通知", "Notify on Reply Complete"), action: #selector(toggleReplyNotify), keyEquivalent: "")
        notifyMenuItem.target = self
        notifyMenuItem.state = replyNotifyEnabled ? .on : .off

        dockMenuItem = NSMenuItem(title: tr("在 Dock 中显示图标", "Show Dock Icon"), action: #selector(toggleDockIcon), keyEquivalent: "")
        dockMenuItem.target = self
        dockMenuItem.state = showDockIcon ? .on : .off

        launchAtLoginMenuItem = NSMenuItem(title: tr("开机自动启动", "Launch at Login"), action: #selector(toggleLaunchAtLogin), keyEquivalent: "")
        launchAtLoginMenuItem.target = self
        launchAtLoginMenuItem.state = isLaunchAtLoginEnabled() ? .on : .off

        setupStatusPopover()
    }

    func setupStatusPopover() {
        let vc = MenubarStatusPopoverViewController(
            basePortProvider: { [weak self] in
                Int(self?.cooperationURL.port ?? 3848)
            },
            cooperationTokenProvider: { [weak self] in
                self?.cooperationToken ?? ""
            },
            onOpenApp: { [weak self] tab in
                guard let self else { return }
                self.statusPopover?.performClose(nil)
                self.showPanel()
                if let tab, !tab.isEmpty {
                    let js = "window.__openCooperationTab && window.__openCooperationTab('\(tab)');"
                    self.webView?.evaluateJavaScript(js, completionHandler: nil)
                }
            },
            onOpenSettings: { [weak self] in
                guard let self else { return }
                self.statusPopover?.performClose(nil)
                self.openAppSettingsAction()
            },
            onCheckUpdates: { [weak self] in
                guard let self else { return }
                self.statusPopover?.performClose(nil)
                self.checkForUpdatesAction()
            }
        )
        let pop = NSPopover()
        pop.behavior = .transient
        pop.animates = true
        pop.contentViewController = vc
        statusPopoverVC = vc
        statusPopover = pop
    }

    func buildContextMenu() -> NSMenu {
        let menu = NSMenu()

        let openItem = NSMenuItem(title: tr("打开 ChouChouPaw", "Open ChouChouPaw"), action: #selector(openMainWindowAction), keyEquivalent: "")
        openItem.target = self
        menu.addItem(openItem)

        menu.addItem(NSMenuItem.separator())

        let settingsItem = NSMenuItem(title: tr("设置…", "Settings…"), action: #selector(openAppSettingsAction), keyEquivalent: ",")
        settingsItem.target = self
        menu.addItem(settingsItem)

        menu.addItem(NSMenuItem.separator())

        let versionItem = NSMenuItem(title: tr("版本 \(appShortVersion())", "Version \(appShortVersion())"), action: nil, keyEquivalent: "")
        versionItem.isEnabled = false
        menu.addItem(versionItem)

        let restartItem = NSMenuItem(title: tr("重启 ChouChouPaw", "Restart ChouChouPaw"), action: #selector(relaunchAppAction), keyEquivalent: "")
        restartItem.target = self
        menu.addItem(restartItem)

        menu.addItem(NSMenuItem.separator())

        let quitItem = NSMenuItem(title: tr("退出 ChouChouPaw", "Quit ChouChouPaw"), action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)
        return menu
    }

    func computeDefaultPanelFrame() -> NSRect {
        let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let minW: CGFloat = 640
        let minH: CGFloat = 560
        let maxW: CGFloat = max(minW, screenFrame.width - 32)
        let maxH: CGFloat = max(minH, screenFrame.height - 32)

        var targetW: CGFloat = min(920, max(680, round(screenFrame.width * 0.62)))
        var targetH: CGFloat = min(820, max(640, round(screenFrame.height * 0.82)))

        if AXIsProcessTrusted(),
           let geminiApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first {
            let appEl = AXUIElementCreateApplication(geminiApp.processIdentifier)
            let (focused, all) = getGeminiWindows(appEl)
            if let win = focused ?? all.first, let gFrame = axFrame(win),
               gFrame.width >= 500, gFrame.height >= 450 {
                // Slightly smaller (~94%) than Gemini.app's window, while guaranteeing single-row header width
                targetW = round(gFrame.width * 0.94)
                targetH = round(gFrame.height * 0.94)
            }
        }

        let panelWidth = min(maxW, max(minW, targetW))
        let panelHeight = min(maxH, max(minH, targetH))
        let originX = screenFrame.maxX - panelWidth - 16
        let originY = screenFrame.maxY - panelHeight - 16
        return NSRect(x: originX, y: originY, width: panelWidth, height: panelHeight)
    }

    func applyWindowTheme(_ theme: String, style: String = "song") {
        guard let panel else { return }
        if theme == "dark" {
            panel.backgroundColor = NSColor(srgbRed: 18.0/255.0, green: 19.0/255.0, blue: 22.0/255.0, alpha: 1.0) // 纯净中性深灰 #121316
            panel.appearance = NSAppearance(named: .darkAqua)
        } else {
            panel.backgroundColor = NSColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 1.0) // 纯白 #FFFFFF
            panel.appearance = NSAppearance(named: .aqua)
        }
    }

    func setupFloatingPanel() {
        let initialFrame = computeDefaultPanelFrame()

        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        panel = FloatingPanel(
            contentRect: initialFrame,
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        panel.minSize = NSSize(width: 580, height: 480)
        panel.title = ""
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.titlebarAppearsTransparent = true
        let initialTheme = UserDefaults.standard.string(forKey: "cooperationWindowTheme") ?? "light"
        let initialStyle = UserDefaults.standard.string(forKey: "cooperationWindowStyle") ?? "song"
        applyWindowTheme(initialTheme, style: initialStyle)
        applyWindowPinBehavior()

        let config = WKWebViewConfiguration()
        config.preferences.setValue(false, forKey: "developerExtrasEnabled")
        config.userContentController.add(self, name: "pasteToGemini")
        config.userContentController.add(self, name: "checkGeminiBusy")
        config.userContentController.add(self, name: "pickFolder")
        config.userContentController.add(self, name: "openAccessibilitySettings")
        config.userContentController.add(self, name: "switchGeminiConversation")
        config.userContentController.add(self, name: "deleteGeminiConversation")
        config.userContentController.add(self, name: "syncGeminiAppQuota")
        config.userContentController.add(self, name: "syncMuseAppQuota")
        config.userContentController.add(self, name: "syncWorkBuddyAppQuota")
        config.userContentController.add(self, name: "openGeminiAccountSwitcher")
        config.userContentController.add(self, name: "notifyLowQuota")
        config.userContentController.add(self, name: "setReplyNotifyConfig")
        config.userContentController.add(self, name: "resetLongSessionCounter")
        config.userContentController.add(self, name: "syncLongSessionSuppression")
        config.userContentController.add(self, name: "testReplyNotify")
        config.userContentController.add(self, name: "fetchGeminiMentions")
        config.userContentController.add(self, name: "registerCooperationToken")
        config.userContentController.add(self, name: "setWindowTheme")
        config.userContentController.add(self, name: "setUiLanguage")
        config.userContentController.add(self, name: "getPermissionsStatus")
        config.userContentController.add(self, name: "requestNotificationPermission")
        config.userContentController.add(self, name: "openNotificationSettings")
        config.userContentController.add(self, name: "checkForUpdates")
        config.userContentController.add(self, name: "applyHotUpdate")
        config.userContentController.add(self, name: "installAppUpdate")
        config.userContentController.add(self, name: "speechBridge")
        config.userContentController.add(self, name: "copyToClipboard")
        config.userContentController.add(self, name: "readClipboardRich")
        config.userContentController.add(self, name: "showNativeUpdateAlert")
        config.userContentController.add(self, name: "openExternalUrl")
        config.userContentController.add(self, name: "getNativeAppPrefs")
        config.userContentController.add(self, name: "setNativeAppPref")
        config.userContentController.add(self, name: "nativeAppAction")
        webView = DragInterceptWebView(frame: panel.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.registerForDraggedTypes([.fileURL])
        webView.onNonImageFilesDropped = { [weak self] paths in
            guard let self else { return }
            if let data = try? JSONSerialization.data(withJSONObject: paths),
               let jsonStr = String(data: data, encoding: .utf8) {
                let js = "window.__injectDroppedPaths && window.__injectDroppedPaths(\(jsonStr));"
                DispatchQueue.main.async {
                    self.webView?.evaluateJavaScript(js, completionHandler: nil)
                }
            }
        }

        panel.contentView?.addSubview(webView)
        webView.loadHTMLString(renderBootLoadingHTML(subtitle: "正在唤醒本地协作引擎…"), baseURL: nil)
    }

    // MARK: - Standalone Embedded Server & Native App Lifecycle
    func isLaunchAtLoginEnabled() -> Bool {
        if #available(macOS 13.0, *) {
            return SMAppService.mainApp.status == .enabled
        }
        return false
    }

    @objc func toggleLaunchAtLogin() {
        if #available(macOS 13.0, *) {
            do {
                if SMAppService.mainApp.status == .enabled {
                    try SMAppService.mainApp.unregister()
                } else {
                    try SMAppService.mainApp.register()
                }
                launchAtLoginMenuItem?.state = isLaunchAtLoginEnabled() ? .on : .off
            } catch {
                let alert = NSAlert()
                alert.messageText = "开机自启设置提示"
                alert.informativeText = "请先将 ChouChouPaw.app 放入 /Applications（应用程序）目录后再开启开机自启。\n\n详情：\(error.localizedDescription)"
                alert.addButton(withTitle: "好")
                alert.runModal()
            }
        }
    }

    @objc func toggleDockIcon() {
        showDockIcon.toggle()
        UserDefaults.standard.set(showDockIcon, forKey: "showDockIcon")
        NSApp.setActivationPolicy(showDockIcon ? .regular : .accessory)
        dockMenuItem?.state = showDockIcon ? .on : .off
        showPanel()
    }

    @objc func selectCooperationOnlyMode() {
        guard serverMode != "cooperation" else { return }
        serverMode = "cooperation"
        UserDefaults.standard.set(serverMode, forKey: "cooperationServerMode")
        restartEmbeddedServerAction()
    }

    @objc func selectMcpMode() {
        guard serverMode != "mcp" else { return }
        serverMode = "mcp"
        UserDefaults.standard.set(serverMode, forKey: "cooperationServerMode")
        restartEmbeddedServerAction()
    }

    @objc func restartEmbeddedServerAction() {
        serverRestartAttempts = 0
        serverReadyLoaded = false
        didFallbackToMainPort = false
        cooperationURL = makeCooperationURL()
        webView.loadHTMLString(renderBootLoadingHTML(subtitle: "正在切换并重启协作引擎…"), baseURL: nil)
        if hasEmbeddedServerRuntime() {
            startEmbeddedServer()
            pollUntilServerReady(attemptsRemaining: 55)
        } else {
            bootstrapServerAndLoadUI()
        }
    }

    @objc func openDataDirectory() {
        ensureUserDataSetup()
        NSWorkspace.shared.open(userDataDirectoryURL())
    }

    @objc func openServerLogFile() {
        ensureUserDataSetup()
        let logURL = appServerLogURL()
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
        NSWorkspace.shared.open(logURL)
    }

    @objc func showAboutPanel() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "ChouChouPaw",
            .credits: NSAttributedString(
                string: "Gemini 桌面协作面板（Mac / Windows）与本地智能工作台\n支持宋韵工笔 / 水墨双美学主题、多平台额度监控、40+ 全球 AI 热点、提示词与会话归档及可选 MCP 协同。",
                attributes: [
                    .font: NSFont.systemFont(ofSize: 11),
                    .foregroundColor: NSColor.secondaryLabelColor
                ]
            )
        ])
    }

    func unregisterGlobalHotKeys() {
        if let ref = hotKeyToggleRef {
            UnregisterEventHotKey(ref)
            hotKeyToggleRef = nil
        }
        if let ref = hotKeyQuoteRef {
            UnregisterEventHotKey(ref)
            hotKeyQuoteRef = nil
        }
        if let ref = hotKeyErrorRef {
            UnregisterEventHotKey(ref)
            hotKeyErrorRef = nil
        }
        if let ref = hotKeyShotRef {
            UnregisterEventHotKey(ref)
            hotKeyShotRef = nil
        }
    }

    // Register global hotkeys (opt-in only; disabled by default so common ⌘⇧G/R/E/S combos
    // never hijack Chrome reload, IDE explorer, Finder Go-to-Folder, or Save As):
    // 1) Command + Shift + G -> Toggle Cooperation floating panel
    // 2) Command + Shift + R -> Quote current selection into Cooperation input
    func registerGlobalHotKeys() {
        unregisterGlobalHotKeys()
        guard globalHotKeysEnabled else { return }

        if hotKeyHandlerRef == nil {
            var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            let selfPtr = Unmanaged.passUnretained(self).toOpaque()
            InstallEventHandler(
                GetApplicationEventTarget(),
                { _, event, userData -> OSStatus in
                    guard let userData, let event else { return noErr }
                    var hkID = EventHotKeyID()
                    let status = GetEventParameter(
                        event,
                        EventParamName(kEventParamDirectObject),
                        EventParamType(typeEventHotKeyID),
                        nil,
                        MemoryLayout<EventHotKeyID>.size,
                        nil,
                        &hkID
                    )
                    let delegate = Unmanaged<AppDelegate>.fromOpaque(userData).takeUnretainedValue()
                    guard delegate.globalHotKeysEnabled else { return noErr }
                    let id = (status == noErr) ? hkID.id : 1
                    DispatchQueue.main.async {
                        if id == 2 {
                            delegate.quoteSelectionToCooperation()
                        } else if id == 3 {
                            delegate.captureErrorToCooperation()
                        } else if id == 4 {
                            delegate.captureRegionScreenshotToCooperation()
                        } else {
                            delegate.togglePanel()
                        }
                    }
                    return noErr
                },
                1,
                &eventType,
                selfPtr,
                &hotKeyHandlerRef
            )
        }

        let modifiers = UInt32(cmdKey | shiftKey)
        let toggleID = EventHotKeyID(signature: OSType(0x47434D50), id: 1) // 'GCMP'
        RegisterEventHotKey(UInt32(kVK_ANSI_G), modifiers, toggleID, GetApplicationEventTarget(), 0, &hotKeyToggleRef)

        let quoteID = EventHotKeyID(signature: OSType(0x47434D50), id: 2)
        RegisterEventHotKey(UInt32(kVK_ANSI_R), modifiers, quoteID, GetApplicationEventTarget(), 0, &hotKeyQuoteRef)

        let errorID = EventHotKeyID(signature: OSType(0x47434D50), id: 3)
        RegisterEventHotKey(UInt32(kVK_ANSI_E), modifiers, errorID, GetApplicationEventTarget(), 0, &hotKeyErrorRef)

        let shotID = EventHotKeyID(signature: OSType(0x47434D50), id: 4)
        RegisterEventHotKey(UInt32(kVK_ANSI_S), modifiers, shotID, GetApplicationEventTarget(), 0, &hotKeyShotRef)
    }

    @objc func captureErrorToCooperation() {
        let pb = NSPasteboard.general
        let savedClipboard = snapshotPasteboard(pb)
        let trusted = AXIsProcessTrusted()

        if trusted {
            postKeyPress(keyCode: CGKeyCode(kVK_ANSI_C), flags: .maskCommand)
        }

        let delay: TimeInterval = trusted ? 0.18 : 0.02
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            let rawText = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            // Restore original clipboard cleanly after grabbing selection
            if trusted && !savedClipboard.isEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                    self.restorePasteboard(pb, snapshot: savedClipboard)
                }
            }
            self.showPanel()
            guard !rawText.isEmpty else { return }
            if let data = try? JSONSerialization.data(withJSONObject: ["text": rawText]),
               let jsonStr = String(data: data, encoding: .utf8) {
                let js = "window.__injectErrorToQueue && window.__injectErrorToQueue(\(jsonStr).text);"
                self.webView?.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    @objc func captureRegionScreenshotToCooperation() {
        let tmpFile = NSTemporaryDirectory() + "chouchoupaw-shot-\(Int(Date().timeIntervalSince1970)).png"
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
            proc.arguments = ["-i", "-x", tmpFile]
            do {
                try proc.run()
                proc.waitUntilExit()
            } catch {
                return
            }
            guard proc.terminationStatus == 0,
                  let imgData = try? Data(contentsOf: URL(fileURLWithPath: tmpFile)),
                  !imgData.isEmpty else {
                try? FileManager.default.removeItem(atPath: tmpFile)
                return
            }
            try? FileManager.default.removeItem(atPath: tmpFile)
            let b64 = imgData.base64EncodedString()
            let fileName = "region-\(Int(Date().timeIntervalSince1970) % 100000).png"
            DispatchQueue.main.async {
                guard let self else { return }
                self.showPanel()
                if let data = try? JSONSerialization.data(withJSONObject: ["b64": b64, "name": fileName]),
                   let jsonStr = String(data: data, encoding: .utf8) {
                    let js = "window.__injectScreenshotBase64 && window.__injectScreenshotBase64(\(jsonStr).b64, \(jsonStr).name);"
                    self.webView?.evaluateJavaScript(js, completionHandler: nil)
                }
            }
        }
    }

    @objc func quoteSelectionToCooperation() {
        let pb = NSPasteboard.general
        let prevChangeCount = pb.changeCount
        let trusted = AXIsProcessTrusted()

        if trusted {
            postKeyPress(keyCode: CGKeyCode(kVK_ANSI_C), flags: .maskCommand)
        }

        let delay: TimeInterval = trusted ? 0.16 : 0.02
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            let rawText = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let copiedFresh = pb.changeCount != prevChangeCount
            self.logPaste("quoteSelection trusted=\(trusted) copiedFresh=\(copiedFresh) len=\(rawText.count)")
            guard !rawText.isEmpty else {
                self.showPanel()
                return
            }
            let quotedLines = rawText
                .components(separatedBy: .newlines)
                .map { "> \($0)" }
                .joined(separator: "\n") + "\n\n"

            self.showPanel()
            if let data = try? JSONSerialization.data(withJSONObject: ["text": quotedLines]),
               let jsonStr = String(data: data, encoding: .utf8) {
                let js = "window.__injectQuoteToQueue && window.__injectQuoteToQueue(\(jsonStr).text);"
                self.webView?.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    @objc func toggleReplyNotify() {
        replyNotifyEnabled.toggle()
        UserDefaults.standard.set(replyNotifyEnabled, forKey: "replyNotifyEnabled")
        notifyMenuItem.state = replyNotifyEnabled ? .on : .off
    }

    func rescheduleMonitorTimer(interval: TimeInterval) {
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.isTerminatingApp else { return }
            if abs(self.monitorIntervalSec - interval) < 0.05 && self.monitorTimer != nil { return }
            self.monitorIntervalSec = interval
            self.monitorTimer?.invalidate()
            self.monitorTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { [weak self] _ in
                self?.pollGeminiReplyCompletion()
            }
        }
    }

    func startReplyCompletionMonitor() {
        monitorTimer?.invalidate()
        // Pre-warm sidebar AX button cache once shortly after launch so first click is ~2ms
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 1.0) { [weak self] in
            guard let self, AXIsProcessTrusted(),
                  let geminiApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first else { return }
            let appEl = AXUIElementCreateApplication(geminiApp.processIdentifier)
            let (focused, all) = self.getGeminiWindows(appEl)
            if let win = focused ?? all.first {
                _ = self.collectVisibleSidebarConversationButtons(win)
            }
        }
        monitorIntervalSec = 5.5
        monitorTimer = Timer.scheduledTimer(withTimeInterval: monitorIntervalSec, repeats: true) { [weak self] _ in
            self?.pollGeminiReplyCompletion()
        }
        quotaPassiveTimer?.invalidate()
        quotaPassiveTimer = Timer.scheduledTimer(withTimeInterval: 60.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.monitorQueue.async {
                self.maybePassiveReadGeminiQuota()
            }
        }
        // Early boot passive quota reads (5s + 32s retry in case Gemini.app starts slightly after login)
        for bootDelay in [5.0, 32.0] {
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + bootDelay) { [weak self] in
                guard let self, !self.isTerminatingApp else { return }
                self.monitorQueue.async {
                    self.maybePassiveReadGeminiQuota()
                }
            }
        }
    }

    private static let persistedTurnsDefaultsKey = "longSessionTurnRecordsV1"
    private static let persistedActiveKeyDefaultsKey = "longSessionActiveBucketKey"
    private static let persistedActiveTitleDefaultsKey = "longSessionActiveBucketTitle"
    private static let persistedTurnsTTLSeconds: TimeInterval = 7 * 24 * 3600
    private static let persistedTurnsMaxEntries = 80

    func loadPersistedSessionTurnCounts() {
        let now = Date().timeIntervalSince1970
        let raw = UserDefaults.standard.dictionary(forKey: Self.persistedTurnsDefaultsKey) as? [String: [String: Any]] ?? [:]
        var loadedCounts: [String: Int] = [:]
        var loadedTimes: [String: TimeInterval] = [:]
        var pruned = false
        for (key, entry) in raw {
            let turns = entry["turns"] as? Int ?? 0
            let updatedAt = entry["updatedAt"] as? TimeInterval ?? 0
            if turns <= 0 || (updatedAt > 0 && now - updatedAt > Self.persistedTurnsTTLSeconds) {
                pruned = true
                continue
            }
            loadedCounts[key] = turns
            loadedTimes[key] = updatedAt > 0 ? updatedAt : now
        }
        if loadedCounts.count > Self.persistedTurnsMaxEntries {
            let keepKeys = Set(
                loadedTimes.sorted { $0.value > $1.value }
                    .prefix(Self.persistedTurnsMaxEntries)
                    .map { $0.key }
            )
            loadedCounts = loadedCounts.filter { keepKeys.contains($0.key) }
            loadedTimes = loadedTimes.filter { keepKeys.contains($0.key) }
            pruned = true
        }
        sessionTurnCounts = loadedCounts
        sessionTurnUpdatedAt = loadedTimes
        if let savedKey = UserDefaults.standard.string(forKey: Self.persistedActiveKeyDefaultsKey),
           !savedKey.isEmpty,
           (loadedCounts[savedKey] ?? 0) > 0 {
            activeSessionBucketKey = savedKey
            activeSessionBucketTitle = UserDefaults.standard.string(forKey: Self.persistedActiveTitleDefaultsKey) ?? ""
        }
        if pruned {
            savePersistedSessionTurnCounts()
        }
    }

    func savePersistedSessionTurnCounts() {
        let now = Date().timeIntervalSince1970
        var validKeys: [(String, TimeInterval)] = []
        for (key, count) in sessionTurnCounts where count > 0 {
            let ts = sessionTurnUpdatedAt[key] ?? now
            if now - ts <= Self.persistedTurnsTTLSeconds {
                validKeys.append((key, ts))
            }
        }
        validKeys.sort { $0.1 > $1.1 }
        if validKeys.count > Self.persistedTurnsMaxEntries {
            validKeys = Array(validKeys.prefix(Self.persistedTurnsMaxEntries))
        }
        var records: [String: [String: Any]] = [:]
        var nextCounts: [String: Int] = [:]
        var nextTimes: [String: TimeInterval] = [:]
        for (key, ts) in validKeys {
            if let count = sessionTurnCounts[key], count > 0 {
                nextCounts[key] = count
                nextTimes[key] = ts
                records[key] = ["turns": count, "updatedAt": ts]
            }
        }
        sessionTurnCounts = nextCounts
        sessionTurnUpdatedAt = nextTimes
        UserDefaults.standard.set(records, forKey: Self.persistedTurnsDefaultsKey)
        UserDefaults.standard.set(activeSessionBucketKey, forKey: Self.persistedActiveKeyDefaultsKey)
        UserDefaults.standard.set(activeSessionBucketTitle, forKey: Self.persistedActiveTitleDefaultsKey)
    }

    func pushCurrentSessionTurnSnapshot(evaluateAlert: Bool = false) {
        let key: String
        let title: String
        let turns: Int
        if !activeSessionBucketKey.isEmpty {
            key = activeSessionBucketKey
            title = activeSessionBucketTitle.isEmpty ? "当前会话" : activeSessionBucketTitle
            turns = sessionTurnCounts[key] ?? 0
        } else if pendingGenericTurns > 0 {
            key = "default"
            title = "当前会话"
            turns = pendingGenericTurns
        } else {
            return
        }
        pushLongSessionTurnUpdate(sessionKey: key, sessionTitle: title, turns: turns)
        if evaluateAlert {
            let isMuted = mutedLongSessionBuckets.contains(key) || mutedLongSessionBuckets.contains("default")
            let extraSnooze = snoozedLongSessionExtraTurns[key] ?? snoozedLongSessionExtraTurns["default"] ?? 0
            let effectiveThreshold = max(5, longSessionTurnThreshold) + extraSnooze
            if longSessionRemindEnabled && !isMuted && turns >= effectiveThreshold {
                lastNotifiedLongSessionBucket = key
                lastNotifiedLongSessionTurns = turns
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    self.showAppIconBanner(
                        title: self.tr("长会话省 Token 提醒（已 \(turns) 轮）", "Long Session Tip (\(turns) turns)"),
                        body: self.tr("会话「\(title)」已达 \(effectiveThreshold) 轮，点击打开面板一键压缩交接新开会话", "Chat \"\(title)\" reached \(effectiveThreshold) turns — click to summarize & start a new chat")
                    ) { [weak self] in
                        self?.showPanel()
                    }
                }
            }
        }
    }

    func pushLongSessionTurnUpdate(sessionKey: String, sessionTitle: String, turns: Int) {
        let payload: [String: Any] = [
            "session_key": sessionKey,
            "session_title": sessionTitle,
            "turns": turns,
            "threshold": longSessionTurnThreshold,
        ]
        DispatchQueue.main.async { [weak self] in
            guard let self,
                  let data = try? JSONSerialization.data(withJSONObject: payload),
                  let jsonStr = String(data: data, encoding: .utf8) else { return }
            self.webView?.evaluateJavaScript(
                "window.__onLongSessionTurnUpdate && window.__onLongSessionTurnUpdate(\(jsonStr));",
                completionHandler: nil
            )
        }
    }

    func pollGeminiReplyCompletion() {
        guard !isPollingBusy else { return }
        sidebarCacheLock.lock()
        let userBusy = activeUserActionCount > 0
        sidebarCacheLock.unlock()
        if userBusy { return }
        let isFrontmostGemini = NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.google.GeminiMacOS"
        let replyNotifyOn = replyNotifyEnabled
        isPollingBusy = true
        monitorQueue.async { [weak self] in
            guard let self else { return }
            defer {
                DispatchQueue.main.async { [weak self] in
                    self?.isPollingBusy = false
                }
            }
            guard replyNotifyOn || self.longSessionRemindEnabled else { return }
            // Only skip foreground polling when long-session turn counting is disabled
            if !self.longSessionRemindEnabled && !self.wasGeminiBusy && isFrontmostGemini {
                return
            }
            let fast = self.fastFocusedWindowBusyCheck()
            let running = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first != nil
            let busy = fast.busy
            let title = fast.sessionTitle.trimmingCharacters(in: .whitespacesAndNewlines)
            let isGeneric = self.isGenericSessionTitle(title)

            if !running {
                self.wasGeminiBusy = false
                self.consecutiveIdleChecks = 0
                self.rescheduleMonitorTimer(interval: 5.5)
                return
            }

            // Detect switching from a named session into a fresh generic New Chat window
            if isGeneric && !title.isEmpty && !self.activeSessionBucketKey.isEmpty && !self.wasGeminiBusy && !busy {
                self.activeSessionBucketKey = ""
                self.activeSessionBucketTitle = ""
                self.lastBusySessionTitle = ""
                self.pendingGenericTurns = 0
                self.pushLongSessionTurnUpdate(sessionKey: "", sessionTitle: "新对话", turns: 0)
            }

            // Track active real-session bucket & migrate pending generic turns on first auto-rename
            if !isGeneric && !title.isEmpty {
                let nextKey = fast.sessionKey.isEmpty ? self.makeSessionKey(from: title) : fast.sessionKey
                if nextKey != self.activeSessionBucketKey {
                    let prevWasGeneric = self.activeSessionBucketKey.isEmpty || self.isGenericSessionTitle(self.activeSessionBucketTitle)
                    self.activeSessionBucketKey = nextKey
                    self.activeSessionBucketTitle = title
                    if prevWasGeneric && self.pendingGenericTurns > 0 {
                        let migrated = (self.sessionTurnCounts[nextKey] ?? 0) + self.pendingGenericTurns
                        self.sessionTurnCounts[nextKey] = migrated
                        self.sessionTurnUpdatedAt[nextKey] = Date().timeIntervalSince1970
                        self.pendingGenericTurns = 0
                        self.savePersistedSessionTurnCounts()
                    } else {
                        self.savePersistedSessionTurnCounts()
                    }
                    self.pushLongSessionTurnUpdate(
                        sessionKey: nextKey,
                        sessionTitle: title,
                        turns: self.sessionTurnCounts[nextKey] ?? 0
                    )
                } else {
                    self.activeSessionBucketTitle = title
                }
            }

            if busy {
                self.wasGeminiBusy = true
                self.consecutiveIdleChecks = 0
                if !isGeneric && !title.isEmpty {
                    self.lastBusySessionTitle = title
                }
                self.rescheduleMonitorTimer(interval: 1.8)
                return
            }

            if self.wasGeminiBusy {
                self.consecutiveIdleChecks += 1
                // Require 2 consecutive idle checks (~3.6s) to debounce multi-tool calls in one turn
                if self.consecutiveIdleChecks >= 2 {
                    let finishedTitle = (!isGeneric && !title.isEmpty)
                        ? title
                        : (!self.lastBusySessionTitle.isEmpty ? self.lastBusySessionTitle : "当前会话")
                    let finishedKey = (!isGeneric && !fast.sessionKey.isEmpty)
                        ? fast.sessionKey
                        : (!self.activeSessionBucketKey.isEmpty ? self.activeSessionBucketKey : self.makeSessionKey(from: finishedTitle))
                    self.wasGeminiBusy = false
                    self.consecutiveIdleChecks = 0
                    self.pendingQuotaRefreshAfterReply = true
                    self.rescheduleMonitorTimer(interval: 5.5)

                    // Increment per-session turn counter
                    let updatedTurns: Int
                    if self.isGenericSessionTitle(finishedTitle) {
                        self.pendingGenericTurns += 1
                        updatedTurns = self.pendingGenericTurns
                    } else {
                        let base = (self.sessionTurnCounts[finishedKey] ?? 0) + self.pendingGenericTurns
                        self.pendingGenericTurns = 0
                        updatedTurns = base + 1
                        self.sessionTurnCounts[finishedKey] = updatedTurns
                        self.sessionTurnUpdatedAt[finishedKey] = Date().timeIntervalSince1970
                        self.activeSessionBucketKey = finishedKey
                        self.activeSessionBucketTitle = finishedTitle
                        self.savePersistedSessionTurnCounts()
                    }
                    self.pushLongSessionTurnUpdate(
                        sessionKey: finishedKey,
                        sessionTitle: finishedTitle,
                        turns: updatedTurns
                    )

                    let isMuted = self.mutedLongSessionBuckets.contains(finishedKey) || self.mutedLongSessionBuckets.contains("default")
                    let extraSnooze = self.snoozedLongSessionExtraTurns[finishedKey] ?? self.snoozedLongSessionExtraTurns["default"] ?? 0
                    let effectiveThreshold = max(5, self.longSessionTurnThreshold) + extraSnooze
                    let shouldNotifyLongSession = self.longSessionRemindEnabled
                        && !isMuted
                        && updatedTurns >= effectiveThreshold
                        && (self.lastNotifiedLongSessionBucket != finishedKey || updatedTurns >= self.lastNotifiedLongSessionTurns + 5)
                    if shouldNotifyLongSession {
                        self.lastNotifiedLongSessionBucket = finishedKey
                        self.lastNotifiedLongSessionTurns = updatedTurns
                    }

                    DispatchQueue.main.async {
                        let frontId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
                        if self.replyNotifyEnabled && (!self.replyNotifySkipFrontmost || frontId != "com.google.GeminiMacOS") {
                            self.postReplyCompleteNotification(sessionTitle: finishedTitle)
                        }
                        if shouldNotifyLongSession {
                            self.showAppIconBanner(
                                title: self.tr("长会话省 Token 提醒（已 \(updatedTurns) 轮）", "Long Session Tip (\(updatedTurns) turns)"),
                                body: self.tr("会话「\(finishedTitle)」已达 \(effectiveThreshold) 轮，点击打开面板一键压缩交接新开会话", "Chat \"\(finishedTitle)\" reached \(effectiveThreshold) turns — click to summarize & start a new chat")
                            ) { [weak self] in
                                self?.showPanel()
                            }
                        }
                    }
                }
            }
        }
    }

    func activateGeminiApp() {
        let geminiBundleId = "com.google.GeminiMacOS"
        if let geminiApp = NSRunningApplication.runningApplications(withBundleIdentifier: geminiBundleId).first {
            if #available(macOS 14.0, *) {
                NSApp.yieldActivation(to: geminiApp)
                geminiApp.activate()
            } else {
                geminiApp.activate(options: [.activateIgnoringOtherApps])
            }
        } else {
            let openCfg = NSWorkspace.OpenConfiguration()
            openCfg.activates = true
            NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: "/Applications/Gemini.app"), configuration: openCfg, completionHandler: nil)
        }
    }

    @objc func hudBannerClicked() {
        let action = hudBannerAction
        dismissAppIconBanner()
        action?()
    }

    func dismissAppIconBanner() {
        hudBannerTimer?.invalidate()
        hudBannerTimer = nil
        hudBannerPanel?.orderOut(nil)
        hudBannerPanel = nil
        hudBannerAction = nil
    }

    /// Native macOS floating notification banner using our own App Icon (never falls back to Script Editor white scroll icon).
    func showAppIconBanner(title: String, body: String, onClick: @escaping () -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.dismissAppIconBanner()
            let width: CGFloat = 340
            let height: CGFloat = 76
            let screen = NSScreen.main ?? NSScreen.screens.first
            let vf = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
            let frame = NSRect(x: vf.maxX - width - 16, y: vf.maxY - height - 16, width: width, height: height)

            let banner = NSPanel(
                contentRect: frame,
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            banner.level = .statusBar
            banner.collectionBehavior = [.canJoinAllSpaces, .transient, .ignoresCycle]
            banner.isOpaque = false
            banner.backgroundColor = .clear
            banner.hasShadow = true

            let effectView = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: width, height: height))
            effectView.material = .hudWindow
            effectView.state = .active
            effectView.wantsLayer = true
            effectView.layer?.cornerRadius = 14
            effectView.layer?.masksToBounds = true
            effectView.layer?.borderWidth = 0.8
            effectView.layer?.borderColor = NSColor.separatorColor.withAlphaComponent(0.35).cgColor

            let iconView = NSImageView(frame: NSRect(x: 14, y: 16, width: 44, height: 44))
            iconView.image = NSApp.applicationIconImage
            iconView.imageScaling = .scaleProportionallyUpOrDown
            effectView.addSubview(iconView)

            let titleField = NSTextField(labelWithString: title)
            titleField.frame = NSRect(x: 68, y: 42, width: width - 82, height: 20)
            titleField.font = NSFont.systemFont(ofSize: 13.5, weight: .semibold)
            titleField.lineBreakMode = .byTruncatingTail
            effectView.addSubview(titleField)

            let bodyField = NSTextField(labelWithString: body)
            bodyField.frame = NSRect(x: 68, y: 14, width: width - 82, height: 26)
            bodyField.font = NSFont.systemFont(ofSize: 12, weight: .regular)
            bodyField.textColor = .secondaryLabelColor
            bodyField.lineBreakMode = .byTruncatingTail
            bodyField.maximumNumberOfLines = 2
            effectView.addSubview(bodyField)

            let clickBtn = NSButton(frame: NSRect(x: 0, y: 0, width: width, height: height))
            clickBtn.title = ""
            clickBtn.isBordered = false
            clickBtn.isTransparent = true
            clickBtn.target = self
            clickBtn.action = #selector(self.hudBannerClicked)
            effectView.addSubview(clickBtn)

            banner.contentView = effectView
            banner.alphaValue = 0
            banner.orderFrontRegardless()
            self.hudBannerPanel = banner
            self.hudBannerAction = onClick

            self.playGentleNotificationSound()
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.18
                banner.animator().alphaValue = 1.0
            }
            self.hudBannerTimer = Timer.scheduledTimer(withTimeInterval: 4.5, repeats: false) { [weak self] _ in
                self?.dismissAppIconBanner()
            }
        }
    }

    private func playGentleNotificationSound() {
        DispatchQueue.main.async {
            if let s = NSSound(named: NSSound.Name("Tink")) ?? NSSound(named: NSSound.Name("Pop")) {
                s.volume = 0.22
                s.play()
            }
        }
    }

    func postReplyCompleteNotification(sessionTitle: String) {
        let titleText = tr("Gemini 回复已完成", "Gemini Reply Finished")
        let safeBody = tr("会话「\(sessionTitle)」已生成完毕，点击返回查看", "Chat \"\(sessionTitle)\" is ready — click to view")
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { [weak self] settings in
            guard let self else { return }
            let canUseUN = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            if canUseUN {
                let content = UNMutableNotificationContent()
                content.title = titleText
                content.body = safeBody
                content.sound = nil
                let req = UNNotificationRequest(identifier: "gemini_reply_\(UUID().uuidString)", content: content, trigger: nil)
                center.add(req, withCompletionHandler: nil)
                self.playGentleNotificationSound()
            } else {
                // Use our own native App-Icon floating banner instead of osascript (Script Editor scroll icon)
                self.showAppIconBanner(title: titleText, body: safeBody) { [weak self] in
                    self?.activateGeminiApp()
                }
            }
            self.logPaste("replyCompleteNotify session=\(sessionTitle) unAuthorized=\(canUseUN)")
        }
    }

    func postLowQuotaNotification(title: String, body: String) {
        let safeTitle = title.isEmpty ? tr("额度预警", "Quota Alert") : title
        let safeBody = body.isEmpty ? tr("检测到有模型额度低于预警阈值，请及时切换池或账号。", "A model pool dropped below your alert threshold.") : body
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { [weak self] settings in
            guard let self else { return }
            let canUseUN = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            if canUseUN {
                let content = UNMutableNotificationContent()
                content.title = safeTitle
                content.body = safeBody
                content.sound = nil
                let req = UNNotificationRequest(identifier: "quota_alert_\(UUID().uuidString)", content: content, trigger: nil)
                center.add(req, withCompletionHandler: nil)
                self.playGentleNotificationSound()
            } else {
                self.showAppIconBanner(title: safeTitle, body: safeBody) { [weak self] in
                    self?.showPanel()
                }
            }
            self.logPaste("lowQuotaNotify title=\(safeTitle) unAuthorized=\(canUseUN)")
        }
    }

    // MARK: - UNUserNotificationCenterDelegate
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if #available(macOS 11.0, *) {
            completionHandler([.banner])
        } else {
            completionHandler([.alert])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.notification.request.identifier
        DispatchQueue.main.async { [weak self] in
            if id.hasPrefix("quota_alert_") {
                self?.showPanel()
            } else {
                self?.activateGeminiApp()
            }
        }
        completionHandler()
    }

    @objc func openMainWindowAction() {
        statusPopover?.performClose(nil)
        showPanel()
    }

    @objc func openAppSettingsAction() {
        statusPopover?.performClose(nil)
        showPanel()
        let js = "window.__openCooperationSettings && window.__openCooperationSettings();"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    @objc func relaunchAppAction() {
        statusPopover?.performClose(nil)
        let bundlePath = Bundle.main.bundlePath
        if bundlePath.hasSuffix(".app") {
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/bin/sh")
            task.arguments = ["-c", "sleep 0.4 && open -n \"$1\"", "--", bundlePath]
            try? task.run()
            NSApp.terminate(nil)
        } else {
            restartEmbeddedServerAction()
        }
    }

    func collectNativeAppPrefsPayload() -> [String: Any] {
        return [
            "ok": true,
            "isPinnedOnTop": isPinnedOnTop,
            "globalHotKeysEnabled": globalHotKeysEnabled,
            "showDockIcon": showDockIcon,
            "launchAtLogin": isLaunchAtLoginEnabled(),
            "axTrusted": AXIsProcessTrusted(),
            "appVersion": appShortVersion(),
            "serverMode": serverMode,
            "serverStatusText": serverStatusText,
            "hasEmbeddedServer": hasEmbeddedServerRuntime(),
        ]
    }

    @objc func statusItemClicked(_ sender: NSStatusBarButton) {
        if let event = NSApp.currentEvent, event.type == .rightMouseUp {
            statusPopover?.performClose(nil)
            statusItem.menu = buildContextMenu()
            statusItem.button?.performClick(nil)
            statusItem.menu = nil
        } else {
            toggleStatusPopover(sender)
        }
    }

    func toggleStatusPopover(_ sender: NSStatusBarButton) {
        if statusPopover == nil {
            setupStatusPopover()
        }
        guard let pop = statusPopover else {
            togglePanel()
            return
        }
        if pop.isShown {
            pop.performClose(sender)
        } else {
            statusPopoverVC?.refreshData(forceProbeRemoteHosts: false)
            pop.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
            pop.contentViewController?.view.window?.makeKey()
        }
    }

    @objc func togglePanel() {
        if panel.isVisible && panel.isKeyWindow {
            panel.orderOut(nil)
        } else if panel.isVisible {
            NSApp.activate(ignoringOtherApps: true)
            panel.makeKeyAndOrderFront(nil)
        } else {
            showPanel()
        }
    }

    func notifyWebPanelWake(reason: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.isTerminatingApp, self.serverReadyLoaded else { return }
            let now = CFAbsoluteTimeGetCurrent()
            if reason != "system_wake" && reason != "startup" && (now - self.lastPanelWakeNotifyTime) < 1.5 { return }
            self.lastPanelWakeNotifyTime = now
            let safeReason = reason.replacingOccurrences(of: "\"", with: "")
            let js = "window.__gcOnPanelWake && window.__gcOnPanelWake(\"\(safeReason)\");"
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
            self.monitorQueue.async { [weak self] in
                self?.pushCurrentSessionTurnSnapshot(evaluateAlert: false)
            }
        }
    }

    func isCooperationActivelyFocused() -> Bool {
        guard let p = panel else { return false }
        return NSApp.isActive && p.isVisible && (p.isKeyWindow || NSApp.keyWindow === p)
    }

    /// Safely restore focus after a temporary AX switch to another app (e.g. Gemini/Muse/WorkBuddy):
    /// - Never pop ChouChouPaw to front unless it was actively key/frontmost before the switch.
    /// - Never steal focus if the user already manually switched to another unrelated app mid-operation.
    func restoreFocusAfterTemporarySwitch(
        wasCoopFocused: Bool,
        previousApp: NSRunningApplication?,
        temporaryTargetBundleIds: Set<String>
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let currentFrontId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
            if !currentFrontId.isEmpty && !temporaryTargetBundleIds.contains(currentFrontId) {
                return
            }
            if wasCoopFocused {
                if let p = self.panel, p.isVisible {
                    self.showPanel()
                }
            } else if let prev = previousApp,
                      !prev.isTerminated,
                      let prevId = prev.bundleIdentifier,
                      !temporaryTargetBundleIds.contains(prevId),
                      prevId != Bundle.main.bundleIdentifier {
                prev.activate(options: [.activateIgnoringOtherApps])
                // Retry once after AppKit finishes closing/minimizing the temporary settings sheet
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
                    let nowFront = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
                    if !prev.isTerminated && temporaryTargetBundleIds.contains(nowFront) {
                        prev.activate(options: [.activateIgnoringOtherApps])
                    }
                }
            }
        }
    }

    func showPanel() {
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        notifyWebPanelWake(reason: "panel_show")
    }

    func applyWindowPinBehavior() {
        panel.isFloatingPanel = isPinnedOnTop
        panel.level = isPinnedOnTop ? .floating : .normal
        panel.collectionBehavior = isPinnedOnTop
            ? [.canJoinAllSpaces, .fullScreenAuxiliary]
            : []
        pinMenuItem?.state = isPinnedOnTop ? .on : .off
    }

    @objc func togglePinOnTop() {
        isPinnedOnTop.toggle()
        UserDefaults.standard.set(isPinnedOnTop, forKey: "isPinnedOnTop")
        applyWindowPinBehavior()
    }

    @objc func reloadWebView() {
        didFallbackToMainPort = false
        cooperationURL = makeCooperationURL()
        if !serverReadyLoaded {
            bootstrapServerAndLoadUI()
        } else {
            webView.load(URLRequest(url: cooperationURL))
        }
    }

    @objc func openInBrowser() {
        NSWorkspace.shared.open(cooperationURL)
    }

}
