import Foundation

/// 빌드 구성(xcconfig)에서 주입한 공개 설정. 비밀값은 없다.
///
/// 웹 브라우저 번들에도 공개되는 세 값(Supabase 주소, publishable key, 사이트 주소)만 담는다.
/// service_role 키·게이트웨이 공유키·DB 비밀번호는 앱에 존재하지 않는다.
struct AppEnvironment: Sendable, Equatable {
    enum Kind: String, Sendable {
        case production
        case testServer = "test-server"
        case localStack = "local-stack"
    }

    enum ConfigurationError: LocalizedError, Equatable {
        case missing(String)
        case invalid(String)

        var errorDescription: String? {
            switch self {
            case .missing(let key): "앱 환경 설정(\(key))이 없습니다. 빌드 설정을 확인해 주세요."
            case .invalid(let key): "앱 환경 설정(\(key))이 올바르지 않습니다. 빌드 설정을 확인해 주세요."
            }
        }
    }

    /// lib/security/local-test-server.ts 의 TEST_SUPABASE_ORIGIN 과 같은 값.
    static let testSupabaseOrigin = "https://mjawogjncaxksgjrxput.supabase.co"

    let kind: Kind
    /// 경로가 없는 origin (예: https://example.supabase.co)
    let supabaseURL: URL
    let publishableKey: String
    /// 경로가 없는 origin. `/api/workspace` 호출과 Origin 헤더에 사용한다.
    let siteURL: URL

    init(kind: Kind, supabaseURL: String, publishableKey: String, siteURL: String) throws {
        self.kind = kind
        self.supabaseURL = try Self.origin(supabaseURL, key: "MoarcSupabaseURL", kind: kind)
        self.siteURL = try Self.origin(siteURL, key: "MoarcSiteURL", kind: kind)
        let key = publishableKey.trimmingCharacters(in: .whitespacesAndNewlines)
        // 서버 전용 키가 섞여 들어오면 앱을 시작하지 않는다.
        guard !key.isEmpty, !key.hasPrefix("sb_secret_"), key.count <= 512 else {
            throw ConfigurationError.invalid("MoarcSupabasePublishableKey")
        }
        self.publishableKey = key
        #if !DEBUG
        guard kind == .production else { throw ConfigurationError.invalid("MoarcEnvironment") }
        #endif
    }

    static func load(from bundle: Bundle = .main) throws -> AppEnvironment {
        func value(_ key: String) throws -> String {
            guard let raw = bundle.object(forInfoDictionaryKey: key) as? String,
                  !raw.isEmpty, !raw.hasPrefix("$(") else { throw ConfigurationError.missing(key) }
            return raw
        }
        guard let kind = Kind(rawValue: try value("MoarcEnvironment")) else {
            throw ConfigurationError.invalid("MoarcEnvironment")
        }
        return try AppEnvironment(
            kind: kind,
            supabaseURL: try value("MoarcSupabaseURL"),
            publishableKey: try value("MoarcSupabasePublishableKey"),
            siteURL: try value("MoarcSiteURL")
        )
    }

    /// 웹 lib/security/local-test-server.ts 와 같은 네 조건을 모두 만족할 때만 참이다.
    /// Debug 빌드 · 로컬 테스트 서버 · 테스트 Supabase · 127.0.0.1. 운영 빌드는 컴파일 단계에서 거짓이다.
    var allowsTestMfaBypass: Bool {
        #if DEBUG
        kind == .testServer
            && supabaseURL.absoluteString == Self.testSupabaseOrigin
            && siteURL.host() == "127.0.0.1"
        #else
        false
        #endif
    }

    var isLocalStack: Bool { kind == .localStack }

    /// 사이트의 정확한 origin 문자열. 서버는 Origin 헤더를 이 값과 비교한다.
    var siteOrigin: String { siteURL.absoluteString }

    private static func origin(_ raw: String, key: String, kind: Kind) throws -> URL {
        guard let components = URLComponents(string: raw),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(), !host.isEmpty,
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              components.path.isEmpty || components.path == "/"
        else { throw ConfigurationError.invalid(key) }
        let loopback = host == "127.0.0.1" || host == "localhost"
        switch scheme {
        case "https":
            break
        case "http":
            // 루프백 HTTP 는 Debug 빌드의 로컬 시험 환경에서만 허용한다.
            #if DEBUG
            guard loopback, kind != .production else { throw ConfigurationError.invalid(key) }
            #else
            throw ConfigurationError.invalid(key)
            #endif
        default:
            throw ConfigurationError.invalid(key)
        }
        var normalized = URLComponents()
        normalized.scheme = scheme
        normalized.host = host
        normalized.port = components.port
        guard let url = normalized.url else { throw ConfigurationError.invalid(key) }
        return url
    }
}
