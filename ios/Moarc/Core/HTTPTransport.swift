import Foundation

/// 사용자에게 보여 줄 수 있는 오류. 서버 원문·토큰·본문은 담지 않는다.
enum AppError: LocalizedError, Equatable, Sendable {
    case unauthenticated
    case sessionExpired
    case network
    case gatewayUnavailable
    case forbidden
    case conflict
    case invalidRequest
    case rateLimited
    case mfaRequired
    case message(String)

    var errorDescription: String? {
        switch self {
        case .unauthenticated: "로그인이 만료되었습니다. 다시 로그인해 주세요."
        case .sessionExpired: "보안을 위해 로그인 시간이 끝났습니다. 다시 로그인해 주세요."
        case .network: "네트워크에 연결하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요."
        case .gatewayUnavailable: "보안 검증 서비스에 연결하지 못했습니다. 기기에 저장한 자료를 유지하고 잠시 후 재시도해 주세요."
        case .forbidden: "해당 작업에 대한 권한이 없습니다."
        case .conflict: "이미 처리되었거나 다른 내용으로 등록된 기록입니다. 새로고침해 주세요."
        case .invalidRequest: "입력값이 올바르지 않거나 요청을 처리하지 못했습니다."
        case .rateLimited: "요청이 너무 많습니다. 1분 후 다시 시도해 주세요."
        case .mfaRequired: "추가 인증이 필요합니다. 다시 로그인해 주세요."
        case .message(let text): text
        }
    }

    /// 다른 오류를 사용자용 문장으로 바꾼다.
    static func describe(_ error: Error) -> String {
        if let error = error as? LocalizedError, let text = error.errorDescription { return text }
        return "요청을 완료하지 못했습니다."
    }
}

struct HTTPResponse: Sendable {
    let status: Int
    let data: Data
}

/// 쿠키·캐시·리다이렉트 없는 단일 URLSession.
///
/// - 응답 캐시를 디스크에 남기지 않는다(거래 메타데이터 보호).
/// - 리다이렉트를 따르지 않는다(웹의 `redirect:'error'` 와 같음). Authorization 헤더가 다른 호스트로 넘어가지 않는다.
final class HTTPTransport: Sendable {
    static let shared = HTTPTransport()

    private let session: URLSession
    private let delegate = NoRedirectDelegate()

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 30
        configuration.waitsForConnectivity = false
        configuration.tlsMinimumSupportedProtocolVersion = .TLSv12
        session = URLSession(configuration: configuration)
    }

    func send(_ request: URLRequest, maxBytes: Int = 8 * 1024 * 1024) async throws -> HTTPResponse {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request, delegate: delegate)
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw AppError.network
        }
        guard let http = response as? HTTPURLResponse else { throw AppError.network }
        guard data.count <= maxBytes else { throw AppError.invalidRequest }
        return HTTPResponse(status: http.statusCode, data: data)
    }
}

private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}

extension JSONDecoder {
    /// 서버 DTO(snake_case)용 디코더
    static let server: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()
}
