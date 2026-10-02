import Foundation
import LocalAuthentication
import Security

/// 키체인 일반 암호 항목. 모든 항목은 `ThisDeviceOnly` 로 저장해 백업·다른 기기로 옮겨지지 않게 한다.
enum Keychain {
    enum Failure: LocalizedError, Equatable {
        case status(OSStatus)
        case canceled
        case biometryChanged

        var errorDescription: String? {
            switch self {
            case .canceled: "인증이 취소되었습니다."
            case .biometryChanged: "Face ID 등록 정보가 바뀌어 저장된 잠금 해제를 사용할 수 없습니다. 암구문으로 열어 주세요."
            case .status(let status): "기기 보안 저장소 오류(\(status))"
            }
        }
    }

    enum Protection {
        /// 기기 잠금 해제 상태에서만 읽기
        case whenUnlocked
        /// 현재 등록된 생체 인증을 통과해야 읽기. 생체 등록이 바뀌면 항목이 무효가 된다.
        case biometryCurrentSet
    }

    static func save(_ data: Data, service: String, account: String, protection: Protection = .whenUnlocked) throws {
        delete(service: service, account: account)
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
        ]
        switch protection {
        case .whenUnlocked:
            query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        case .biometryCurrentSet:
            var error: Unmanaged<CFError>?
            guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, &error) else {
                throw Failure.status(errSecParam)
            }
            query[kSecAttrAccessControl as String] = access
        }
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw Failure.status(status) }
    }

    static func read(service: String, account: String, context: LAContext? = nil) throws -> Data? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        if let context { query[kSecUseAuthenticationContext as String] = context }
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        switch status {
        case errSecSuccess: return result as? Data
        case errSecItemNotFound: return nil
        case errSecUserCanceled: throw Failure.canceled
        case errSecAuthFailed: throw Failure.biometryChanged
        default: throw Failure.status(status)
        }
    }

    /// 생체 보호 항목이 있는지 인증 없이 확인한다.
    static func exists(service: String, account: String) -> Bool {
        let context = LAContext()
        context.interactionNotAllowed = true
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecUseAuthenticationContext as String: context,
        ]
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    @discardableResult
    static func delete(service: String, account: String? = nil) -> Bool {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        if let account { query[kSecAttrAccount as String] = account }
        let status = SecItemDelete(query as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }
}
