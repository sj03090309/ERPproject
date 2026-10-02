import CryptoKit
import Foundation

/// 열린 보관함: 복호화한 목록 + 메모리의 키. 잠그면 버린다.
struct OpenedVault: Sendable {
    var manifest: VaultManifest
    let key: SymmetricKey
    var envelope: EnvelopeV2
}

/// 보관함 암·복호화와 형식 변환. 상태가 없고 네트워크를 쓰지 않는다. 무거운 연산이므로 메인 스레드 밖에서 호출한다.
enum VaultEngine {
    enum Backup: Sendable {
        case v2(EnvelopeV2, [EncryptedObject])
        case v1(EnvelopeV1)
    }

    static let maxBackupBytes = 256 * 1024 * 1024

    // MARK: 목록

    static func sealManifest(_ manifest: VaultManifest, key: SymmetricKey, salt: String, revision: Int) throws -> EnvelopeV2 {
        let plain = manifest.json.serialized
        guard plain.count <= VaultLimits.maxManifestBytes else {
            throw AppError.message("보관함 목록이 64MB를 넘습니다. 오래된 작업 기록을 별도 보관해 주세요.")
        }
        let keyId = VaultCrypto.keyId(salt: salt)
        let sealed = try VaultCrypto.seal(plain, key: key, aad: VaultCrypto.aadManifest(companyId: manifest.companyId, revision: revision, keyId: keyId))
        return EnvelopeV2(companyId: manifest.companyId, revision: revision, salt: salt, keyId: keyId,
                          iv: sealed.iv.base64EncodedString(), ciphertext: sealed.ciphertext.base64EncodedString(),
                          objectCount: manifest.referencedHashes.count)
    }

    static func openManifest(_ envelope: EnvelopeV2, companyId: String, key: SymmetricKey) throws -> VaultManifest {
        guard envelope.companyId == companyId else { throw AppError.message("다른 기업의 보관함입니다.") }
        do {
            guard VaultCrypto.keyId(salt: envelope.salt) == envelope.keyId,
                  let iv = Data(base64Encoded: envelope.iv), let ciphertext = Data(base64Encoded: envelope.ciphertext) else {
                throw VaultCrypto.Failure.authentication
            }
            let plain = try VaultCrypto.open(iv: iv, ciphertext: ciphertext, key: key,
                                             aad: VaultCrypto.aadManifest(companyId: companyId, revision: envelope.revision, keyId: envelope.keyId))
            let manifest = try VaultManifest(json: JSONValue.parse(plain))
            guard manifest.companyId == companyId, manifest.referencedHashes.count == envelope.objectCount else {
                throw VaultCrypto.Failure.authentication
            }
            return manifest
        } catch {
            throw VaultCrypto.Failure.authentication
        }
    }

    // MARK: 원본 객체

    static func sealObject(bytes: Data, hash: String, companyId: String, keyId: String, key: SymmetricKey) throws -> EncryptedObject {
        guard VaultCrypto.sha256Hex(bytes) == hash, bytes.count <= VaultLimits.maxFileBytes else {
            throw AppError.message("같은 해시의 원본 내용이 서로 다릅니다. 저장을 중단했습니다.")
        }
        let sealed = try VaultCrypto.seal(bytes, key: key, aad: VaultCrypto.aadObject(companyId: companyId, keyId: keyId, hash: hash, size: bytes.count))
        return EncryptedObject(companyId: companyId, keyId: keyId, hash: hash, size: bytes.count,
                               iv: sealed.iv.base64EncodedString(), ciphertext: sealed.ciphertext.base64EncodedString())
    }

    /// 복호화 후 해시·크기까지 확인한 원본 바이트
    static func openObject(_ object: EncryptedObject, companyId: String, keyId: String, key: SymmetricKey) throws -> Data {
        guard object.companyId == companyId, object.keyId == keyId else { throw AppError.message("다른 기업 또는 암호키의 원본 파일입니다.") }
        guard let iv = Data(base64Encoded: object.iv), let ciphertext = Data(base64Encoded: object.ciphertext) else {
            throw AppError.message("원본 파일 암호화 형식이 올바르지 않습니다.")
        }
        let bytes = try VaultCrypto.open(iv: iv, ciphertext: ciphertext, key: key,
                                         aad: VaultCrypto.aadObject(companyId: companyId, keyId: keyId, hash: object.hash, size: object.size))
        guard bytes.count == object.size, VaultCrypto.sha256Hex(bytes) == object.hash else {
            throw AppError.message("원본 파일 해시가 일치하지 않습니다.")
        }
        return bytes
    }

    // MARK: 백업 파일

    static func parseBackup(_ data: Data) throws -> Backup {
        guard data.count <= maxBackupBytes else { throw AppError.message("백업 파일이 너무 큽니다. 웹에서 회사 폴더로 복구해 주세요.") }
        let json: JSONValue
        do { json = try JSONValue.parse(data) } catch { throw AppError.message("암호화 백업 파일 형식이 올바르지 않습니다.") }
        switch json["format"]?.stringValue {
        case "napum-vault-backup-v2":
            let reader = try JSONObjectReader(json, context: "backup", strictKeys: ["format", "envelope", "objects"])
            let envelope = try EnvelopeV2(json: reader.raw("envelope"))
            let objects = try reader.array("objects", max: 100_000).map(EncryptedObject.init(json:))
            return .v2(envelope, objects)
        case "napum-vault-v1":
            return .v1(try EnvelopeV1(json: json))
        case "napum-vault-v2":
            throw AppError.message("목록 파일만으로는 복구할 수 없습니다. 보관함의 ‘암호화 백업’ 단일 파일을 선택해 주세요.")
        default:
            throw AppError.message("암호화 백업 파일 형식이 올바르지 않습니다.")
        }
    }

    /// v2 백업을 복호화하고 모든 원본 객체를 검증한다. 하나라도 어긋나면 아무것도 바꾸지 않는다.
    static func verifyBackupV2(envelope: EnvelopeV2, objects: [EncryptedObject], companyId: String, passphrase: String) throws -> OpenedVault {
        let key = try VaultCrypto.deriveKey(passphrase: passphrase, saltBase64: envelope.salt)
        let manifest = try openManifest(envelope, companyId: companyId, key: key)
        do {
            let byHash = Dictionary(objects.map { ($0.hash, $0) }, uniquingKeysWith: { first, _ in first })
            guard objects.count == envelope.objectCount, byHash.count == objects.count,
                  Set(byHash.keys) == manifest.referencedHashes else { throw VaultCrypto.Failure.authentication }
            for object in objects { _ = try openObject(object, companyId: companyId, keyId: envelope.keyId, key: key) }
            for reference in manifest.allAttachmentRefs {
                if let size = reference.size, size != byHash[reference.hash]?.size { throw VaultCrypto.Failure.authentication }
            }
        } catch {
            throw VaultCrypto.Failure.authentication
        }
        return OpenedVault(manifest: manifest, key: key, envelope: envelope)
    }

    /// 이전 형식(napum-vault-v1): 목록과 원본 바이트가 한 암호문에 들어 있다.
    static func openV1(_ envelope: EnvelopeV1, companyId: String, passphrase: String) throws -> (manifest: VaultManifest, key: SymmetricKey, bytes: [String: Data]) {
        guard envelope.companyId == companyId else { throw AppError.message("다른 기업의 보관함입니다.") }
        let key = try VaultCrypto.deriveKey(passphrase: passphrase, saltBase64: envelope.salt)
        do {
            guard let iv = Data(base64Encoded: envelope.iv), let ciphertext = Data(base64Encoded: envelope.ciphertext) else {
                throw VaultCrypto.Failure.authentication
            }
            let plain = try VaultCrypto.open(iv: iv, ciphertext: ciphertext, key: key, aad: VaultCrypto.aadV1(companyId: companyId, revision: envelope.revision))
            let json = try JSONValue.parse(plain)
            let manifest = try VaultManifest(json: json, allowBytes: true)
            guard manifest.companyId == companyId else { throw VaultCrypto.Failure.authentication }
            var bytes: [String: Data] = [:]
            let embedded = (json["documents"]?.arrayValue ?? [])
                + (json["transactions"]?.arrayValue ?? []).flatMap { $0["attachments"]?.arrayValue ?? [] }
                + (json["legacy"]?.arrayValue ?? []).flatMap { $0["blobs"]?.arrayValue ?? [] }
            for attachment in embedded {
                guard let hash = attachment["hash"]?.stringValue, let encoded = attachment["bytes"]?.stringValue,
                      let data = Data(base64Encoded: encoded), VaultCrypto.sha256Hex(data) == hash else {
                    throw VaultCrypto.Failure.authentication
                }
                if let size = attachment["size"]?.intValue, size != data.count { throw VaultCrypto.Failure.authentication }
                if let existing = bytes[hash], existing != data { throw VaultCrypto.Failure.authentication }
                bytes[hash] = data
            }
            guard Set(bytes.keys) == manifest.referencedHashes else { throw VaultCrypto.Failure.authentication }
            return (manifest, key, bytes)
        } catch {
            throw VaultCrypto.Failure.authentication
        }
    }

    // MARK: 서버 등록 최소정보

    /// lib/local/vault.ts publicRecord 와 같은 결과(같은 documentHash)를 만든다.
    ///
    /// commitment 는 거래 전체 맥락과 32바이트 난수를 포함해, 작은 가격 범위를 대입해도 해시에서 단가를 되찾을 수 없다.
    /// 키 순서는 웹의 JSON.stringify 입력과 같다. published 는 일부러 포함하지 않는다.
    static func publicRecord(manifest: VaultManifest, transaction: LocalTransaction) throws -> PublicRecord {
        guard transaction.kind == .outbound else { throw AppError.message("출고 거래만 서버에 등록합니다.") }
        guard let partner = manifest.partner(transaction.partnerId) else { throw AppError.message("거래처를 찾을 수 없습니다.") }
        guard let item = manifest.item(transaction.itemId) else { throw AppError.message("품목을 찾을 수 없습니다.") }
        let commitment = JSONValue.object([
            ("version", .int(1)), ("companyId", .string(manifest.companyId)), ("id", .string(transaction.id)),
            ("nonce", .string(transaction.nonce)), ("item", item.json), ("partner", partner.json),
            ("kind", .string(transaction.kind.rawValue)), ("quantity", .string(transaction.quantity)),
            ("unitPrice", .string(transaction.unitPrice)), ("date", .string(transaction.date)), ("dueDate", .string(transaction.dueDate)),
            ("memo", .string(transaction.memo)), ("reason", .string(transaction.reason)),
            ("previousId", transaction.previousId.map(JSONValue.string) ?? .null), ("reasonCode", .string(transaction.reasonCode.rawValue)),
            ("createdAt", .string(transaction.createdAt)),
            ("evidence", .array(transaction.attachments.map { .object([("name", .string($0.name)), ("hash", .string($0.hash))]) })),
        ])
        let amount = transaction.reasonCode == .cancellation ? "0.0000" : try Money.multiply(quantity: transaction.quantity, price: transaction.unitPrice)
        return PublicRecord(id: transaction.id, buyerNumber: partner.businessNumber, amount: amount,
                            deliveredOn: transaction.date, dueOn: transaction.dueDate, previousId: transaction.previousId,
                            reasonCode: transaction.reasonCode, documentHash: VaultCrypto.sha256Hex(commitment.serialized),
                            evidenceHashes: transaction.attachments.map(\.hash))
    }
}
