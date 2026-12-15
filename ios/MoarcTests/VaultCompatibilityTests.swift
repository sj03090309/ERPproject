import CryptoKit
import Foundation
import Testing
@testable import Moarc

/// 웹 코드(lib/local/vault.ts)가 만든 자료를 iOS 가 같은 결과로 읽고, iOS 가 만든 자료를 웹이 읽는지 확인한다.
/// 시험 자료는 `node scripts/ios-vault-fixtures.mjs` 가 만든다.
private final class BundleToken {}

enum Fixtures {
    static func data(_ name: String) throws -> Data {
        let bundle = Bundle(for: BundleToken.self)
        guard let url = bundle.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")
            ?? bundle.url(forResource: name, withExtension: "json") else {
            throw AppError.message("시험 자료 \(name).json 이 없습니다. npm run ios:fixtures 를 실행하세요.")
        }
        return try Data(contentsOf: url)
    }

    static func json(_ name: String) throws -> JSONValue { try JSONValue.parse(data(name)) }
}

@Suite("웹 보관함 호환", .serialized)
struct VaultCompatibilityTests {
    let expected: JSONValue
    let companyId: String
    let passphrase: String

    init() throws {
        expected = try Fixtures.json("web-vault-expected")
        companyId = expected["companyId"]!.stringValue!
        passphrase = expected["passphrase"]!.stringValue!
    }

    private func webBackup() throws -> (EnvelopeV2, [EncryptedObject]) {
        guard case .v2(let envelope, let objects) = try VaultEngine.parseBackup(Fixtures.data("web-vault-backup")) else {
            throw AppError.message("v2 백업이 아닙니다")
        }
        return (envelope, objects)
    }

    @Test func opensWebBackupAndVerifiesEveryOriginal() throws {
        let (envelope, objects) = try webBackup()
        let vault = try VaultEngine.verifyBackupV2(envelope: envelope, objects: objects, companyId: companyId, passphrase: passphrase)
        let counts = expected["counts"]!
        #expect(vault.manifest.items.count == counts["items"]!.intValue)
        #expect(vault.manifest.partners.count == counts["partners"]!.intValue)
        #expect(vault.manifest.transactions.count == counts["transactions"]!.intValue)
        #expect(vault.manifest.documents.count == counts["documents"]!.intValue)
        #expect(vault.manifest.referencedHashes.count == counts["objects"]!.intValue)
        // 특수문자가 들어간 품목·거래처가 웹과 같은 값으로 읽힌다.
        let items = expected["items"]!.arrayValue!.map { try! LocalItem(json: $0) }
        let partners = expected["partners"]!.arrayValue!.map { try! LocalPartner(json: $0) }
        #expect(vault.manifest.items == items)
        #expect(vault.manifest.partners == partners)
        for attachment in expected["attachments"]!.arrayValue! {
            let hash = attachment["hash"]!.stringValue!
            let object = try #require(objects.first { $0.hash == hash })
            let bytes = try VaultEngine.openObject(object, companyId: companyId, keyId: envelope.keyId, key: vault.key)
            #expect(VaultCrypto.sha256Hex(bytes) == hash)
            #expect(bytes.count == attachment["size"]!.intValue)
        }
    }

    @Test func publicRecordsMatchWebDocumentHashes() throws {
        let (envelope, objects) = try webBackup()
        let vault = try VaultEngine.verifyBackupV2(envelope: envelope, objects: objects, companyId: companyId, passphrase: passphrase)
        let records = expected["records"]!.arrayValue!
        #expect(records.count == 4)
        for record in records {
            let id = record["id"]!.stringValue!
            let transaction = try #require(vault.manifest.transaction(id))
            let swift = try VaultEngine.publicRecord(manifest: vault.manifest, transaction: transaction)
            // 웹 recordSchema.parse 결과와 키 순서·값까지 같은 JSON 이어야 한다.
            #expect(swift.json.serializedString == record.serializedString, "거래 \(id)")
        }
    }

    @Test func rejectsWrongPassphraseCompanyAndTampering() throws {
        let (envelope, objects) = try webBackup()
        #expect(throws: (any Error).self) {
            try VaultEngine.verifyBackupV2(envelope: envelope, objects: objects, companyId: companyId, passphrase: "a-different-passphrase-2026")
        }
        #expect(throws: (any Error).self) {
            try VaultEngine.verifyBackupV2(envelope: envelope, objects: objects, companyId: VaultCrypto.uuid(), passphrase: passphrase)
        }
        var tamperedEnvelope = envelope
        tamperedEnvelope.revision += 1
        #expect(throws: (any Error).self) {
            try VaultEngine.verifyBackupV2(envelope: tamperedEnvelope, objects: objects, companyId: companyId, passphrase: passphrase)
        }
        var tamperedObjects = objects
        tamperedObjects[0].ciphertext = "AAAA" + tamperedObjects[0].ciphertext.dropFirst(4)
        #expect(throws: (any Error).self) {
            try VaultEngine.verifyBackupV2(envelope: envelope, objects: tamperedObjects, companyId: companyId, passphrase: passphrase)
        }
        #expect(throws: (any Error).self) {
            try VaultEngine.verifyBackupV2(envelope: envelope, objects: Array(objects.dropLast()), companyId: companyId, passphrase: passphrase)
        }
    }

    @Test func opensLegacyV1Envelope() throws {
        guard case .v1(let envelope) = try VaultEngine.parseBackup(Fixtures.data("web-vault-v1")) else {
            Issue.record("v1 형식이 아닙니다"); return
        }
        let opened = try VaultEngine.openV1(envelope, companyId: companyId, passphrase: passphrase)
        #expect(opened.manifest.transactions.count == 2)
        #expect(opened.bytes.count == 1)
        #expect(throws: (any Error).self) { try VaultEngine.openV1(envelope, companyId: companyId, passphrase: "wrong-passphrase-0000") }
    }

    /// 품목·거래처 고치기·지우기 규칙이 웹(tests/masters.test.mjs)과 같은지: 보낸 거래가 쓰면 막고, 안 쓰면 지울 수 있다.
    @Test func masterUsageMatchesWebRule() throws {
        var manifest = VaultManifest(companyId: VaultCrypto.uuid())
        let sold = LocalItem(id: VaultCrypto.uuid(), name: "브레이크 패드", code: "BP-1", unit: "EA", spec: "")
        let draft = LocalItem(id: VaultCrypto.uuid(), name: "볼트", code: "", unit: "EA", spec: "")
        let unused = LocalItem(id: VaultCrypto.uuid(), name: "오타 품목", code: "", unit: "EA", spec: "")
        let buyer = LocalPartner(id: VaultCrypto.uuid(), name: "대성모빌리티", businessNumber: "9992223331", contact: "", terms: "")
        func transaction(_ itemId: String, published: Bool) throws -> LocalTransaction {
            LocalTransaction(id: VaultCrypto.uuid(), itemId: itemId, partnerId: buyer.id, kind: .outbound, quantity: "1", unitPrice: "100",
                             date: "2026-10-05", dueDate: "2026-11-04", memo: "", reason: "", previousId: nil, reasonCode: .initial,
                             nonce: try VaultCrypto.nonce(), attachments: [], createdAt: Timestamp.iso(), published: published)
        }
        manifest.items = [sold, draft, unused]
        manifest.partners = [buyer]
        manifest.transactions = [try transaction(sold.id, published: true), try transaction(draft.id, published: false)]
        #expect(manifest.usage(itemId: sold.id) == MasterUsage(transactions: 1, published: 1))
        #expect(!manifest.usage(itemId: sold.id).editable && !manifest.usage(itemId: sold.id).removable)
        #expect(manifest.usage(itemId: draft.id).editable && !manifest.usage(itemId: draft.id).removable)
        #expect(manifest.usage(itemId: unused.id).editable && manifest.usage(itemId: unused.id).removable)
        #expect(manifest.usage(itemId: unused.id).lockedReason == nil)
        #expect(!manifest.usage(partnerId: buyer.id).editable)
    }

    /// 웹의 수금·발주 기록: 앱이 열고 다시 저장해도 그대로 남고, 없는 장부에는 키를 만들지 않는다.
    @Test func keepsWebPaymentsAndOrders() throws {
        var manifest = VaultManifest(companyId: VaultCrypto.uuid())
        #expect(!manifest.json.objectKeys!.contains("payments") && !manifest.json.objectKeys!.contains("orders"))
        let partner = VaultCrypto.uuid()
        manifest.payments = [.object([("id", .string(VaultCrypto.uuid())), ("amount", .string("1000"))])]
        manifest.orders = [.object([("id", .string(VaultCrypto.uuid())), ("partnerId", .string(partner))])]
        let reopened = try VaultManifest(json: manifest.json)
        #expect(reopened.payments.count == 1 && reopened.orders.count == 1)
        #expect(reopened.json.objectKeys == manifest.json.objectKeys)
        #expect(!reopened.usage(partnerId: partner).removable && reopened.usage(partnerId: partner).editable)
    }

    /// 웹에서 올린 전자세금계산서 XML 은 앱에서도 같은 이름과 형식으로 읽는다.
    @Test func acceptsTaxInvoiceXmlLikeWeb() throws {
        let inspected = try DocumentInspector.inspect(name: "세금계산서.xml", bytes: Data("<?xml version=\"1.0\"?><TaxInvoice/>".utf8))
        #expect(inspected == DocumentInspector.Inspected(type: "application/xml", format: "XML"))
        #expect(throws: (any Error).self) { try DocumentInspector.inspect(name: "a.xml", bytes: Data("<!DOCTYPE a><a/>".utf8)) }
        #expect(throws: (any Error).self) { try DocumentInspector.inspect(name: "a.xml", bytes: Data("plain".utf8)) }
    }

    /// 암구문 바꾸기: 지금 암구문이 틀리면 그대로 두고, 바꾸면 새 키로만 열리며 예전 키 원본 파일이 남지 않는다(웹 시험과 같은 기준).
    @Test func passphraseChangeResealsEverythingAndDropsOldKeyFiles() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "vault-rekey-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let company = VaultCrypto.uuid()
        let (oldSecret, newSecret) = ("old-swift-passphrase-2026!", "new-swift-passphrase-2026!")
        let store = VaultStore(namespace: "\(company):\(VaultCrypto.uuid())", root: root)
        let salt = try VaultCrypto.randomBytes(16).base64EncodedString()
        let key = try VaultCrypto.deriveKey(passphrase: oldSecret, saltBase64: salt)
        let keyId = VaultCrypto.keyId(salt: salt)
        let pdf = try PendingFile(name: "명세서.pdf", bytes: Data("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\nREKEY".utf8))
        var manifest = VaultManifest(companyId: company)
        manifest.documents = [pdf.reference]
        let envelope = try VaultEngine.sealManifest(manifest, key: key, salt: salt, revision: 0)
        let object = try VaultEngine.sealObject(bytes: pdf.bytes, hash: pdf.hash, companyId: company, keyId: keyId, key: key)
        try await store.commit(envelope: envelope, newObjects: [object], keep: manifest.referencedHashes, expectedRevision: nil)
        let opened = OpenedVault(manifest: manifest, key: key, envelope: envelope)

        await #expect(throws: (any Error).self) {
            _ = try await VaultSession.rekey(store: store, companyId: company, vault: opened, current: "wrong-swift-passphrase-2026", next: newSecret)
        }
        await #expect(throws: (any Error).self) {
            _ = try await VaultSession.rekey(store: store, companyId: company, vault: opened, current: oldSecret, next: oldSecret)
        }
        #expect(await store.hasObject(keyId: keyId, hash: pdf.hash))

        let rekeyed = try await VaultSession.rekey(store: store, companyId: company, vault: opened, current: oldSecret, next: newSecret)
        #expect(rekeyed.envelope.keyId != keyId && rekeyed.envelope.revision == 1)
        #expect(!(await store.hasObject(keyId: keyId, hash: pdf.hash)))
        guard case .v2(let stored)? = try await store.loadEnvelope() else { Issue.record("저장된 목록이 없습니다"); return }
        #expect(throws: (any Error).self) {
            _ = try VaultEngine.openManifest(stored, companyId: company, key: VaultCrypto.deriveKey(passphrase: oldSecret, saltBase64: stored.salt))
        }
        let newKey = try VaultCrypto.deriveKey(passphrase: newSecret, saltBase64: stored.salt)
        let reopened = try VaultEngine.openManifest(stored, companyId: company, key: newKey)
        #expect(reopened.documents == manifest.documents && reopened.activity.last?.action == "vault.passphrase_changed")
        let resealed = try #require(await store.readObject(keyId: stored.keyId, hash: pdf.hash))
        #expect(try VaultEngine.openObject(resealed, companyId: company, keyId: stored.keyId, key: newKey) == pdf.bytes)
    }

    /// iOS 가 처음부터 만든 보관함을 웹 코드가 열 수 있는지: 백업과 기대값을 MOARC_FIXTURE_OUT 에 쓴다.
    /// 이어서 `node scripts/ios-vault-fixtures.mjs verify <경로>` 로 웹 쪽 검증을 한다.
    @Test func swiftVaultRoundTripsThroughDiskAndBackup() async throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "vault-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let company = VaultCrypto.uuid()
        let secret = "swift-made-passphrase-2026!"
        let store = VaultStore(namespace: "\(company):\(VaultCrypto.uuid())", root: root)
        let salt = try VaultCrypto.randomBytes(16).base64EncodedString()
        let key = try VaultCrypto.deriveKey(passphrase: secret, saltBase64: salt)
        let keyId = VaultCrypto.keyId(salt: salt)

        var manifest = VaultManifest(companyId: company)
        let item = LocalItem(id: VaultCrypto.uuid(), name: "볼트 \"M8\" \\ 줄\n바꿈", code: "B-8", unit: "EA", spec: "U+2028\u{2028}")
        let partner = LocalPartner(id: VaultCrypto.uuid(), name: "대성모빌리티(주)", businessNumber: "9992223331", contact: "제어\u{1}문자", terms: "60일")
        let pdf = try PendingFile(name: "명세서.pdf", bytes: Data("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\nSWIFT".utf8))
        let png = try PendingFile(name: "사진.png", bytes: Data([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]))
        manifest.items = [item]
        manifest.partners = [partner]
        manifest.documents = [pdf.reference]
        let inbound = LocalTransaction(id: VaultCrypto.uuid(), itemId: item.id, partnerId: nil, kind: .inbound, quantity: "50", unitPrice: "0",
                                       date: "2026-10-01", dueDate: "2026-10-01", memo: "", reason: "", previousId: nil, reasonCode: .initial,
                                       nonce: try VaultCrypto.nonce(), attachments: [], createdAt: Timestamp.iso(), published: false)
        let outbound = LocalTransaction(id: VaultCrypto.uuid(), itemId: item.id, partnerId: partner.id, kind: .outbound, quantity: "7.5", unitPrice: "1333.3333",
                                        date: "2026-10-02", dueDate: "2026-11-30", memo: "이모지 😀", reason: "", previousId: nil, reasonCode: .initial,
                                        nonce: try VaultCrypto.nonce(), attachments: [pdf.reference, png.reference], createdAt: Timestamp.iso(), published: false)
        manifest.transactions = [inbound, outbound]
        manifest.activity = [ActivityEntry(at: Timestamp.iso(), action: "transaction.created", id: outbound.id)]
        #expect(try manifest.balance(for: item.id) == 425_000) // 50 - 7.5 = 42.5 (소수 4자리)

        let objects = try [pdf, png].map { try VaultEngine.sealObject(bytes: $0.bytes, hash: $0.hash, companyId: company, keyId: keyId, key: key) }
        let envelope = try VaultEngine.sealManifest(manifest, key: key, salt: salt, revision: 0)
        try await store.commit(envelope: envelope, newObjects: objects, keep: manifest.referencedHashes, expectedRevision: nil)
        // 같은 변경번호로 다시 쓰면 충돌로 거부한다(CAS).
        await #expect(throws: VaultStore.Failure.self) {
            try await store.commit(envelope: envelope, newObjects: [], keep: manifest.referencedHashes, expectedRevision: nil)
        }

        // 디스크에서 다시 읽기
        guard case .v2(let stored)? = try await store.loadEnvelope() else { Issue.record("저장된 목록이 없습니다"); return }
        let reopened = try VaultEngine.openManifest(stored, companyId: company, key: VaultCrypto.deriveKey(passphrase: secret, saltBase64: stored.salt))
        #expect(reopened == manifest)

        // 백업 파일 → 다시 열기
        let backupURL = root.appending(path: "backup.json")
        try await store.exportBackup(to: backupURL)
        let backupData = try Data(contentsOf: backupURL)
        #expect(!String(decoding: backupData, as: UTF8.self).contains("볼트"))
        guard case .v2(let backupEnvelope, let backupObjects) = try VaultEngine.parseBackup(backupData) else { Issue.record("백업 형식"); return }
        let restored = try VaultEngine.verifyBackupV2(envelope: backupEnvelope, objects: backupObjects, companyId: company, passphrase: secret)
        #expect(restored.manifest == manifest)

        let record = try VaultEngine.publicRecord(manifest: manifest, transaction: outbound)
        #expect(record.amount == "9999.9998") // 7.5 × 1333.3333 = 9999.99975 → 소수 4자리 반올림 (웹 multiplyMoney)
        try record.validate()

        if let out = ProcessInfo.processInfo.environment["MOARC_FIXTURE_OUT"], !out.isEmpty {
            let directory = URL(filePath: out, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try backupData.write(to: directory.appending(path: "ios-vault-backup.json"))
            let sidecar = JSONValue.object([
                ("companyId", .string(company)), ("passphrase", .string(secret)),
                ("counts", .object([("items", .int(1)), ("transactions", .int(2)), ("documents", .int(1))])),
                ("records", .array([record.json])),
            ])
            try sidecar.serialized.write(to: directory.appending(path: "ios-vault-expected.json"))
        }
    }

    @Test func keyDerivationMatchesWebCryptoVector() throws {
        // RFC 8018 형식의 PBKDF2-HMAC-SHA256 결과를 웹 Web Crypto 와 같은 입력으로 확인한다.
        // (node -e "crypto.pbkdf2Sync('ios-fixture-passphrase-2026!', Buffer.alloc(16,1), 600000, 32, 'sha256').toString('hex')")
        let salt = Data(repeating: 1, count: 16).base64EncodedString()
        let key = try VaultCrypto.deriveKey(passphrase: "ios-fixture-passphrase-2026!", saltBase64: salt)
        #expect(key.rawData.map { String(format: "%02x", $0) }.joined() == PBKDF2Vector.expectedHex)
    }
}

@Suite("JSON 직렬화")
struct JSONValueTests {
    @Test func matchesJavaScriptStringify() throws {
        let cases = try #require(Fixtures.json("json-stringify").arrayValue)
        #expect(cases.count >= 9)
        for entry in cases {
            let value = try #require(entry["value"])
            let serialized = try #require(entry["serialized"]?.stringValue)
            #expect(value.serializedString == serialized)
        }
    }

    @Test func rejectsDuplicateKeysAndMalformedInput() {
        #expect(throws: JSONValue.ParseError.duplicateKey("a")) { try JSONValue.parse(#"{"a":1,"a":2}"#) }
        #expect(throws: (any Error).self) { try JSONValue.parse("{\"a\":1,}") }
        #expect(throws: (any Error).self) { try JSONValue.parse("[01]") }
        #expect(throws: (any Error).self) { try JSONValue.parse("\"\u{1}\"") }
        #expect(throws: (any Error).self) { try JSONValue.parse(String(repeating: "[", count: 100) + String(repeating: "]", count: 100)) }
        #expect(throws: (any Error).self) { try JSONValue.parse(#""\ud800""#) }
    }

    @Test func preservesKeyOrderAndNumberLiterals() throws {
        let text = #"{"z":1,"a":[600000,-1.5e3,null],"m":{"k":"é\/"}}"#
        let value = try JSONValue.parse(text)
        #expect(value.objectKeys == ["z", "a", "m"])
        #expect(value.serializedString == #"{"z":1,"a":[600000,-1.5e3,null],"m":{"k":"é/"}}"#)
    }
}

/// Node crypto.pbkdf2Sync 와 Web Crypto deriveBits 가 같은 값을 냈다(2026-10-02 확인).
enum PBKDF2Vector {
    static let expectedHex = "d930197fb3ff9add20cc4a0202700c94340c438b23e68a028026ec2f390484fb"
}
