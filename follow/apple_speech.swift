// Mic Plot Tools - script follow: macOS speech recognition for follow/engines.py (Apple engine).
// stdin: frames of [1 byte kind][4 bytes length, little endian][data]
//   kind "A": 16 kHz mono 16-bit audio    kind "H": JSON list of phrases to expect (names, rare words)
// stdout: one JSON object per line: {"text": "...", "final": true/false} or {"error": "...", "fatal": true}
import Foundation
import Speech
import AVFoundation

setvbuf(stdout, nil, _IOLBF, 0)
var childPid: pid_t = 0

// the helper never outlives whoever started it: if its parent goes away, it stops (checked twice a second)
if ProcessInfo.processInfo.environment["MICPLOT_SPEECH_CHILD"] != nil {
    let parent = getppid()
    Thread.detachNewThread { while true { if getppid() != parent { exit(0) }; Thread.sleep(forTimeInterval: 0.5) } }
}

// macOS asks the "responsible" app (Terminal, or whatever started the Mic Plot app) for speech permission, and
// stops the helper if that app never said why it needs it. So the helper restarts itself as its own responsible
// process: the permission prompt then names this helper (its Info.plist is built into it).
if ProcessInfo.processInfo.environment["MICPLOT_SPEECH_CHILD"] == nil {
    typealias Disclaim = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
    var attr: posix_spawnattr_t? = nil
    posix_spawnattr_init(&attr)
    if let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") {
        _ = unsafeBitCast(sym, to: Disclaim.self)(&attr, 1)
    }
    var env = ProcessInfo.processInfo.environment
    env["MICPLOT_SPEECH_CHILD"] = "1"
    let envp = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
    let argv = CommandLine.arguments.map { strdup($0) } + [nil]
    var pid: pid_t = 0
    let path = CommandLine.arguments[0].hasPrefix("/") ? CommandLine.arguments[0] : FileManager.default.currentDirectoryPath + "/" + CommandLine.arguments[0]
    if posix_spawn(&pid, path, nil, &attr, argv, envp) == 0 {
        // stopping this process stops the helper too
        childPid = pid
        for sig in [SIGTERM, SIGINT, SIGHUP] { signal(sig) { s in if childPid > 0 { kill(childPid, SIGTERM) }; exit(0) } }
        var status: Int32 = 0
        waitpid(pid, &status, 0)
        exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 1)
    }
}
func say(_ o: [String: Any]) {
    if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { print(s) }
}

let onDevice = !CommandLine.arguments.contains("--any")
let sem = DispatchSemaphore(value: 0)
var authorized = false
SFSpeechRecognizer.requestAuthorization { st in authorized = (st == .authorized); sem.signal() }
sem.wait()
guard authorized else {
    say(["error": "Speech recognition isn't allowed. System Settings > Privacy & Security > Speech Recognition: allow Terminal (or the app that started this).", "fatal": true])
    exit(1)
}
guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), rec.isAvailable else {
    say(["error": "Speech recognition isn't available on this Mac", "fatal": true]); exit(1)
}
if onDevice && !rec.supportsOnDeviceRecognition {
    say(["error": "On-device speech isn't available (download it in System Settings > Keyboard > Dictation), using Apple's servers is off", "fatal": true]); exit(1)
}
let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
let lock = NSLock()
var phrases: [String] = []
var request: SFSpeechAudioBufferRecognitionRequest? = nil
var task: SFSpeechRecognitionTask? = nil
var started = Date()

func newRequest() {
    lock.lock(); defer { lock.unlock() }
    request?.endAudio()
    let r = SFSpeechAudioBufferRecognitionRequest()
    r.shouldReportPartialResults = true
    r.requiresOnDeviceRecognition = onDevice
    r.contextualStrings = phrases
    r.taskHint = .dictation
    if #available(macOS 13.0, *) { r.addsPunctuation = false }
    request = r
    started = Date()
    task = rec.recognitionTask(with: r) { result, error in
        if let result = result {
            say(["text": result.bestTranscription.formattedString, "final": result.isFinal])
            if result.isFinal { DispatchQueue.global().async { newRequest() } }
        } else if let error = error {
            let ns = error as NSError
            if ns.code != 216 && ns.code != 1110 && ns.code != 301 { say(["error": error.localizedDescription]) }   // 1110 = no speech
            DispatchQueue.global().async { newRequest() }
        }
    }
}
newRequest()

func readExactly(_ n: Int) -> Data? {
    var d = Data()
    while d.count < n {
        let chunk = FileHandle.standardInput.readData(ofLength: n - d.count)
        if chunk.isEmpty { return nil }
        d.append(chunk)
    }
    return d
}

DispatchQueue.global().async {
    while true {
        guard let head = readExactly(5) else { break }
        let kind = head[0]
        let len = Int(head[1]) | Int(head[2]) << 8 | Int(head[3]) << 16 | Int(head[4]) << 24
        guard let body = readExactly(len) else { break }
        if kind == UInt8(ascii: "H") {
            if let list = try? JSONSerialization.jsonObject(with: body) as? [String] { lock.lock(); phrases = list; lock.unlock() }
        } else if kind == UInt8(ascii: "A") {
            let n = len / 2
            guard let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)) else { continue }
            buf.frameLength = AVAudioFrameCount(n)
            body.withUnsafeBytes { (p: UnsafeRawBufferPointer) in
                let s = p.bindMemory(to: Int16.self)
                for i in 0..<n { buf.floatChannelData![0][i] = Float(Int16(littleEndian: s[i])) / 32768.0 }
            }
            lock.lock(); let r = request; lock.unlock()
            r?.append(buf)
            if ProcessInfo.processInfo.environment["MICPLOT_SPEECH_DEBUG"] != nil { FileHandle.standardError.write("frame \(n)\n".data(using: .utf8)!) }
            // a request can only run so long; start a fresh one now and then (also picks up new phrases)
            if Date().timeIntervalSince(started) > 45 { newRequest() }
        }
    }
    lock.lock(); request?.endAudio(); lock.unlock()
    Thread.sleep(forTimeInterval: 1.5)
    exit(0)
}
RunLoop.main.run()
