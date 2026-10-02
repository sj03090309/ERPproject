import Foundation
import Observation

/// `security_session_touch` 응답 (lib/security/session.ts sessionTouchSchema)
struct SessionTouch: Sendable, Equatable {
    let active: Bool
    let serverNow: Date?
    let idleExpiresAt: Date?
    let absoluteExpiresAt: Date?

    init?(data: Data) {
        guard let value = try? JSONValue.parse(data), let active = value["active"]?.boolValue else { return nil }
        self.active = active
        guard active else { serverNow = nil; idleExpiresAt = nil; absoluteExpiresAt = nil; return }
        guard let now = value["serverNow"]?.stringValue.flatMap(Timestamp.parse),
              let idle = value["idleExpiresAt"]?.stringValue.flatMap(Timestamp.parse),
              let absolute = value["absoluteExpiresAt"]?.stringValue.flatMap(Timestamp.parse) else { return nil }
        serverNow = now
        idleExpiresAt = idle
        absoluteExpiresAt = absolute
    }
}

/// 로그인 수명 경고와 활동 신호. 판정 권한은 DB 에 있다 (components/session-guard.tsx 와 같은 동작).
///
/// - 사용자 활동(터치)이 있으면 최대 1분에 한 번 서버에 활동을 알린다.
/// - 만료 2분 전부터 경고를 띄우고, 만료 시각이 지나면 이 기기의 세션을 지운다.
/// - 네트워크 실패는 만료로 판단하지 않는다. DB 가 만료된 접근을 계속 거부한다.
@MainActor
@Observable
final class SessionGuard {
    static let activityThrottle: TimeInterval = 60
    static let warningWindow: TimeInterval = 120

    private(set) var expiresAt: Date?
    private(set) var warning = false
    @ObservationIgnored var onExpired: (@MainActor () async -> Void)?

    @ObservationIgnored private let auth: AuthClient?
    @ObservationIgnored private let sessions: SessionStore?
    @ObservationIgnored private var lastTouch: Date = .distantPast
    @ObservationIgnored private var touching = false
    @ObservationIgnored private var running = false
    @ObservationIgnored private var ticker: Task<Void, Never>?

    init(auth: AuthClient?, sessions: SessionStore?) {
        self.auth = auth
        self.sessions = sessions
    }

    func start() {
        guard !running else { return }
        running = true
        Task { await touch(force: true) }
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                await self?.check()
            }
        }
    }

    func stop() {
        running = false
        ticker?.cancel()
        ticker = nil
        expiresAt = nil
        warning = false
        lastTouch = .distantPast
    }

    /// 화면 터치 등 사용자 활동
    func activity() {
        guard running else { return }
        Task { await touch(force: false) }
    }

    /// 앱이 다시 활성화됐을 때: 남은 시간을 즉시 다시 확인한다.
    func resumed() {
        guard running else { return }
        Task {
            await check()
            await touch(force: true)
        }
    }

    func extend() async { await touch(force: true) }

    private func check() async {
        guard running, let expiresAt else { return }
        let remaining = expiresAt.timeIntervalSinceNow
        if remaining <= 0 {
            await expire()
        } else {
            warning = remaining <= Self.warningWindow
        }
    }

    private func touch(force: Bool) async {
        guard running, !touching, let auth, let sessions else { return }
        let now = Date()
        if !force, now.timeIntervalSince(lastTouch) < Self.activityThrottle { return }
        lastTouch = now
        touching = true
        defer { touching = false }
        let data: Data
        do {
            let session = try await sessions.validSession()
            data = try await auth.rpc("security_session_touch", accessToken: session.accessToken)
        } catch AppError.unauthenticated {
            await expire(); return
        } catch {
            return // 연결 실패는 만료 판단이 아니다. 다음 활동 때 다시 시도한다.
        }
        guard running else { return }
        guard let result = SessionTouch(data: data), result.active,
              let serverNow = result.serverNow, let idle = result.idleExpiresAt, let absolute = result.absoluteExpiresAt else {
            await expire(); return
        }
        // 기기 시계가 틀려도 서버 기준 남은 시간을 쓴다.
        let offset = Date().timeIntervalSince(serverNow)
        expiresAt = min(idle, absolute).addingTimeInterval(offset)
        lastTouch = Date()
        warning = false
    }

    private func expire() async {
        guard running else { return }
        stop()
        await onExpired?()
    }
}
