import CommonCrypto
import CryptoKit
import Foundation
import Security

/// 웹 보관함(lib/local/vault.ts)과 같은 암호 규칙.
///
/// - 키: PBKDF2-SHA256 600,000회 → AES-256 (Web Crypto deriveKey 와 같은 바이트)
/// - 암호화: AES-256-GCM, IV 12바이트, 출력 = 암호문 ‖ 태그 16바이트 (Web Crypto 와 같은 배치)
/// - AAD 로 기업 ID·변경번호·키 ID·해시를 묶어 다른 기업·다른 세대의 자료로 바꿔치기할 수 없게 한다.
enum VaultCrypto {
    static let iterations = 600_000
    static let minimumPassphraseLength = 16

    enum Failure: LocalizedError {
        case weakPassphrase
        case malformed
        case authentication
        case random

        var errorDescription: String? {
            switch self {
            case .weakPassphrase: "보관함 암구문은 16자 이상이어야 합니다."
            case .malformed: "보관함 형식이 올바르지 않습니다."
            case .authentication: "암구문이 다르거나 백업이 손상되었습니다. 기존 자료는 변경되지 않았습니다."
            case .random: "보안 난수를 만들지 못했습니다."
            }
        }
    }

    static func randomBytes(_ count: Int) throws -> Data {
        var bytes = [UInt8](repeating: 0, count: count)
        guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { throw Failure.random }
        return Data(bytes)
    }

    /// 웹은 `passphrase.length`(UTF-16 단위)로 길이를 검사한다. 같은 기준을 쓴다.
    static func isAcceptable(passphrase: String) -> Bool {
        passphrase.utf16.count >= minimumPassphraseLength && passphrase.utf16.count <= 256
    }

    static func deriveKey(passphrase: String, saltBase64: String) throws -> SymmetricKey {
        guard isAcceptable(passphrase: passphrase) else { throw Failure.weakPassphrase }
        guard let salt = Data(base64Encoded: saltBase64), salt.count == 16 else { throw Failure.malformed }
        // TextEncoder 와 같은 UTF-8 바이트. 정규화(NFC/NFD)를 하지 않는다.
        let password = Array(passphrase.utf8)
        var derived = [UInt8](repeating: 0, count: 32)
        let status = salt.withUnsafeBytes { saltBytes in
            password.withUnsafeBufferPointer { passwordBytes in
                passwordBytes.baseAddress!.withMemoryRebound(to: Int8.self, capacity: password.count) { passwordPointer in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), passwordPointer, password.count,
                                         saltBytes.bindMemory(to: UInt8.self).baseAddress, salt.count,
                                         CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(iterations),
                                         &derived, derived.count)
                }
            }
        }
        guard status == kCCSuccess else { throw Failure.malformed }
        defer { derived.resetBytes() }
        return SymmetricKey(data: derived)
    }

    static func seal(_ plain: Data, key: SymmetricKey, aad: String) throws -> (iv: Data, ciphertext: Data) {
        let iv = try randomBytes(12)
        let box = try AES.GCM.seal(plain, using: key, nonce: AES.GCM.Nonce(data: iv), authenticating: Data(aad.utf8))
        return (iv, box.ciphertext + box.tag)
    }

    static func open(iv: Data, ciphertext: Data, key: SymmetricKey, aad: String) throws -> Data {
        guard iv.count == 12, ciphertext.count >= 16 else { throw Failure.malformed }
        do {
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: iv), ciphertext: ciphertext.dropLast(16), tag: ciphertext.suffix(16))
            return try AES.GCM.open(box, using: key, authenticating: Data(aad.utf8))
        } catch {
            throw Failure.authentication
        }
    }

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    static func sha256Hex(_ text: String) -> String { sha256Hex(Data(text.utf8)) }

    /// lib/local/vault.ts keyIdForSalt
    static func keyId(salt: String) -> String { sha256Hex("napum-vault-key:\(salt)") }

    // AAD 문자열 (웹과 바이트 단위로 같아야 한다)
    static func aadV1(companyId: String, revision: Int) -> String { "napum-vault-v1:\(companyId):\(revision)" }
    static func aadManifest(companyId: String, revision: Int, keyId: String) -> String { "napum-vault-v2:\(companyId):\(revision):\(keyId)" }
    static func aadObject(companyId: String, keyId: String, hash: String, size: Int) -> String {
        "napum-vault-object-v1:\(companyId):\(keyId):\(hash):\(size)"
    }

    /// JavaScript crypto.randomUUID() 와 같은 소문자 v4 UUID
    static func uuid() -> String { UUID().uuidString.lowercased() }

    /// 거래 nonce: 32바이트 난수의 base64 (웹 bytesToBase64(random(32)))
    static func nonce() throws -> String { try randomBytes(32).base64EncodedString() }
}

private extension Array where Element == UInt8 {
    mutating func resetBytes() {
        for index in indices { self[index] = 0 }
    }
}

extension SymmetricKey {
    var rawData: Data { withUnsafeBytes { Data($0) } }
}
