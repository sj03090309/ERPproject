import Foundation
import Observation

/// 로그인 이후 어떤 화면을 보여줄지 결정한다. app/actions/auth.ts readSessionProfile 과 같은 순서로 판정한다.
@MainActor
@Observable
final class AppModel {
    enum Blocked: Equatable {
        /// 세션은 있으나 권한 확인 RPC 에 연결하지 못함 → 다시 로그인
        case reauthenticate
        /// 플랫폼 관리자 계정: 앱에서는 제공하지 않는다
        case platformAdmin
        case suspended
        /// 가입·기업 등록 미완료 (국세청 진위확인이 필요해 웹에서 진행)
        case onboarding
        /// 종료된 금융기관 기능
        case institution
    }

    enum Phase: Equatable {
        case launching
        case configurationError(String)
        case signedOut
        case mfa
        case blocked(Blocked)
        case ready(SessionProfile)
    }

    private(set) var phase: Phase = .launching
    /// 로그인 화면에 보여 줄 안내 (만료·오류)
    var signInNotice: String?
    /// 로컬 테스트 서버에서만: 추가 인증을 생략한 세션
    private(set) var mfaBypassedForTest = false
    /// 운영자가 올린 서비스 공지(점검·장애·긴급 중지 안내). 닫으면 앱을 다시 켤 때까지 같은 공지는 숨긴다.
    private(set) var serviceNotice: ServiceNotice?
    private var dismissedNoticeID: Int?
    private var noticeCheckedAt: Date?

    let environment: AppEnvironment?
    let sessions: SessionStore?
    let auth: AuthClient?
    let workspace: WorkspaceClient?
    let sessionGuard: SessionGuard

    init(bundle: Bundle = .main) {
        do {
            let environment = try AppEnvironment.load(from: bundle)
            let auth = AuthClient(environment: environment)
            let sessions = SessionStore(client: auth)
            self.environment = environment
            self.auth = auth
            self.sessions = sessions
            self.workspace = WorkspaceClient(environment: environment, sessions: sessions)
            self.sessionGuard = SessionGuard(auth: auth, sessions: sessions)
        } catch {
            self.environment = nil
            self.auth = nil
            self.sessions = nil
            self.workspace = nil
            self.sessionGuard = SessionGuard(auth: nil, sessions: nil)
            phase = .configurationError(AppError.describe(error))
        }
        sessionGuard.onExpired = { [weak self] in
            await self?.signOut(notice: AppError.sessionExpired.errorDescription)
        }
    }

    var profile: SessionProfile? {
        if case .ready(let profile) = phase { return profile }
        return nil
    }

    // MARK: 시작 · 로그인 · 로그아웃

    func start() async {
        guard case .launching = phase, let sessions else { return }
        guard await sessions.restore() != nil else { phase = .signedOut; return }
        await resolve()
    }

    func signIn(email: String, password: String, remember: Bool) async throws {
        guard let auth, let sessions else { throw AppError.network }
        let session = try await auth.signIn(email: email, password: password)
        await sessions.set(session, remember: remember)
        // 서버 세션 등록이 성공해야 업무 자료에 접근할 수 있다 (lib/security/session.ts registerSecuritySession)
        guard await registerSecuritySession() else {
            await sessions.signOut()
            throw AppError.message("로그인 보안 세션을 시작하지 못했습니다. 다시 시도해 주세요.")
        }
        signInNotice = nil
        await resolve()
    }

    func signOut(notice: String? = nil) async {
        sessionGuard.stop()
        // 사용자가 직접 로그아웃한 경우에만 기록한다. 만료된 세션은 서버가 이미 거부한다.
        if notice == nil, case .ready = phase { try? await workspace?.report(.sessionEnded) }
        await sessions?.signOut()
        VaultSession.clearExports()
        mfaBypassedForTest = false
        signInNotice = notice
        phase = .signedOut
    }

    /// MFA 검증 후 승격된 세션으로 다시 판정한다.
    func completeMfa(with session: AuthSession) async {
        await sessions?.replace(with: session)
        await resolve()
    }

    // MARK: 서비스 공지

    /// 앱을 켤 때·다시 앞으로 올 때·화면 판정이 바뀔 때 부른다. 1분 안에는 다시 묻지 않는다(force 제외).
    /// 실패하면 지금 보이는 공지를 그대로 둔다. 공지는 부가 안내라 실패가 다른 화면을 막지 않는다.
    func refreshServiceNotice(force: Bool = false) async {
        guard let auth else { return }
        if !force, let checked = noticeCheckedAt, Date().timeIntervalSince(checked) < 60 { return }
        noticeCheckedAt = Date()
        guard let data = try? await auth.publicRPC("platform_notice") else { return }
        serviceNotice = ServiceNotice.visible(ServiceNotice.parse(data), dismissedID: dismissedNoticeID)
    }

    func dismissServiceNotice() {
        dismissedNoticeID = serviceNotice?.id
        serviceNotice = nil
    }

    // MARK: 판정

    func resolve() async {
        guard let auth, let sessions, let environment else { return }
        let session: AuthSession
        do {
            session = try await sessions.validSession()
            _ = try await auth.user(accessToken: session.accessToken)
        } catch AppError.network {
            // 연결 실패는 만료 판단이 아니다. 저장된 세션을 유지하고 재시도를 안내한다.
            signInNotice = AppError.network.errorDescription
            phase = .blocked(.reauthenticate)
            return
        } catch {
            await sessions.clear()
            phase = .signedOut
            return
        }

        struct Access: Decodable { let provisioned: Bool; let suspended: Bool; let sessionRevoked: Bool? }
        guard let accessData = try? await auth.rpc("security_session", accessToken: session.accessToken),
              let access = try? JSONDecoder.server.decode(Access.self, from: accessData) else {
            phase = .blocked(.reauthenticate); return
        }
        if access.sessionRevoked == true {
            await signOut(notice: AppError.sessionExpired.errorDescription); return
        }

        let aal = session.claims?.aal ?? "aal1"
        let testAal1 = aal == "aal1" && environment.allowsTestMfaBypass
        guard aal == "aal2" || testAal1 else { phase = .mfa; return }

        // 운영자 경계 확인 실패는 고객 온보딩으로 넘어가지 않는다.
        guard let adminData = try? await auth.rpc("platform_admin_session", accessToken: session.accessToken),
              let admin = try? JSONValue.parse(adminData) else {
            phase = .blocked(.reauthenticate); return
        }
        if !admin.isNull { phase = .blocked(.platformAdmin); return }
        if testAal1 && !access.provisioned { phase = .mfa; return }
        if access.suspended { phase = .blocked(.suspended); return }
        if !access.provisioned { phase = .blocked(.onboarding); return }

        guard let profileData = try? await auth.rpc("security_profile", accessToken: session.accessToken),
              let profile = try? JSONDecoder.server.decode(SessionProfile.self, from: profileData),
              profile.id == session.user.id,
              profile.companies.businessRegistrationNumber.matches(#"^[0-9]{10}$"#) else {
            phase = .blocked(.reauthenticate); return
        }
        if profile.companies.companyType == .financialInstitution { phase = .blocked(.institution); return }
        mfaBypassedForTest = testAal1
        if self.profile?.id != profile.id || self.profile == nil {
            try? await workspace?.report(.sessionStarted)
        }
        phase = .ready(profile)
        sessionGuard.start()
    }

    private func registerSecuritySession() async -> Bool {
        guard let auth, let sessions, let session = try? await sessions.validSession(),
              let data = try? await auth.rpc("security_session_touch", accessToken: session.accessToken),
              let touch = SessionTouch(data: data) else { return false }
        return touch.active
    }
}
