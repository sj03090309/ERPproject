import Foundation

/// Supabase Auth(GoTrue) · PostgREST RPC 의 최소 클라이언트.
///
/// 앱에 필요한 엔드포인트만 구현한다. 공식 SDK 대신 직접 구현한 이유는 의존성(서드파티 패키지 10여 개)을
/// 들이지 않고 세션 저장 위치(키체인 ThisDeviceOnly)와 갱신 동시성을 직접 통제하기 위해서다.
/// 요청 형식은 supabase-swift v2.55 의 AuthClient·AuthMFA 와 같다.
struct AuthClient: Sendable {
    let environment: AppEnvironment
    let transport: HTTPTransport

    init(environment: AppEnvironment, transport: HTTPTransport = .shared) {
        self.environment = environment
        self.transport = transport
    }

    // MARK: 비밀번호 로그인 · 갱신 · 로그아웃

    func signIn(email: String, password: String) async throws -> AuthSession {
        try await tokenRequest(grant: "password", body: ["email": email, "password": password])
    }

    func refresh(_ refreshToken: String) async throws -> AuthSession {
        try await tokenRequest(grant: "refresh_token", body: ["refresh_token": refreshToken])
    }

    /// 이 기기의 세션만 종료한다(웹의 signOut({scope:'local'}) 와 같음).
    func signOut(accessToken: String) async {
        var request = authRequest("logout", method: "POST", query: [URLQueryItem(name: "scope", value: "local")])
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        _ = try? await transport.send(request)
    }

    func user(accessToken: String) async throws -> AuthUser {
        var request = authRequest("user", method: "GET")
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        return try await decode(AuthUser.self, from: transport.send(request))
    }

    /// 비밀번호 재설정 메일. 메일의 링크는 웹 서비스의 재설정 화면으로 연결된다.
    func requestPasswordReset(email: String) async throws {
        var redirect = URLComponents(url: environment.siteURL, resolvingAgainstBaseURL: false)!
        redirect.path = "/auth/confirm"
        redirect.queryItems = [URLQueryItem(name: "next", value: "/reset-password")]
        var request = authRequest("recover", method: "POST", query: [URLQueryItem(name: "redirect_to", value: redirect.url?.absoluteString)])
        request.httpBody = try JSONSerialization.data(withJSONObject: ["email": email])
        let response = try await transport.send(request)
        guard (200..<300).contains(response.status) else { throw authError(response) }
    }

    // MARK: MFA (TOTP)

    func enrollTOTP(accessToken: String, friendlyName: String) async throws -> TOTPEnrollment {
        var request = authRequest("factors", method: "POST")
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["factor_type": "totp", "friendly_name": friendlyName])
        struct Response: Decodable {
            let id: String
            let totp: TOTP
            struct TOTP: Decodable { let secret: String; let uri: String? }
        }
        let response = try await decode(Response.self, from: transport.send(request))
        let issuer = BrandIdentity.englishName
        let uri = response.totp.uri ?? "otpauth://totp/\(issuer)?secret=\(response.totp.secret)&issuer=\(issuer)"
        return TOTPEnrollment(factorId: response.id, secret: response.totp.secret, uri: uri)
    }

    func unenroll(factorId: String, accessToken: String) async throws {
        var request = authRequest("factors/\(try pathSegment(factorId))", method: "DELETE")
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let response = try await transport.send(request)
        guard (200..<300).contains(response.status) else { throw authError(response) }
    }

    /// challenge 후 바로 verify. 성공하면 aal2 로 승격된 새 세션을 돌려준다.
    func challengeAndVerify(factorId: String, code: String, accessToken: String) async throws -> AuthSession {
        let factor = try pathSegment(factorId)
        var challenge = authRequest("factors/\(factor)/challenge", method: "POST")
        challenge.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        struct Challenge: Decodable { let id: String }
        let challengeId = try await decode(Challenge.self, from: transport.send(challenge)).id

        var verify = authRequest("factors/\(factor)/verify", method: "POST")
        verify.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        verify.httpBody = try JSONSerialization.data(withJSONObject: ["factor_id": factorId, "challenge_id": challengeId, "code": code])
        return try await decodeSession(transport.send(verify))
    }

    // MARK: PostgREST RPC (사용자 토큰으로만, RLS·권한 검사는 DB 가 한다)

    func rpc(_ name: String, accessToken: String) async throws -> Data {
        guard name.matches(#"^[a-z_]{1,64}$"#) else { throw AppError.invalidRequest }
        var request = URLRequest(url: environment.supabaseURL.appending(path: "rest/v1/rpc/\(name)"))
        request.httpMethod = "POST"
        request.setValue(environment.publishableKey, forHTTPHeaderField: "apikey")
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Data("{}".utf8)
        let response = try await transport.send(request)
        switch response.status {
        case 200..<300: return response.data
        case 401: throw AppError.unauthenticated
        case 403: throw AppError.forbidden
        case 429: throw AppError.rateLimited
        default: throw AppError.invalidRequest
        }
    }

    /// 로그인 없이 부르는 공개 RPC(서비스 공지). publishable 키는 apikey 헤더에만 싣는다.
    /// Supabase 는 publishable 키를 Authorization: Bearer 로 받지 않는다(docs: getting-started/api-keys).
    func publicRPC(_ name: String) async throws -> Data {
        guard name.matches(#"^[a-z_]{1,64}$"#) else { throw AppError.invalidRequest }
        var request = URLRequest(url: environment.supabaseURL.appending(path: "rest/v1/rpc/\(name)"))
        request.httpMethod = "POST"
        request.setValue(environment.publishableKey, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Data("{}".utf8)
        let response = try await transport.send(request)
        guard (200..<300).contains(response.status) else { throw AppError.invalidRequest }
        return response.data
    }

    // MARK: 내부

    private func tokenRequest(grant: String, body: [String: String]) async throws -> AuthSession {
        var request = authRequest("token", method: "POST", query: [URLQueryItem(name: "grant_type", value: grant)])
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await decodeSession(transport.send(request))
    }

    private func authRequest(_ path: String, method: String, query: [URLQueryItem] = []) -> URLRequest {
        var components = URLComponents(url: environment.supabaseURL.appending(path: "auth/v1/\(path)"), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var request = URLRequest(url: components.url!)
        request.httpMethod = method
        request.setValue(environment.publishableKey, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("2024-01-01", forHTTPHeaderField: "X-Supabase-Api-Version")
        return request
    }

    private func pathSegment(_ id: String) throws -> String {
        guard id.matches(#"^[0-9a-fA-F-]{36}$"#) else { throw AppError.invalidRequest }
        return id
    }

    private func decodeSession(_ response: HTTPResponse) throws -> AuthSession {
        struct Raw: Decodable {
            let accessToken: String
            let refreshToken: String
            let expiresIn: Double?
            let expiresAt: Double?
            let user: AuthUser
        }
        let raw = try decode(Raw.self, from: response)
        guard let claims = AccessClaims(token: raw.accessToken), claims.subject == raw.user.id, !raw.refreshToken.isEmpty else {
            throw AppError.invalidRequest
        }
        let expiresAt = raw.expiresAt ?? (Date().timeIntervalSince1970 + (raw.expiresIn ?? 3600))
        return AuthSession(accessToken: raw.accessToken, refreshToken: raw.refreshToken, expiresAt: min(expiresAt, claims.expiresAt), user: raw.user)
    }

    private func decode<T: Decodable>(_ type: T.Type, from response: HTTPResponse) throws -> T {
        guard (200..<300).contains(response.status) else { throw authError(response) }
        do { return try JSONDecoder.server.decode(type, from: response.data) } catch { throw AppError.invalidRequest }
    }

    private func authError(_ response: HTTPResponse) -> Error {
        struct Raw: Decodable { let code: CodeValue?; let errorCode: String? }
        enum CodeValue: Decodable {
            case text(String), number(Int)
            init(from decoder: Decoder) throws {
                let container = try decoder.singleValueContainer()
                if let text = try? container.decode(String.self) { self = .text(text) } else { self = .number(try container.decode(Int.self)) }
            }
        }
        if response.status == 429 { return AppError.rateLimited }
        let raw = try? JSONDecoder.server.decode(Raw.self, from: response.data)
        var code = raw?.errorCode
        if case .text(let text)? = raw?.code { code = text }
        return AuthAPIError(status: response.status, code: code)
    }
}
