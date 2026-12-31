import AppKit
import WebKit
import UniformTypeIdentifiers

private typealias Packet = [String: Any]
private typealias Reply = (Packet) -> Void

private func failure(_ code: String, _ message: String) -> Packet {
    ["ok": false, "error": ["code": code, "message": message]]
}

private func success(_ result: Any) -> Packet {
    ["ok": true, "result": result]
}

// Keep the Node process private to this window: no network listener, no shell.
// A single serial writer preserves ordering; response IDs support parallel calls.
@MainActor
private final class Worker {
    private let process = Process()
    private let inbound = Pipe()
    private let outbound = Pipe()
    private let writer = DispatchQueue(label: "studio.worker.write")
    private var nextID = 0
    private var pending: [Int: Reply] = [:]
    private var online = false
    private var processGroup: pid_t?

    func start(root: URL, home: URL) throws {
        process.currentDirectoryURL = root
        let nodes = ["/usr/local/bin/node", "/opt/homebrew/bin/node", NSHomeDirectory() + "/.local/bin/node"]
        let node = nodes.first { FileManager.default.isExecutableFile(atPath: $0) } ?? nodes[0]
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [root.appendingPathComponent("src/server.mjs").path]
        var environment = ProcessInfo.processInfo.environment
        environment["STUDIO_HOME"] = home.path
        let path = environment["PATH"] ?? "/usr/bin:/bin"
        environment["PATH"] = [root.appendingPathComponent("bin").path,
            NSHomeDirectory() + "/.local/bin", "/usr/local/bin", "/opt/homebrew/bin", path].joined(separator: ":")
        process.environment = environment
        process.standardInput = inbound
        process.standardOutput = outbound
        process.standardError = FileHandle.standardError
        try process.run()
        let pid = process.processIdentifier
        if pid > 1, getpgid(pid) == pid, pid != getpgrp() { processGroup = pid }
        online = true
        let handle = outbound.fileHandleForReading
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var buffer = Data()
            while true {
                let part = handle.availableData
                if part.isEmpty { break }
                buffer.append(part)
                while let i = buffer.firstIndex(of: 10) {
                    let line = buffer[buffer.startIndex..<i]
                    buffer.removeSubrange(...i)
                    if line.isEmpty { continue }
                    let obj = try? JSONSerialization.jsonObject(with: line)
                    DispatchQueue.main.async { [weak self] in self?.receive(obj as? Packet) }
                }
            }
            DispatchQueue.main.async { [weak self] in
                self?.disconnected("本地处理服务已结束，请重新打开应用。")
            }
        }
    }

    func send(method: String, params: Packet, reply: @escaping Reply) {
        guard online, process.isRunning else {
            reply(failure("OFFLINE", "本地处理服务未运行，请重新打开应用。"))
            return
        }
        nextID += 1
        let id = nextID
        let packet: Packet = ["id": id, "method": method, "params": params]
        guard JSONSerialization.isValidJSONObject(packet),
              var bytes = try? JSONSerialization.data(withJSONObject: packet) else {
            reply(failure("INVALID_PARAMS", "请求参数无法转换为 JSON。"))
            return
        }
        bytes.append(10)
        pending[id] = reply
        let input = inbound.fileHandleForWriting
        let line = bytes
        writer.async { [weak self] in
            do { try input.write(contentsOf: line) }
            catch {
                DispatchQueue.main.async { [weak self] in
                    self?.disconnected("本地处理服务连接中断，请重新打开应用。")
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 600) { [weak self] in
            self?.pending.removeValue(forKey: id)?(failure("TIMEOUT", "本次请求超时，请先检查任务状态。"))
        }
    }

    private func receive(_ packet: Packet?) {
        guard let packet, let id = packet["id"] as? Int, packet["ok"] is Bool else {
            disconnected("本地处理服务返回内容无效。")
            return
        }
        pending.removeValue(forKey: id)?(packet)
    }

    private func disconnected(_ message: String) {
        online = false
        let replies = pending
        pending.removeAll()
        for reply in replies.values { reply(failure("OFFLINE", message)) }
    }

    func stop() {
        guard process.isRunning || processGroup != nil else { return }
        disconnected("工作窗口已关闭。")
        try? inbound.fileHandleForWriting.close()
        // Let the worker flush records and release locks before falling back to TERM.
        let limit = Date().addingTimeInterval(1.2)
        while process.isRunning && Date() < limit { Thread.sleep(forTimeInterval: 0.02) }
        if let group = processGroup {
            if kill(-group, SIGTERM) == 0 {
                let deadline = Date().addingTimeInterval(0.6)
                while Date() < deadline && kill(-group, 0) == 0 { Thread.sleep(forTimeInterval: 0.02) }
                if kill(-group, 0) == 0 { kill(-group, SIGKILL) }
            }
            processGroup = nil
        } else if process.isRunning { process.terminate() }
    }
}

@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var window: NSWindow?
    let home: URL
    private let worker = Worker()
    private let test: Bool
    private var choosing = false
    private var pickedFile: String?
    private var pickedOrder: String?

    init(home: URL, test: Bool) {
        self.home = home
        self.test = test
    }

    func install(_ config: WKWebViewConfiguration, root: URL) throws {
        try worker.start(root: root, home: home)
        let controller = config.userContentController
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "studio")
        let script = """
        window.__QA = \(test);
        window.rpc = async function(method, params = {}) {
            const result = await window.webkit.messageHandlers.studio.postMessage({method, params})
            if (!result.ok) {
                const exception = new Error(result.error?.message || '本地操作失败')
                Object.assign(exception, result.error)
                throw exception
            }
            return result.result
        }
        """
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func stop() { worker.stop() }

    func userContentController(_ controller: WKUserContentController,
            didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let reply: Reply = { replyHandler($0, nil) }
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let body = message.body as? Packet, let method = body["method"] as? String,
              let params = body["params"] as? Packet else {
            reply(failure("INVALID_REQUEST", "请在工作台内执行有效操作。"))
            return
        }
        switch method {
        case "native.pick": choose(reply: reply)
        case "native.pickOrder": choose(order: true, reply: reply)
        case "native.copy":
            guard let text = params["text"] as? String, text.count<=10000 else {reply(failure("INVALID","文本太长"));return}
            if !test { NSPasteboard.general.clearContents();NSPasteboard.general.setString(text,forType:.string) }
            reply(success(true))
        case "native.open", "native.reveal":
            reply(access(path: params["path"] as? String, open: method == "native.open"))
        default:
            if method.hasPrefix("native.") { reply(failure("UNKNOWN_METHOD", "未支持这个本机操作。")); return }
            if method == "batchPreview", !test {
                guard let path = params["file"] as? String, path == pickedOrder else {
                    reply(failure("NOT_PICKED", "请重新选择批量订单。"))
                    return
                }
                pickedOrder = nil
            }
            if (method == "create" || method == "addAsset"), let file = params["file"], !test {
                guard let path = file as? String, path == pickedFile else {
                    reply(failure("NOT_PICKED", "请重新选择需要导入的商品图片。"))
                    return
                }
                pickedFile = nil
            }
            worker.send(method: method, params: params, reply: reply)
        }
    }

    private func choose(order: Bool = false, reply: @escaping Reply) {
        if test { reply(success(NSNull())); return }
        guard !choosing, let window else { reply(failure("BUSY", "已有待选择的图片。")); return }
        choosing = true
        let panel = NSOpenPanel()
        if order {
            pickedOrder = nil
            panel.allowedContentTypes = [UTType.json, UTType(filenameExtension: "xlsx")].compactMap { $0 }
        } else {
            panel.allowedContentTypes = [.jpeg, .png, .webP]
        }
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = false
        panel.prompt = order ? "预览订单" : "选择商品图片"
        panel.beginSheetModal(for: window) { [weak self] result in
            self?.choosing = false
            if result == .OK, let path = panel.url?.resolvingSymlinksInPath().path {
                if order { self?.pickedOrder = path } else { self?.pickedFile = path }
                reply(success(path))
            }
            else { reply(success(NSNull())) }
        }
    }

    private func access(path: String?, open: Bool) -> Packet {
        guard let path, path.hasPrefix("/"), !path.contains("\0") else {
            return failure("BAD_PATH", "需要提供本机文件路径。")
        }
        let url = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
        let root = home.resolvingSymlinksInPath().standardizedFileURL
        guard url.path == root.path || url.path.hasPrefix(root.path + "/") else {
            return failure("OUTSIDE_WORKSPACE", "只能查看当前工作目录内的文件。")
        }
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isDirectoryKey]) else {
            return failure("NOT_FOUND", "文件不存在，请刷新工作台。")
        }
        if open {
            guard values.isRegularFile == true,
                  ["png", "jpg", "jpeg", "mp4", "txt", "json"].contains(url.pathExtension.lowercased()) else {
                return failure("UNSUPPORTED", "只能打开 PNG、JPEG、MP4、TXT 或 JSON。")
            }
            if !test && !NSWorkspace.shared.open(url) { return failure("OPEN_FAILED", "未找到可打开该文件的应用。") }
        } else if !test {
            NSWorkspace.shared.activateFileViewerSelecting([url])
        }
        return success(true)
    }
}
