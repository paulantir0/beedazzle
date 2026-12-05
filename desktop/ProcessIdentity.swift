import Foundation
import Darwin

/// Kernel process identity also works for Java/SDL programs started by a launcher.
/// NSRunningApplication.launchDate is unavailable outside LaunchServices.
struct ProcessIdentity: Equatable {
    let pid: pid_t
    let executable: String
    let startedAt: Int64

    static func read(_ pid: pid_t) throws -> ProcessIdentity {
        guard pid > 0 else { throw failure("Invalid process ID.") }
        let before = try startTime(pid)
        // PROC_PIDPATHINFO_MAXSIZE is the SDK macro (4 * MAXPATHLEN), which
        // Swift's importer does not expose as a constant.
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
        guard length > 0 else { throw failure("Cannot read the selected process executable: \(String(cString: strerror(errno))).") }
        let executable = URL(fileURLWithPath: String(cString: buffer)).resolvingSymlinksInPath().path
        let after = try startTime(pid)
        guard before == after else { throw failure("The selected process restarted while being identified. Select it again.") }
        return ProcessIdentity(pid: pid, executable: executable, startedAt: before)
    }

    static func startTime(_ pid: pid_t) throws -> Int64 {
        guard pid > 0 else { throw failure("Invalid process ID.") }
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        let received = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size)
        guard received == size, info.pbi_pid == UInt32(pid), info.pbi_start_tvsec > 0 else {
            throw failure("Cannot read the selected process start time: \(String(cString: strerror(errno))).")
        }
        return Int64(info.pbi_start_tvsec) * 1000 + Int64(info.pbi_start_tvusec) / 1000
    }

    private static func failure(_ message: String) -> NSError {
        NSError(domain: "BeeDazzle.ProcessIdentity", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
