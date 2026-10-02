import Foundation

/// Supabase Auth 세션. 토큰 값은 로그·화면에 출력하지 않는다.
struct AuthSession: Codable, Sendable, Equatable {
    let accessToken: String
    let refreshToken: String
    /// 액세스 토큰 만료 시각(초)
    let expiresAt: TimeInterval
    let user: AuthUser

    var claims: AccessClaims? { AccessClaims(token: accessToken) }

    func expires(within seconds: TimeInterval, now: Date = Date()) -> Bool {
        expiresAt - now.timeIntervalSince1970 <= seconds
    }
}

struct AuthUser: Codable, Sendable, Equatable {
    let id: String
    let email: String?
    let factors: [AuthFactor]?
}

struct AuthFactor: Codable, Sendable, Equatable, Identifiable {
    let id: String
    let factorType: String
    let status: String
    let friendlyName: String?

    var isVerifiedTOTP: Bool { factorType == "totp" && status == "verified" }
}

/// 액세스 토큰(JWT) 본문에서 화면 분기에 필요한 값만 읽는다.
///
/// 서명은 검증하지 않는다. 신뢰 판단은 서버(Supabase Auth·Go 게이트웨이·DB)가 하고,
/// 앱은 이 값을 "다음 화면을 고르는" 데에만 쓴다(supabase-js getAuthenticatorAssuranceLevel 과 같은 방식).
struct AccessClaims: Sendable, Equatable {
    let subject: String
    let aal: String
    let sessionId: String?
    let expiresAt: TimeInterval

    init?(token: String) {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return nil }
        var base64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        guard let data = Data(base64Encoded: base64),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let subject = object["sub"] as? String,
              let exp = object["exp"] as? NSNumber
        else { return nil }
        self.subject = subject
        self.aal = object["aal"] as? String ?? "aal1"
        self.sessionId = object["session_id"] as? String
        self.expiresAt = exp.doubleValue
    }
}

/// Supabase Auth TOTP 등록 응답
struct TOTPEnrollment: Sendable, Equatable {
    let factorId: String
    let secret: String
    /// otpauth:// URI. QR 코드는 기기에서 이 값으로 직접 만든다.
    let uri: String
}

/// Supabase Auth 오류. 서버 메시지 원문은 사용자에게 그대로 보이지 않는다.
struct AuthAPIError: Error, Sendable, Equatable {
    let status: Int
    let code: String?

    /// 세션이 서버에서 사라졌거나 갱신 토큰이 무효인 경우: 로컬 세션을 지운다.
    var invalidatesSession: Bool {
        guard let code else { return status == 401 }
        return ["session_not_found", "session_expired", "refresh_token_not_found", "refresh_token_already_used",
                "user_not_found", "user_banned", "bad_jwt", "no_authorization"].contains(code)
    }
}

extension AuthAPIError: LocalizedError {
    var errorDescription: String? {
        switch code {
        case "invalid_credentials": "이메일 또는 비밀번호가 올바르지 않습니다."
        case "email_not_confirmed": "이메일 인증이 완료되지 않았습니다. 받은 메일에서 인증을 완료해 주세요."
        case "over_request_rate_limit", "over_email_send_rate_limit": "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."
        case "mfa_verification_failed", "mfa_challenge_expired": "인증번호가 올바르지 않거나 만료되었습니다."
        case "user_banned": "이용이 중지된 계정입니다. 관리자에게 문의해 주세요."
        default: invalidatesSession ? AppError.unauthenticated.errorDescription : "인증 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."
        }
    }
}
