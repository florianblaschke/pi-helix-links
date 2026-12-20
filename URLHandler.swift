import AppKit

// The URL contains only a socket ID and an opaque token. Pi decides which file
// to open; web pages cannot turn a URL into an arbitrary command or file path.
final class URLHandler: NSObject, NSApplicationDelegate {
    private var commandClick: TimeInterval?

    func observe(_ event: NSEvent) {
        commandClick = nil
        guard event.type == .leftMouseDown,
              event.modifierFlags.contains(.command),
              NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.superlogical.rex"
        else { return }
        commandClick = event.timestamp
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let click = commandClick else { return }
        commandClick = nil
        guard ProcessInfo.processInfo.systemUptime - click < 1 else { return }
        for url in urls {
            guard url.absoluteString.range(
                of: #"\Api-helix://open/[A-Za-z0-9]{6}/[a-f0-9]{48}\z"#,
                options: .regularExpression
            ) != nil else { continue }
            let parts = url.pathComponents
            let client = Process()
            client.executableURL = URL(fileURLWithPath: "/usr/bin/nc")
            client.arguments = ["-w", "2", "-U", "/tmp/pi-hx-\(parts[1])/click.sock"]
            let input = Pipe()
            client.standardInput = input
            client.standardOutput = FileHandle.nullDevice
            client.standardError = FileHandle.nullDevice
            // Queue the tiny payload before nc starts so an expired socket cannot race the write.
            try? input.fileHandleForWriting.write(contentsOf: Data((parts[2] + "\n").utf8))
            try? input.fileHandleForWriting.close()
            try? client.run()
            return
        }
    }
}

let app = NSApplication.shared
let handler = URLHandler()
app.delegate = handler
app.setActivationPolicy(.prohibited)
let monitor = NSEvent.addGlobalMonitorForEvents(
    matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown],
    handler: handler.observe
)
app.run()
