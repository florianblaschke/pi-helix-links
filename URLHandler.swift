import AppKit

// The URL contains only a socket ID and an opaque token. Pi decides which file
// to open; web pages cannot turn a URL into an arbitrary command or file path.
final class URLHandler: NSObject, NSApplicationDelegate {
    func application(_ application: NSApplication, open urls: [URL]) {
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
        }
    }
}

let app = NSApplication.shared
let handler = URLHandler()
app.delegate = handler
app.setActivationPolicy(.prohibited)
app.run()
