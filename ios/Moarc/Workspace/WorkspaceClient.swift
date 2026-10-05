import Foundation

/// `/api/workspace` 호출. 웹 브라우저와 같은 경로·같은 검증을 거친다.
///
/// 앱 → Next.js `/api/workspace`(Origin·크기·스키마 검사) → Go 게이트웨이(토큰 재검증·MFA·호출 제한)
/// → DB 업무 함수(소속·권한·중복·정정 최종 판정). 앱은 게이트웨이나 DB 에 직접 연결하지 않는다.
struct WorkspaceClient: Sendable {
    enum Operation: String, Sendable {
        case state, record, decide, audit, members, history
        case memberAccess = "member_access"
        case clientEvent = "client_event"
    }

    /// 감사 기록에 남기는 기기 보고 행위 (workspace.ts client_event 스키마)
    enum ClientEvent: String, Sendable {
        case vaultUnlocked = "vault.unlocked"
        case vaultBackup = "vault.backup"
        case vaultRestored = "vault.restored"
        case vaultDownload = "vault.download"
        case sessionStarted = "session.started"
        case sessionEnded = "session.ended"
        /// 거래 목록 CSV 내보내기 (DB 0064)
        case deliveriesExported = "deliveries.exported"
    }

    let environment: AppEnvironment
    let sessions: SessionStore
    let transport: HTTPTransport

    init(environment: AppEnvironment, sessions: SessionStore, transport: HTTPTransport = .shared) {
        self.environment = environment
        self.sessions = sessions
        self.transport = transport
    }

    func state() async throws -> WorkspaceState {
        try await JSONDecoder.server.decode(WorkspaceState.self, from: send(.state, payload: .object([])))
    }

    /// 최근 1,000건보다 오래된 거래를 500건씩 (DB 0064, 웹 ledger-panel loadOlder 와 같은 요청).
    /// 화면이 가진 가장 오래된 거래의 created_at(서버가 준 문자열 그대로)과 id 를 커서로 쓴다.
    func history(before event: LedgerEvent) async throws -> WorkspaceState {
        try await JSONDecoder.server.decode(WorkspaceState.self, from: send(.history, payload: .object([
            ("beforeAt", .string(event.createdAt)), ("beforeId", .string(event.id)),
        ])))
    }

    func record(_ record: PublicRecord) async throws {
        try record.validate()
        _ = try await send(.record, payload: record.json)
    }

    func decide(eventId: String, reason: DecisionReason) async throws {
        _ = try await send(.decide, payload: .object([
            ("eventId", .string(eventId)), ("decision", .string(reason.decision.rawValue)), ("reasonCode", .string(reason.rawValue)),
        ]))
    }

    func audit(before id: Int64? = nil) async throws -> [SecurityEvent] {
        let payload: JSONValue = id.map { .object([("beforeId", .string(String($0)))]) } ?? .object([])
        return try await JSONDecoder.server.decode([SecurityEvent].self, from: send(.audit, payload: payload))
    }

    func members() async throws -> [Member] {
        try await JSONDecoder.server.decode([Member].self, from: send(.members, payload: .object([])))
    }

    func setMemberAccess(userId: String, role: Member.Role, active: Bool) async throws {
        _ = try await send(.memberAccess, payload: .object([
            ("userId", .string(userId)), ("role", .string(role.rawValue)), ("active", .bool(active)),
        ]))
    }

    func report(_ event: ClientEvent) async throws {
        _ = try await send(.clientEvent, payload: .object([("action", .string(event.rawValue))]))
    }

    // MARK: 전송

    private func send(_ operation: Operation, payload: JSONValue) async throws -> Data {
        let body = JSONValue.object([("operation", .string(operation.rawValue)), ("payload", payload)]).serialized
        // 서버 상한(16KB)을 넘는 요청은 보내지 않는다.
        guard body.count <= 16_384 else { throw AppError.invalidRequest }
        let session = try await sessions.validSession()
        var request = URLRequest(url: environment.siteURL.appending(path: "api/workspace"))
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
        // 서버는 Origin 을 설정된 사이트 origin 과 정확히 비교한다. 브라우저의 같은 출처 요청과 같은 값을 보낸다.
        request.setValue(environment.siteOrigin, forHTTPHeaderField: "Origin")
        let response = try await transport.send(request)
        if let code = Self.errorCode(in: response.data) { throw Self.map(code, status: response.status) }
        guard (200..<300).contains(response.status) else { throw AppError.gatewayUnavailable }
        return response.data
    }

    private static func errorCode(in data: Data) -> String? {
        guard let value = try? JSONValue.parse(data), case .object = value else { return nil }
        return value["error"]?.stringValue
    }

    /// lib/security/api.ts 의 메시지 표와 같다.
    static func map(_ code: String, status: Int) -> AppError {
        switch code {
        case "GATEWAY_UNAVAILABLE": .gatewayUnavailable
        case "UNAUTHENTICATED": .unauthenticated
        case "CONFLICT": .conflict
        case "FORBIDDEN": .forbidden
        case "INVALID_REQUEST": .invalidRequest
        case "RATE_LIMITED": .rateLimited
        case "mfa_required": .mfaRequired
        case "inactive_or_unprovisioned": .message("기업 접근권한이 없습니다. 관리자에게 문의해 주세요.")
        case "counterparty_not_verified": .message("상대 기업의 등록·진위확인이 필요합니다. 상세정보는 이 기기에 저장되었습니다.")
        case "already_superseded": .message("정정된 거래입니다. 최신 기록을 확인해 주세요.")
        case "admin_required": .message("관리자만 할 수 있는 작업입니다.")
        default: status == 401 ? .unauthenticated : .message("요청을 완료하지 못했습니다.")
        }
    }
}
