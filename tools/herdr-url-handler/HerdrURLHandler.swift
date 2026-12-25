import AppKit
import Foundation

final class HerdrURLHandlerDelegate: NSObject, NSApplicationDelegate {
    private let workQueue = DispatchQueue(label: "dev.codexy.herdr-url-handler.dispatch", qos: .userInitiated)
    private var inFlight = 0
    private var exitTimer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) {
        if inFlight == 0 {
            scheduleExit(after: 3.0)
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard !urls.isEmpty else { return }
        exitTimer?.invalidate()
        exitTimer = nil
        for url in urls {
            inFlight += 1
            let raw = url.absoluteString
            workQueue.async { [weak self] in
                self?.runDispatch(urlString: raw)
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    self.inFlight = max(0, self.inFlight - 1)
                    if self.inFlight == 0 {
                        self.scheduleExit(after: 1.5)
                    }
                }
            }
        }
    }

    private func scheduleExit(after seconds: TimeInterval) {
        exitTimer?.invalidate()
        exitTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            guard let self = self, self.inFlight == 0 else { return }
            NSApp.terminate(nil)
        }
    }

    private func findPython() -> String? {
        let fm = FileManager.default
        var candidates: [String] = []
        if let envPython = ProcessInfo.processInfo.environment["HERDR_PYTHON"], !envPython.isEmpty {
            candidates.append(envPython)
        }
        if let plistPython = Bundle.main.object(forInfoDictionaryKey: "HerdrPythonExecutable") as? String,
           !plistPython.isEmpty {
            candidates.append(plistPython)
        }
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/python3",
            "/usr/local/bin/python3",
            "/usr/bin/python3",
        ])
        for path in candidates {
            if fm.isExecutableFile(atPath: path) {
                return path
            }
        }
        return nil
    }

    private func runDispatch(urlString: String) {
        guard let pythonPath = findPython() else {
            fputs("herdr-url-handler: python3 executable not found\n", stderr)
            return
        }
        guard let dispatchURL = Bundle.main.url(forResource: "dispatch", withExtension: "py") else {
            fputs("herdr-url-handler: bundled dispatch.py not found\n", stderr)
            return
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: pythonPath)
        process.arguments = ["-I", dispatchURL.path, "--", urlString]
        do {
            try process.run()
            process.waitUntilExit()
        } catch {
            fputs("herdr-url-handler: failed to launch python3: \(error)\n", stderr)
        }
    }
}

let app = NSApplication.shared
let delegate = HerdrURLHandlerDelegate()
app.delegate = delegate
app.run()
