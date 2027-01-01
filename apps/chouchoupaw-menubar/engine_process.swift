import ApplicationServices
import Carbon
import CFNetwork
import Cocoa
import CryptoKit
import ServiceManagement
import UserNotifications
import WebKit
#if SPARKLE_ENABLED
import Sparkle
#endif

// Embedded Node engine process hosting.
// Split from main.swift (pure move; private -> internal for cross-file access).

extension AppDelegate {

    /// Discover a usable system Node.js >= 22.5 binary (ignoring any bundled Contents/MacOS/node).
    func resolveSystemNodeBinaryURL() -> URL? {
        let fm = FileManager.default
        var candidates: [String] = []
        let env = ProcessInfo.processInfo.environment
        if let custom = env["COOPERATION_NODE_BIN"], !custom.isEmpty { candidates.append(custom) }
        if let custom2 = env["MAC_MCP_NODE_BIN"], !custom2.isEmpty { candidates.append(custom2) }
        let nvmDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".nvm/versions/node").path
        if let entries = try? fm.contentsOfDirectory(atPath: nvmDir) {
            let sorted = entries.filter { $0.hasPrefix("v") }.sorted(by: >)
            for ver in sorted {
                candidates.append("\(nvmDir)/\(ver)/bin/node")
            }
        }
        candidates.append(contentsOf: [
            // Apple Silicon Homebrew, then Intel Homebrew (/usr/local)
            "/opt/homebrew/opt/node@22/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/local/opt/node@22/bin/node",
            "/usr/local/bin/node",
        ])
        for path in candidates where fm.isExecutableFile(atPath: path) {
            let check = Process()
            check.executableURL = URL(fileURLWithPath: path)
            check.arguments = ["-p", "process.versions.node"]
            let pipe = Pipe()
            check.standardOutput = pipe
            check.standardError = FileHandle.nullDevice
            if (try? check.run()) != nil {
                check.waitUntilExit()
                if check.terminationStatus == 0 {
                    let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
                        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    let parts = out.split(separator: ".").compactMap { Int($0) }
                    if parts.count >= 2 && (parts[0] > 22 || (parts[0] == 22 && parts[1] >= 5)) {
                        return URL(fileURLWithPath: path)
                    }
                }
            }
        }
        return nil
    }

    func detectNodeSupportsSystemCA(nodeURL: URL) -> Bool {
        let check = Process()
        check.executableURL = nodeURL
        check.arguments = ["-p", "process.versions.node"]
        let pipe = Pipe()
        check.standardOutput = pipe
        check.standardError = FileHandle.nullDevice
        guard (try? check.run()) != nil else { return false }
        check.waitUntilExit()
        guard check.terminationStatus == 0 else { return false }
        let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let parts = out.split(separator: ".").compactMap { Int($0) }
        guard parts.count >= 2 else { return false }
        return parts[0] > 22 || (parts[0] == 22 && parts[1] >= 15)
    }

    func resolveNodeBinaryURL() -> URL? {
        if didResolveNodeBinary {
            return cachedNodeBinaryURL
        }
        let fm = FileManager.default
        let bundled = embeddedNodeURL()
        if fm.isExecutableFile(atPath: bundled.path) {
            cachedNodeBinaryURL = bundled
            cachedNodeSupportsSystemCA = detectNodeSupportsSystemCA(nodeURL: bundled)
            didResolveNodeBinary = true
            return bundled
        }
        // Lite build fallback: automatically discover system Node.js >= 22.5 (nvm / Homebrew / /usr/local)
        let found = resolveSystemNodeBinaryURL()
        didResolveNodeBinary = true
        cachedNodeBinaryURL = found
        cachedNodeSupportsSystemCA = found.map { detectNodeSupportsSystemCA(nodeURL: $0) } ?? false
        return found
    }

    func hasEmbeddedServerRuntime() -> Bool {
        let fm = FileManager.default
        return resolveNodeBinaryURL() != nil &&
               fm.fileExists(atPath: embeddedServerEntryURL().path)
    }

    func userDataDirectoryURL() -> URL {
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".chouchoupaw", isDirectory: true)
    }

    func appServerLogURL() -> URL {
        return userDataDirectoryURL().appendingPathComponent("logs/app-server.log")
    }

    func systemCABundleURL() -> URL {
        return userDataDirectoryURL().appendingPathComponent("system-ca.pem")
    }

    /// Export macOS System + login Keychain certificates to ~/.chouchoupaw/system-ca.pem
    /// (called off the main thread) so Node.js trusts corporate/proxy root CAs via NODE_EXTRA_CA_CERTS.
    func prepareSystemCABundleIfNeeded(force: Bool = false) {
        let fm = FileManager.default
        let caURL = systemCABundleURL()
        if !force,
           let attrs = try? fm.attributesOfItem(atPath: caURL.path),
           let size = (attrs[.size] as? NSNumber)?.intValue, size > 0,
           let modDate = attrs[.modificationDate] as? Date,
           Date().timeIntervalSince(modDate) < 12 * 3600 {
            return
        }
        ensureUserDataSetup()
        var keychains = ["/Library/Keychains/System.keychain"]
        let loginKC = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Keychains/login.keychain-db").path
        if fm.fileExists(atPath: loginKC) {
            keychains.append(loginKC)
        }
        var combined = ""
        for kc in keychains {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
            p.arguments = ["find-certificate", "-a", "-p", kc]
            let outPipe = Pipe()
            p.standardOutput = outPipe
            p.standardError = FileHandle.nullDevice
            if (try? p.run()) != nil {
                let data = outPipe.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                if let text = String(data: data, encoding: .utf8),
                   text.contains("-----BEGIN CERTIFICATE-----") {
                    combined.append(text)
                    if !combined.hasSuffix("\n") { combined.append("\n") }
                }
            }
        }
        guard combined.contains("-----BEGIN CERTIFICATE-----") else { return }
        try? combined.write(to: caURL, atomically: true, encoding: .utf8)
        try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: caURL.path)
    }

    func ensureUserDataSetup() {
        let fm = FileManager.default
        let dataDir = userDataDirectoryURL()
        let logsDir = dataDir.appendingPathComponent("logs", isDirectory: true)
        try? fm.createDirectory(at: logsDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let userEnv = dataDir.appendingPathComponent(".env")
        let exampleEnv = embeddedServerRootURL().appendingPathComponent(".env.example")
        if !fm.fileExists(atPath: userEnv.path), fm.fileExists(atPath: exampleEnv.path) {
            try? fm.copyItem(at: exampleEnv, to: userEnv)
        }
    }

    func renderBootLoadingHTML(subtitle: String, showRetry: Bool = false) -> String {
        let isDark = (UserDefaults.standard.string(forKey: "cooperationWindowTheme") ?? "light") == "dark"
        let isSong = (UserDefaults.standard.string(forKey: "cooperationWindowStyle") ?? "song") != "ink"
        let bg = isDark ? (isSong ? "#1B1C15" : "#0A0A0A") : "#FFFFFF"
        let fg = isDark ? "#ECE7D8" : "#1F2320"
        let muted = isDark ? "rgba(236,231,216,0.62)" : "rgba(31,35,32,0.58)"
        let accent = isSong ? "#9E7B2F" : "#B83B2A"
        let retryBtn = showRetry
            ? "<button onclick=\"location.href='http://127.0.0.1:3848/cooperation'\" style=\"margin-top:16px;padding:7px 18px;border-radius:8px;border:1px solid \(accent);background:transparent;color:\(fg);font-size:13px;cursor:pointer;\">重新连接</button>"
            : ""
        return """
        <!doctype html>
        <html lang="zh-CN">
        <head><meta charset="utf-8"><title>ChouChouPaw</title></head>
        <body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:\(bg);color:\(fg);font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;-webkit-user-select:none;">
          <div style="width:10px;height:10px;border-radius:50%;background:\(accent);margin-bottom:14px;box-shadow:0 0 12px \(accent);"></div>
          <div style="font-size:15px;font-weight:500;letter-spacing:0.5px;">Gemini 协作</div>
          <div style="margin-top:6px;font-size:12.5px;color:\(muted);">\(subtitle)</div>
          \(retryBtn)
        </body>
        </html>
        """
    }

    func probeHealth(port: Int, completion: @escaping (Bool) -> Void) {
        guard let url = URL(string: "http://127.0.0.1:\(port)/health") else {
            completion(false)
            return
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 0.45)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { _, response, error in
            if error == nil, let http = response as? HTTPURLResponse, http.statusCode == 200 {
                completion(true)
            } else {
                completion(false)
            }
        }.resume()
    }

    /// Terminate any orphaned/stale embedded or hot-server Node processes still holding
    /// our local ports (e.g., after an abrupt quit or shell update), while leaving manual
    /// external developer servers untouched.
    func cleanupStaleEmbeddedServers(ports: [Int]) {
        let myPid = ProcessInfo.processInfo.processIdentifier
        let ownedPid = embeddedServerProcess?.processIdentifier ?? -1
        var candidatePids = Set<Int32>()

        for port in Set(ports) where port > 0 {
            let lsof = Process()
            lsof.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
            lsof.arguments = ["-nP", "-t", "-iTCP:\(port)", "-sTCP:LISTEN"]
            let pipe = Pipe()
            lsof.standardOutput = pipe
            lsof.standardError = FileHandle.nullDevice
            do {
                try lsof.run()
                lsof.waitUntilExit()
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                if let out = String(data: data, encoding: .utf8) {
                    for line in out.split(whereSeparator: \.isNewline) {
                        if let pid = Int32(line.trimmingCharacters(in: .whitespaces)),
                           pid > 1, pid != myPid, pid != ownedPid {
                            candidatePids.insert(pid)
                        }
                    }
                }
            } catch {
                continue
            }
        }

        var stalePids: [Int32] = []
        for pid in candidatePids {
            let ps = Process()
            ps.executableURL = URL(fileURLWithPath: "/bin/ps")
            ps.arguments = ["-p", "\(pid)", "-o", "ppid=,command="]
            let pipe = Pipe()
            ps.standardOutput = pipe
            ps.standardError = FileHandle.nullDevice
            do {
                try ps.run()
                ps.waitUntilExit()
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                let raw = (String(data: data, encoding: .utf8) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                guard !raw.isEmpty else { continue }
                let isBundledOrHot = raw.contains("ChouChouPaw.app/Contents/Resources/server/src/index.js")
                    || raw.contains("ChouChouPaw.app/Contents/Resources/server/src/index.js")
                    || raw.contains("/.chouchoupaw/hot-server/src/index.js")
                guard isBundledOrHot else { continue }

                // Only clean up if orphaned (ppid == 1) or parent is no longer a live ChouChouPaw instance
                let parts = raw.split(maxSplits: 1, whereSeparator: \.isWhitespace)
                let ppid = parts.first.flatMap { Int32($0) } ?? 1
                var ownedByOtherLiveShell = false
                if ppid > 1 && ppid != myPid && kill(ppid, 0) == 0 {
                    let pps = Process()
                    pps.executableURL = URL(fileURLWithPath: "/bin/ps")
                    pps.arguments = ["-p", "\(ppid)", "-o", "comm="]
                    let ppipe = Pipe()
                    pps.standardOutput = ppipe
                    pps.standardError = FileHandle.nullDevice
                    if (try? pps.run()) != nil {
                        pps.waitUntilExit()
                        let pdata = ppipe.fileHandleForReading.readDataToEndOfFile()
                        let pcomm = (String(data: pdata, encoding: .utf8) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        if pcomm.hasSuffix("ChouChouPaw") || pcomm.hasSuffix("ChouChouPaw") {
                            ownedByOtherLiveShell = true
                        }
                    }
                }
                if !ownedByOtherLiveShell {
                    stalePids.append(pid)
                }
            } catch {
                continue
            }
        }

        guard !stalePids.isEmpty else { return }
        for pid in stalePids {
            kill(pid, SIGTERM)
        }
        let deadline = Date().addingTimeInterval(1.5)
        while Date() < deadline {
            let anyAlive = stalePids.contains { kill($0, 0) == 0 }
            if !anyAlive { return }
            Thread.sleep(forTimeInterval: 0.05)
        }
        var forced = false
        for pid in stalePids where kill(pid, 0) == 0 {
            kill(pid, SIGKILL)
            forced = true
        }
        if forced {
            let killDeadline = Date().addingTimeInterval(0.3)
            while Date() < killDeadline {
                let anyAlive = stalePids.contains { kill($0, 0) == 0 }
                if !anyAlive { break }
                Thread.sleep(forTimeInterval: 0.05)
            }
        }
    }

    func bootstrapServerAndLoadUI() {
        let primaryPort = Int(cooperationURL.port ?? 3848)
        let fallbackPort = Int(fallbackCooperationURL.port ?? 3847)

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            self.cleanupStaleEmbeddedServers(ports: [primaryPort, fallbackPort])
            self.probeHealth(port: primaryPort) { [weak self] primaryAlive in
                guard let self else { return }
                if primaryAlive {
                    DispatchQueue.main.async {
                        self.isEmbeddedServerOwned = false
                        self.serverStatusText = "外部服务已连接 (:\(primaryPort))"
                        self.serverReadyLoaded = true
                        self.webView.load(URLRequest(url: self.cooperationURL))
                    }
                    return
                }

                self.probeHealth(port: fallbackPort) { [weak self] fallbackAlive in
                    guard let self else { return }
                    // A live fallback (MCP :3847) may be an older bundled process
                    // without the hot UI; never serve the HUD from it when the
                    // primary cooperation port is down. Start the hot cooperation
                    // server on the primary port instead (cooperation-only when
                    // the MCP port is already taken).
                    let cooperationOnly = fallbackAlive && fallbackPort != primaryPort

                    // Resolve Node binary & system CA bundle off the main thread so launch never freezes the UI
                    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                        guard let self else { return }
                        self.prepareSystemCABundleIfNeeded()
                        let hasRuntime = self.hasEmbeddedServerRuntime()
                        DispatchQueue.main.async {
                            if hasRuntime {
                                self.serverRestartAttempts = 0
                                self.startEmbeddedServer(cooperationOnly: cooperationOnly)
                                self.pollUntilServerReady(attemptsRemaining: 55)
                            } else {
                                self.serverStatusText = "未检测到 Node 22+ 或本地服务 (:\(primaryPort))"
                                self.webView.loadHTMLString(
                                    self.renderBootLoadingHTML(
                                        subtitle: "轻量版需要本机 Node.js ≥ 22.5（如 brew install node@22），或改用 standalone 独立版安装包。",
                                        showRetry: true
                                    ),
                                    baseURL: nil
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    func startEmbeddedServer(cooperationOnly: Bool = false) {
        let resolved = resolveActiveServerRoot()
        guard let nodeURL = resolveNodeBinaryURL(),
              FileManager.default.fileExists(atPath: resolved.entry.path) else { return }
        stopEmbeddedServer()
        ensureUserDataSetup()

        let logURL = appServerLogURL()
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
        let logHandle = try? FileHandle(forWritingTo: logURL)
        logHandle?.seekToEndOfFile()
        embeddedServerLogHandle = logHandle

        let proc = Process()
        proc.executableURL = nodeURL
        proc.currentDirectoryURL = userDataDirectoryURL()

        let entryPath = resolved.entry.path
        if serverMode == "mcp" && !cooperationOnly {
            proc.arguments = [entryPath, "--oauth", "--port", "3847", "--local-port", "3848"]
        } else {
            proc.arguments = [entryPath, "--cooperation-only", "--port", "3848"]
        }

        var env = ProcessInfo.processInfo.environment
        let basePath = env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:\(basePath)"
        env["LANG"] = "en_US.UTF-8"
        env["LC_ALL"] = "en_US.UTF-8"
        env["LC_CTYPE"] = "UTF-8"
        env["CHOUCHOUPAW_ENV_FILE"] = userDataDirectoryURL().appendingPathComponent(".env").path
        env["CHOUCHOUPAW_SHELL_VERSION"] = appShortVersion()
        env["CHOUCHOUPAW_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        if let bundledBuild = Bundle.main.infoDictionary?["GCBundledBuild"] as? String, !bundledBuild.isEmpty {
            env["CHOUCHOUPAW_BUNDLED_BUILD"] = bundledBuild
        }
        env["CHOUCHOUPAW_HOT_ACTIVE"] = resolved.isHot ? "1" : "0"
        if !resolved.hotBuild.isEmpty {
            env["CHOUCHOUPAW_HOT_BUILD"] = resolved.hotBuild
        }
        // Forward macOS System HTTP/HTTPS Proxy (e.g. Clash/Surge without TUN) to Node 22's native fetch()
        // so AI Studio probes, update checks, and news fetchers work cleanly without TUN mode.
        if let proxyDict = CFNetworkCopySystemProxySettings()?.takeRetainedValue() as? [String: Any] {
            var hasProxy = false
            if (proxyDict[kCFNetworkProxiesHTTPEnable as String] as? Int ?? 0) == 1,
               let host = proxyDict[kCFNetworkProxiesHTTPProxy as String] as? String, !host.isEmpty,
               let port = proxyDict[kCFNetworkProxiesHTTPPort as String] as? Int, port > 0 {
                let urlStr = "http://\(host):\(port)"
                if (env["HTTP_PROXY"] ?? "").isEmpty && (env["http_proxy"] ?? "").isEmpty {
                    env["HTTP_PROXY"] = urlStr
                    env["http_proxy"] = urlStr
                }
                hasProxy = true
            }
            if (proxyDict[kCFNetworkProxiesHTTPSEnable as String] as? Int ?? 0) == 1,
               let host = proxyDict[kCFNetworkProxiesHTTPSProxy as String] as? String, !host.isEmpty,
               let port = proxyDict[kCFNetworkProxiesHTTPSPort as String] as? Int, port > 0 {
                let urlStr = "http://\(host):\(port)"
                if (env["HTTPS_PROXY"] ?? "").isEmpty && (env["https_proxy"] ?? "").isEmpty {
                    env["HTTPS_PROXY"] = urlStr
                    env["https_proxy"] = urlStr
                }
                hasProxy = true
            }
            if hasProxy {
                env["NODE_USE_ENV_PROXY"] = "1"
                if (env["NO_PROXY"] ?? "").isEmpty && (env["no_proxy"] ?? "").isEmpty {
                    env["NO_PROXY"] = "127.0.0.1,localhost,::1"
                    env["no_proxy"] = "127.0.0.1,localhost,::1"
                }
            }
        }
        // Trust macOS Keychain corporate/proxy root CAs in Node.js:
        // 1) NODE_EXTRA_CA_CERTS works across all Node 22+ versions using the exported Keychain PEM bundle.
        let caURL = systemCABundleURL()
        if (env["NODE_EXTRA_CA_CERTS"] ?? "").isEmpty,
           let attrs = try? FileManager.default.attributesOfItem(atPath: caURL.path),
           let size = (attrs[.size] as? NSNumber)?.intValue, size > 0 {
            env["NODE_EXTRA_CA_CERTS"] = caURL.path
        } else if !FileManager.default.fileExists(atPath: caURL.path) {
            DispatchQueue.global(qos: .utility).async { [weak self] in
                self?.prepareSystemCABundleIfNeeded()
            }
        }
        // 2) Also enable --use-system-ca when Node >= 22.15 (safely skipped on 22.5–22.14).
        if cachedNodeSupportsSystemCA {
            let existingNodeOpts = (env["NODE_OPTIONS"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !existingNodeOpts.contains("--use-system-ca") {
                env["NODE_OPTIONS"] = existingNodeOpts.isEmpty
                    ? "--use-system-ca"
                    : "\(existingNodeOpts) --use-system-ca"
            }
        }
        proc.environment = env

        if let logHandle {
            proc.standardOutput = logHandle
            proc.standardError = logHandle
        }

        activeServerIsHot = resolved.isHot
        activeServerStartTime = Date().timeIntervalSince1970

        proc.terminationHandler = { [weak self] terminatedProc in
            DispatchQueue.main.async {
                guard let self else { return }
                try? self.embeddedServerLogHandle?.close()
                self.embeddedServerLogHandle = nil
                guard !self.isTerminatingApp, self.embeddedServerProcess === terminatedProc else { return }
                self.embeddedServerProcess = nil
                self.isEmbeddedServerOwned = false
                let code = terminatedProc.terminationStatus
                let uptime = Date().timeIntervalSince1970 - self.activeServerStartTime
                // Auto-rollback if a newly applied hot-server crashes within 6s of boot
                if self.activeServerIsHot && uptime < 6.0 {
                    let marker = self.hotServerRootURL().appendingPathComponent(".boot-failed")
                    try? "exit=\(code) uptime=\(uptime)\n".write(to: marker, atomically: true, encoding: .utf8)
                    self.activeServerIsHot = false
                    self.serverStatusText = "热更新版本启动异常，已自动回退内置版本…"
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                        guard let self, !self.isTerminatingApp else { return }
                        self.startEmbeddedServer()
                        self.pollUntilServerReady(attemptsRemaining: 40)
                    }
                    return
                }
                self.serverStatusText = "内置服务已退出 (code \(code))"
                if self.serverRestartAttempts < 3 {
                    self.serverRestartAttempts += 1
                    self.serverStatusText = "内置服务正在自动恢复 (\(self.serverRestartAttempts)/3)..."
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                        guard let self, !self.isTerminatingApp else { return }
                        self.startEmbeddedServer()
                        self.pollUntilServerReady(attemptsRemaining: 40)
                    }
                }
            }
        }

        do {
            try proc.run()
            embeddedServerProcess = proc
            isEmbeddedServerOwned = true
            let modeLabel = (serverMode == "mcp") ? "协作+MCP :3847/:3848" : "纯协作 :3848"
            serverStatusText = "正在启动内置服务（\(modeLabel)）..."
        } catch {
            serverStatusText = "内置服务启动失败: \(error.localizedDescription)"
            webView.loadHTMLString(
                renderBootLoadingHTML(subtitle: "内置服务启动失败：\(error.localizedDescription)", showRetry: true),
                baseURL: nil
            )
        }
    }

    func stopEmbeddedServer() {
        guard let proc = embeddedServerProcess else { return }
        embeddedServerProcess = nil
        isEmbeddedServerOwned = false
        if proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(1.5)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
                let killDeadline = Date().addingTimeInterval(0.3)
                while proc.isRunning && Date() < killDeadline {
                    Thread.sleep(forTimeInterval: 0.05)
                }
            }
        }
        try? embeddedServerLogHandle?.close()
        embeddedServerLogHandle = nil
    }

    func pollUntilServerReady(attemptsRemaining: Int) {
        let port = Int(cooperationURL.port ?? 3848)
        probeHealth(port: port) { [weak self] ok in
            guard let self else { return }
            DispatchQueue.main.async {
                if ok {
                    let modeLabel = (self.serverMode == "mcp") ? "协作+MCP :3847/:3848" : "纯协作 :3848"
                    self.serverStatusText = self.isEmbeddedServerOwned
                        ? "内置服务运行中（\(modeLabel)）"
                        : "外部服务已连接 (:\(port))"
                    self.serverReadyLoaded = true
                    let req = URLRequest(url: self.cooperationURL, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 15.0)
                    self.webView.load(req)
                } else if attemptsRemaining > 0 && !self.isTerminatingApp {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
                        self?.pollUntilServerReady(attemptsRemaining: attemptsRemaining - 1)
                    }
                } else {
                    self.serverStatusText = "内置服务启动超时 (:\(port))"
                    self.webView.loadHTMLString(
                        self.renderBootLoadingHTML(
                            subtitle: "本地服务启动超时，可点击“查看内置服务日志”排查或重试连接。",
                            showRetry: true
                        ),
                        baseURL: nil
                    )
                }
            }
        }
    }
}
