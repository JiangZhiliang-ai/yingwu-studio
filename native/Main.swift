import AppKit
import WebKit

private let title = "映物"
private let manager = FileManager.default

private struct Run {
    let source: String
    let screenshot: URL
    let size: NSSize
    let home: URL

    static func parse() -> Run? {
        let a = CommandLine.arguments
        guard a.dropFirst().first == "--qa" else { return nil }
        guard a.count == 7, let w = Int(a[4]), let h = Int(a[5]),
              (200...5000).contains(w), (200...4000).contains(h), a[6].hasPrefix("/"),
              let js = try? String(contentsOfFile: a[2], encoding: .utf8) else {
            FileHandle.standardError.write(Data("Usage: Studio --qa script.js snapshot.png width height /path/to/qa-data\n".utf8))
            exit(2)
        }
        return Run(source: js, screenshot: URL(fileURLWithPath: a[3]), size: NSSize(width: w, height: h),
                   home: URL(fileURLWithPath: a[6], isDirectory: true))
    }
}

private func json(_ object: Any) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed, .sortedKeys]),
          let string = String(data: data, encoding: .utf8) else { return "null" }
    return string
}

@MainActor
private final class Studio: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
    let root = Bundle.main.bundleURL.deletingLastPathComponent().resolvingSymlinksInPath()
    let test: Run?
    var window: NSWindow!
    var webView: WKWebView!
    var bridge: Bridge?
    var ranTest = false
    var askingToQuit = false
    var quitConfirmed = false
    var entry: URL!
    var staged: URL!
    init(_ test: Run?) { self.test = test }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let configured = ProcessInfo.processInfo.environment["STUDIO_HOME"]
        let directory = configured.flatMap { $0.hasPrefix("/") ? URL(fileURLWithPath: $0) : nil }
        let personal = manager.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/映物/个人资料", isDirectory: true)
        let home = (test?.home ?? directory ?? personal).standardizedFileURL
        guard test == nil || ![root.appendingPathComponent("data"), personal].contains(where: { $0.resolvingSymlinksInPath().path == home.resolvingSymlinksInPath().path }) else {
            fail("测试必须使用单独的工作目录。")
        }
        let config = WKWebViewConfiguration()
        let bridge = Bridge(home: home, test: test != nil)
        self.bridge = bridge
        var scope = root
        do {
            let page = root.appendingPathComponent("web/index.html")
            let service = root.appendingPathComponent("src/server.mjs")
            guard manager.isReadableFile(atPath: page.path), manager.isReadableFile(atPath: service.path) else {
                fail("请在项目目录中启动产出汇总，保留同目录下的 web、src 和素材文件。")
            }
            try manager.createDirectory(at: home, withIntermediateDirectories: true)
            entry = page
            if !home.resolvingSymlinksInPath().path.hasPrefix(root.path + "/") {
                // WKWebView grants one read root. Stage public assets beside an
                // external data directory instead of granting access to all of /.
                scope = home
                staged = home.appendingPathComponent(".studio-view-" + UUID().uuidString)
                try manager.createDirectory(at: staged, withIntermediateDirectories: false)
                for folder in ["web", "media/scenes", "assets"] {
                    let source = root.appendingPathComponent(folder)
                    guard manager.fileExists(atPath: source.path) else { continue }
                    let target = staged.appendingPathComponent(folder)
                    try manager.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try manager.copyItem(at: source, to: target)
                }
                entry = staged.appendingPathComponent("web/index.html")
            }
            try bridge.install(config, root: root)
        } catch { fail("无法启动工作台。\n" + error.localizedDescription) }
        let area = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1456, height: 916)
        let size = test?.size ?? NSSize(width: min(1600, max(1080, area.width - 24)),
                                       height: min(1020, max(696, area.height - 64)))
        let content = NSRect(origin: .zero, size: size)
        let mask: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        window = NSWindow(contentRect: content, styleMask: test == nil ? mask : [.borderless],
                          backing: .buffered, defer: false)
        bridge.window = window
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.title = title + " · 创作工作台"
        window.backgroundColor = .black
        window.appearance = NSAppearance(named: .darkAqua)
        if test == nil {
            window.contentMinSize = NSSize(width: 1080, height: 696)
            window.center()
            menu()
        } else {
            window.hasShadow = false
            window.ignoresMouseEvents = true
            window.alphaValue = 0
            window.isExcludedFromWindowsMenu = true
            window.sharingType = .none
            window.setFrame(content, display: false)
        }
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        webView = WKWebView(frame: content, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.autoresizingMask = [.width, .height]
        webView.allowsBackForwardNavigationGestures = false
        window.contentView = webView
        if test == nil {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        } else {
            window.orderFrontRegardless()
            DispatchQueue.main.asyncAfter(deadline: .now() + 360) { self.fail("QA timeout after 360 s") }
        }
        webView.loadFileURL(entry, allowingReadAccessTo: scope)
    }

    private func cleanup() {
        bridge?.stop()
        if let staged { try? manager.removeItem(at: staged) }
    }

    private func fail(_ text: String) -> Never {
        cleanup()
        FileHandle.standardError.write(Data((text + "\n").utf8))
        if test == nil {
            let alert = NSAlert()
            alert.messageText = title
            alert.informativeText = text
            alert.runModal()
        }
        exit(1)
    }

    // A normal window close and Cmd-Q must give the editor the same opportunity
    // to finish saving or ask about unsaved drafts before the worker shuts down.
    private func finishClose(approved: Bool) {
        askingToQuit = false
        guard approved else { return }
        quitConfirmed = true
        NSApp.terminate(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard test == nil else { return true }
        if !askingToQuit { NSApp.terminate(nil) }
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard test == nil, webView != nil, !webView.isLoading else { return .terminateNow }
        if quitConfirmed { return .terminateNow }
        if askingToQuit { return .terminateCancel }
        askingToQuit = true
        let close = """
            if (typeof window.studioBeforeClose !== 'function') return true;
            return (await window.studioBeforeClose()) !== false;
        """
        webView.callAsyncJavaScript(close, arguments: [:], in: nil, in: .page) { [self] result in
            switch result {
            case .success(let value):
                finishClose(approved: value as? Bool == true)
            case .failure:
                let alert = NSAlert()
                alert.messageText = "未能确认编辑内容已保存"
                alert.informativeText = "继续退出可能丢失最近的修改。"
                alert.addButton(withTitle: "留在工作台")
                alert.addButton(withTitle: "退出")
                alert.beginSheetModal(for: window) { [self] answer in
                    finishClose(approved: answer == .alertSecondButtonReturn)
                }
            }
        }
        // AppKit's deferred-termination modal loop can starve WKWebView IPC.
        // Keep the normal run loop active during the prompt and retry if approved.
        return .terminateCancel
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { cleanup() }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        let ok = url?.isFileURL == true && url?.standardizedFileURL.path == entry.path && action.targetFrame?.isMainFrame == true
        decisionHandler(ok ? .allow : .cancel)
    }

    func webView(_ view: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail("页面加载失败。\n" + error.localizedDescription) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail("页面意外退出，请重新打开映物。")
    }

    func webView(_ v: WKWebView, didFinish nav: WKNavigation!) {
        guard let test, !ranTest else { return }
        ranTest = true
        let body = """
        await document.fonts.ready;
        await Promise.allSettled(Array.from(document.images).map(img => img.decode()));
        await new Promise(r=>setTimeout(r,180));
        return await (async()=>{
        \(test.source)
        })();
        """
        v.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .failure(let error): self.fail("QA JS failed: \((error as NSError).userInfo)")
            case .success(let value):
                let output = value as? String ?? json(value)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
                    let cfg = WKSnapshotConfiguration()
                    cfg.afterScreenUpdates = true
                    cfg.rect = v.bounds
                    v.takeSnapshot(with: cfg) { image, error in
                        guard let image, let png = self.png(image, size: test.size) else {
                            self.fail("Snapshot failed: \(String(describing: error))")
                        }
                        do { try png.write(to: test.screenshot, options: .atomic) }
                        catch { self.fail("PNG failed: \(error)") }
                        FileHandle.standardOutput.write(Data((output + "\n").utf8))
                        self.cleanup()
                        exit(0)
                    }
                }
            }
        }
    }
    func png(_ image: NSImage, size: NSSize) -> Data? {
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
            let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        image.draw(in: NSRect(origin: .zero, size: size))
        NSGraphicsContext.restoreGraphicsState()
        return bitmap.representation(using: .png, properties: [:])
    }

    func menu() {
        let menu = NSMenu()
        func group(_ label: String) -> NSMenu {
            let sub = NSMenu(title: label)
            menu.addItem(withTitle: label, action: nil, keyEquivalent: "").submenu = sub
            return sub
        }
        let app = group(title)
        app.addItem(withTitle: "关于" + title, action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏" + title, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出" + title, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = group("编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let win = group("窗口")
        win.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        let fs = win.addItem(withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fs.keyEquivalentModifierMask = [.command, .control]
        win.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = win
        NSApp.mainMenu = menu
    }

    func webView(_ v: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        guard test == nil else { completionHandler(); return }
        let panel = NSAlert()
        panel.messageText = message
        panel.addButton(withTitle: "好")
        panel.beginSheetModal(for: window) { _ in completionHandler() }
    }
    func webView(_ v: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        guard test == nil else { completionHandler(true); return }
        let panel = NSAlert()
        panel.messageText = message
        panel.addButton(withTitle: "确定")
        panel.addButton(withTitle: "取消")
        panel.beginSheetModal(for: window) { result in completionHandler(result == .alertFirstButtonReturn) }
    }
}
@main
private enum Main {
    @MainActor static func main() {
        let test = Run.parse()
        let app = NSApplication.shared
        let studio = Studio(test)
        app.setActivationPolicy(test == nil ? .regular : .accessory)
        app.delegate = studio
        withExtendedLifetime(studio) { app.run() }
    }
}
