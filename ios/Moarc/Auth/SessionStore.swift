import Foundation

/// 현재 로그인 세션을 보관하고 갱신한다.
///
/// - "이 기기에서 로그인 유지"를 선택한 경우에만 키체인(ThisDeviceOnly)에 저장한다. 그렇지 않으면 메모리에만 둔다.
/// - 갱신 토큰은 한 번만 쓸 수 있으므로 동시에 여러 갱신이 나가지 않게 하나의 작업으로 합친다.
/// - 로그인 수명(비활동 30분·최대 8시간)은 앱이 아니라 DB 가 판정한다. 여기서는 토큰만 관리한다.
actor SessionStore {
    private static let service = "com.moarc.erp.auth-session"
    private static let account = "current"
    private static let rememberKey = "moarc.auth.remember"

    private let client: AuthClient
    private var current: AuthSession?
    private var remember = false
    private var refreshTask: Task<AuthSession, Error>?
    private var generation = 0

    init(client: AuthClient) {
        self.client = client
    }

    /// 앱 시작 시 저장된 세션을 읽는다. 로그인 유지를 선택하지 않았다면 남은 항목을 지운다.
    func restore() -> AuthSession? {
        remember = UserDefaults.standard.bool(forKey: Self.rememberKey)
        guard remember else {
            Keychain.delete(service: Self.service)
            return nil
        }
        let stored: Data?
        do {
            stored = try Keychain.read(service: Self.service, account: Self.account)
        } catch {
            // 기기가 잠겨 있는 등 일시적으로 읽지 못한 경우다. 저장된 세션을 지우지 않고 이번에만 로그인 화면으로 보낸다.
            return nil
        }
        guard let data = stored, let session = try? JSONDecoder().decode(AuthSession.self, from: data) else {
            Keychain.delete(service: Self.service)
            return nil
        }
        current = session
        return session
    }

    var session: AuthSession? { current }
    var remembersLogin: Bool { remember }

    func set(_ session: AuthSession, remember: Bool) {
        generation += 1
        refreshTask?.cancel()
        refreshTask = nil
        current = session
        self.remember = remember
        UserDefaults.standard.set(remember, forKey: Self.rememberKey)
        persist()
    }

    /// 같은 사용자 세션을 새 토큰으로 교체한다(MFA 승격·갱신).
    func replace(with session: AuthSession) {
        guard current?.user.id == session.user.id else { return }
        current = session
        persist()
    }

    /// 만료가 가까우면 갱신한 뒤 유효한 세션을 돌려준다.
    func validSession() async throws -> AuthSession {
        guard let session = current else { throw AppError.unauthenticated }
        if !session.expires(within: 60) { return session }
        if let refreshTask { return try await refreshTask.value }
        let expectedGeneration = generation
        let task = Task { [client] in try await client.refresh(session.refreshToken) }
        refreshTask = task
        defer { refreshTask = nil }
        do {
            let refreshed = try await task.value
            // 갱신 중에 로그아웃·다른 계정 로그인이 있었다면 결과를 버린다.
            guard expectedGeneration == generation, refreshed.user.id == session.user.id else { throw AppError.unauthenticated }
            current = refreshed
            persist()
            return refreshed
        } catch let error as AuthAPIError where error.invalidatesSession {
            clear()
            throw AppError.unauthenticated
        }
    }

    /// 로컬 세션을 지우고, 가능하면 서버 세션도 종료한다.
    func signOut() async {
        let token = current?.accessToken
        clear()
        if let token { await client.signOut(accessToken: token) }
    }

    func clear() {
        generation += 1
        refreshTask?.cancel()
        refreshTask = nil
        current = nil
        Keychain.delete(service: Self.service)
    }

    private func persist() {
        guard remember, let session = current, let data = try? JSONEncoder().encode(session) else {
            Keychain.delete(service: Self.service)
            return
        }
        try? Keychain.save(data, service: Self.service, account: Self.account)
    }
}
