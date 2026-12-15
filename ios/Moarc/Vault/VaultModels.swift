import Foundation

/// 보관함 자료 형식. lib/local/vault.ts 의 zod 스키마와 같은 키·검사·키 순서를 쓴다.
///
/// 웹이 이 자료를 다시 열 때 strictObject 로 검사하므로, 스키마에 없는 키를 쓰지 않는다.
/// 키 순서는 zod 출력 순서(스키마 선언 순서)와 같게 둔다. 거래 commitment 해시가 이 순서에 의존한다.
struct VaultFormatError: LocalizedError {
    let field: String
    var errorDescription: String? { "보관함 자료 형식이 올바르지 않습니다. (\(field))" }
}

enum VaultLimits {
    static let maxFileBytes = 10 * 1024 * 1024
    static let maxBatchFiles = 20
    static let maxBatchBytes = 40 * 1024 * 1024
    static let maxAttachmentsPerTransaction = 20
    static let maxManifestBytes = 64 * 1024 * 1024
    /// 기기 작업 기록 상한 (웹 VAULT_ACTIVITY_LIMIT 와 같은 값). 넘으면 보관함을 열 수 없으므로 저장할 때 최근 기록만 남긴다.
    static let maxActivity = 100_000
}

enum VaultPatterns {
    static let uuid = #"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"#
    static let hash = #"^[0-9a-f]{64}$"#
    /// zod v4 z.iso.datetime() 기본값: UTC(Z)만, 초·소수초 선택
    static let datetime = #"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?Z$"#
}

/// 엄격한 객체 읽기 도우미
struct JSONObjectReader {
    let value: JSONValue
    let context: String

    init(_ value: JSONValue, context: String, strictKeys: Set<String>? = nil) throws {
        guard let keys = value.objectKeys else { throw VaultFormatError(field: context) }
        if let strictKeys, let unknown = keys.first(where: { !strictKeys.contains($0) }) {
            throw VaultFormatError(field: "\(context).\(unknown)")
        }
        self.value = value
        self.context = context
    }

    func raw(_ key: String) throws -> JSONValue {
        guard let value = value[key] else { throw VaultFormatError(field: "\(context).\(key)") }
        return value
    }

    func string(_ key: String, max: Int = .max, min: Int = 0, pattern: String? = nil) throws -> String {
        guard let text = try raw(key).stringValue, text.utf16.count <= max, text.utf16.count >= min,
              pattern.map({ text.matches($0) }) ?? true else { throw VaultFormatError(field: "\(context).\(key)") }
        return text
    }

    /// 키가 반드시 있고 값은 문자열 또는 null (zod .nullable())
    func nullableString(_ key: String, pattern: String) throws -> String? {
        let value = try raw(key)
        if value.isNull { return nil }
        return try string(key, pattern: pattern)
    }

    /// 키가 없을 수 있음 (zod .optional())
    func optionalString(_ key: String, max: Int = .max, pattern: String? = nil) throws -> String? {
        guard value[key] != nil else { return nil }
        return try string(key, max: max, pattern: pattern)
    }

    func int(_ key: String, range: ClosedRange<Int>) throws -> Int {
        guard let number = try raw(key).intValue, range.contains(number) else { throw VaultFormatError(field: "\(context).\(key)") }
        return number
    }

    func optionalInt(_ key: String, range: ClosedRange<Int>) throws -> Int? {
        guard value[key] != nil else { return nil }
        return try int(key, range: range)
    }

    func bool(_ key: String) throws -> Bool {
        guard let flag = try raw(key).boolValue else { throw VaultFormatError(field: "\(context).\(key)") }
        return flag
    }

    func array(_ key: String, max: Int) throws -> [JSONValue] {
        guard let items = try raw(key).arrayValue, items.count <= max else { throw VaultFormatError(field: "\(context).\(key)") }
        return items
    }
}

// MARK: - 자료 모델

struct LocalItem: Sendable, Equatable, Identifiable, Hashable {
    var id: String
    var name: String
    var code: String
    var unit: String
    var spec: String

    init(id: String, name: String, code: String, unit: String, spec: String) {
        self.id = id; self.name = name; self.code = code; self.unit = unit; self.spec = spec
    }

    init(json: JSONValue) throws {
        let reader = try JSONObjectReader(json, context: "items", strictKeys: ["id", "name", "code", "unit", "spec"])
        id = try reader.string("id", pattern: VaultPatterns.uuid)
        name = try reader.string("name", max: 1000, min: 1)
        code = try reader.string("code", max: 1000)
        unit = try reader.string("unit", max: 1000)
        spec = try reader.string("spec", max: 1000)
    }

    var json: JSONValue {
        .object([("id", .string(id)), ("name", .string(name)), ("code", .string(code)), ("unit", .string(unit)), ("spec", .string(spec))])
    }
}

struct LocalPartner: Sendable, Equatable, Identifiable, Hashable {
    var id: String
    var name: String
    /// 사업자등록번호 10자리 또는 빈 값
    var businessNumber: String
    var contact: String
    var terms: String

    init(id: String, name: String, businessNumber: String, contact: String, terms: String) {
        self.id = id; self.name = name; self.businessNumber = businessNumber; self.contact = contact; self.terms = terms
    }

    init(json: JSONValue) throws {
        let reader = try JSONObjectReader(json, context: "partners", strictKeys: ["id", "name", "businessNumber", "contact", "terms"])
        id = try reader.string("id", pattern: VaultPatterns.uuid)
        name = try reader.string("name", max: 1000, min: 1)
        businessNumber = try reader.string("businessNumber", pattern: #"^([0-9]{10})?$"#)
        contact = try reader.string("contact", max: 1000)
        terms = try reader.string("terms", max: 1000)
    }

    var json: JSONValue {
        .object([("id", .string(id)), ("name", .string(name)), ("businessNumber", .string(businessNumber)),
                 ("contact", .string(contact)), ("terms", .string(terms))])
    }
}

/// 원본 파일 참조. 바이트는 암호화 객체로 따로 저장한다(manifest 에는 넣지 않음).
struct AttachmentRef: Sendable, Equatable, Identifiable, Hashable {
    var id: String
    var name: String
    var type: String
    var hash: String
    var format: String?
    var registeredAt: String?
    var size: Int?

    init(id: String, name: String, type: String, hash: String, format: String?, registeredAt: String?, size: Int?) {
        self.id = id; self.name = name; self.type = type; self.hash = hash
        self.format = format; self.registeredAt = registeredAt; self.size = size
    }

    /// manifest 형식 (bytes 없음). `allowBytes` 는 v1 전체 자료를 읽을 때만 쓴다.
    init(json: JSONValue, context: String, allowBytes: Bool = false) throws {
        var keys: Set<String> = ["id", "name", "type", "hash", "format", "registeredAt", "size"]
        if allowBytes { keys.insert("bytes") }
        let reader = try JSONObjectReader(json, context: context, strictKeys: keys)
        id = try reader.string("id", pattern: VaultPatterns.uuid)
        name = try reader.string("name", max: 1000)
        type = try reader.string("type", max: 1000)
        hash = try reader.string("hash", pattern: VaultPatterns.hash)
        format = try reader.optionalString("format", max: 10)
        registeredAt = try reader.optionalString("registeredAt", pattern: VaultPatterns.datetime)
        size = try reader.optionalInt("size", range: 0...VaultLimits.maxFileBytes)
    }

    var json: JSONValue {
        var members: [(String, JSONValue)] = [("id", .string(id)), ("name", .string(name)), ("type", .string(type)), ("hash", .string(hash))]
        if let format { members.append(("format", .string(format))) }
        if let registeredAt { members.append(("registeredAt", .string(registeredAt))) }
        if let size { members.append(("size", .int(size))) }
        return .object(members)
    }
}

struct LocalTransaction: Sendable, Equatable, Identifiable, Hashable {
    enum Kind: String, Sendable, CaseIterable { case inbound, outbound, adjustment }

    var id: String
    var itemId: String
    var partnerId: String?
    var kind: Kind
    var quantity: String
    var unitPrice: String
    var date: String
    var dueDate: String
    var memo: String
    var reason: String
    var previousId: String?
    var reasonCode: LedgerEvent.ReasonCode
    var nonce: String
    var attachments: [AttachmentRef]
    var createdAt: String
    var published: Bool

    init(id: String, itemId: String, partnerId: String?, kind: Kind, quantity: String, unitPrice: String, date: String,
         dueDate: String, memo: String, reason: String, previousId: String?, reasonCode: LedgerEvent.ReasonCode,
         nonce: String, attachments: [AttachmentRef], createdAt: String, published: Bool) {
        self.id = id; self.itemId = itemId; self.partnerId = partnerId; self.kind = kind; self.quantity = quantity
        self.unitPrice = unitPrice; self.date = date; self.dueDate = dueDate; self.memo = memo; self.reason = reason
        self.previousId = previousId; self.reasonCode = reasonCode; self.nonce = nonce; self.attachments = attachments
        self.createdAt = createdAt; self.published = published
    }

    init(json: JSONValue, allowBytes: Bool = false) throws {
        let reader = try JSONObjectReader(json, context: "transactions", strictKeys: [
            "id", "itemId", "partnerId", "kind", "quantity", "unitPrice", "date", "dueDate", "memo", "reason",
            "previousId", "reasonCode", "nonce", "attachments", "createdAt", "published",
        ])
        id = try reader.string("id", pattern: VaultPatterns.uuid)
        itemId = try reader.string("itemId", pattern: VaultPatterns.uuid)
        partnerId = try reader.nullableString("partnerId", pattern: VaultPatterns.uuid)
        guard let kind = Kind(rawValue: try reader.string("kind")) else { throw VaultFormatError(field: "transactions.kind") }
        self.kind = kind
        quantity = try reader.string("quantity", pattern: Money.quantityPattern)
        unitPrice = try reader.string("unitPrice", pattern: Money.unitPricePattern)
        date = try reader.string("date")
        dueDate = try reader.string("dueDate")
        guard CalendarDay.isValid(date), CalendarDay.isValid(dueDate) else { throw VaultFormatError(field: "transactions.date") }
        memo = try reader.string("memo", max: 1000)
        reason = try reader.string("reason", max: 1000)
        previousId = try reader.nullableString("previousId", pattern: VaultPatterns.uuid)
        guard let reasonCode = LedgerEvent.ReasonCode(rawValue: try reader.string("reasonCode")) else {
            throw VaultFormatError(field: "transactions.reasonCode")
        }
        self.reasonCode = reasonCode
        nonce = try reader.string("nonce", min: 32)
        attachments = try reader.array("attachments", max: VaultLimits.maxAttachmentsPerTransaction)
            .map { try AttachmentRef(json: $0, context: "transactions.attachments", allowBytes: allowBytes) }
        createdAt = try reader.string("createdAt", pattern: VaultPatterns.datetime)
        published = try reader.bool("published")
    }

    var json: JSONValue {
        .object([
            ("id", .string(id)), ("itemId", .string(itemId)), ("partnerId", partnerId.map(JSONValue.string) ?? .null),
            ("kind", .string(kind.rawValue)), ("quantity", .string(quantity)), ("unitPrice", .string(unitPrice)),
            ("date", .string(date)), ("dueDate", .string(dueDate)), ("memo", .string(memo)), ("reason", .string(reason)),
            ("previousId", previousId.map(JSONValue.string) ?? .null), ("reasonCode", .string(reasonCode.rawValue)),
            ("nonce", .string(nonce)), ("attachments", .array(attachments.map(\.json))),
            ("createdAt", .string(createdAt)), ("published", .bool(published)),
        ])
    }
}

struct ActivityEntry: Sendable, Equatable {
    var at: String
    var action: String
    var id: String?

    init(at: String, action: String, id: String?) { self.at = at; self.action = action; self.id = id }

    /// z.object (strict 아님): 모르는 키는 버린다.
    init(json: JSONValue) throws {
        let reader = try JSONObjectReader(json, context: "activity")
        at = try reader.string("at", pattern: VaultPatterns.datetime)
        action = try reader.string("action", max: 1000)
        id = try reader.optionalString("id")
    }

    var json: JSONValue {
        var members: [(String, JSONValue)] = [("at", .string(at)), ("action", .string(action))]
        if let id { members.append(("id", .string(id))) }
        return .object(members)
    }
}

/// 과거 서버 자료 이관 기록 (웹에서만 만든다). 원문 payload 는 그대로 보존한다.
struct LegacyEntry: Sendable, Equatable {
    var exportId: String
    var payloadHash: String
    var payload: JSONValue
    var blobs: [AttachmentRef]

    init(json: JSONValue, allowBytes: Bool = false) throws {
        let reader = try JSONObjectReader(json, context: "legacy")
        exportId = try reader.string("exportId", pattern: VaultPatterns.uuid)
        payloadHash = try reader.string("payloadHash")
        payload = json["payload"] ?? .null
        blobs = try reader.array("blobs", max: .max).map { try AttachmentRef(json: $0, context: "legacy.blobs", allowBytes: allowBytes) }
    }

    var json: JSONValue {
        .object([("exportId", .string(exportId)), ("payloadHash", .string(payloadHash)), ("payload", payload), ("blobs", .array(blobs.map(\.json)))])
    }
}

/// 보관함 목록(manifest). 원본 바이트를 제외한 장부 전체.
struct VaultManifest: Sendable, Equatable {
    var companyId: String
    var items: [LocalItem] = []
    var partners: [LocalPartner] = []
    var transactions: [LocalTransaction] = []
    var documents: [AttachmentRef] = []
    /// 웹의 파일 가져오기 대기열. 앱은 수정하지 않고 그대로 보존한다.
    var imports: [JSONValue] = []
    /// 웹의 수금·발주 기록. 앱은 수정하지 않고 그대로 보존한다. 비어 있으면 저장할 때 키를 넣지 않는다.
    var payments: [JSONValue] = []
    var orders: [JSONValue] = []
    var legacy: [LegacyEntry] = []
    var activity: [ActivityEntry] = []

    init(companyId: String) { self.companyId = companyId }

    init(json: JSONValue, allowBytes: Bool = false) throws {
        let reader = try JSONObjectReader(json, context: "vault", strictKeys: [
            "version", "companyId", "items", "partners", "transactions", "documents", "imports", "payments", "orders", "legacy", "activity",
        ])
        guard try reader.int("version", range: 1...1) == 1 else { throw VaultFormatError(field: "version") }
        companyId = try reader.string("companyId", pattern: VaultPatterns.uuid)
        items = try reader.array("items", max: 10_000).map(LocalItem.init(json:))
        partners = try reader.array("partners", max: 10_000).map(LocalPartner.init(json:))
        transactions = try reader.array("transactions", max: 50_000).map { try LocalTransaction(json: $0, allowBytes: allowBytes) }
        documents = try reader.array("documents", max: 1_000).map { try AttachmentRef(json: $0, context: "documents", allowBytes: allowBytes) }
        // imports 는 zod default([]) : 없으면 빈 배열
        if json["imports"] != nil {
            imports = try reader.array("imports", max: 1_000)
            guard imports.allSatisfy({ $0.objectKeys != nil }) else { throw VaultFormatError(field: "imports") }
        }
        if json["payments"] != nil {
            payments = try reader.array("payments", max: 50_000)
            guard payments.allSatisfy({ $0.objectKeys != nil }) else { throw VaultFormatError(field: "payments") }
        }
        if json["orders"] != nil {
            orders = try reader.array("orders", max: 10_000)
            guard orders.allSatisfy({ $0.objectKeys != nil }) else { throw VaultFormatError(field: "orders") }
        }
        legacy = try reader.array("legacy", max: 20).map { try LegacyEntry(json: $0, allowBytes: allowBytes) }
        activity = try reader.array("activity", max: VaultLimits.maxActivity).map(ActivityEntry.init(json:))
    }

    var json: JSONValue {
        var fields: [(String, JSONValue)] = [
            ("version", .int(1)), ("companyId", .string(companyId)),
            ("items", .array(items.map(\.json))), ("partners", .array(partners.map(\.json))),
            ("transactions", .array(transactions.map(\.json))), ("documents", .array(documents.map(\.json))),
            ("imports", .array(imports)),
        ]
        if !payments.isEmpty { fields.append(("payments", .array(payments))) }
        if !orders.isEmpty { fields.append(("orders", .array(orders))) }
        fields.append(("legacy", .array(legacy.map(\.json))))
        fields.append(("activity", .array(activity.map(\.json))))
        return .object(fields)
    }

    /// 모든 참조 원본 (같은 해시는 하나)
    var referencedHashes: Set<String> {
        Set(documents.map(\.hash) + transactions.flatMap { $0.attachments.map(\.hash) } + legacy.flatMap { $0.blobs.map(\.hash) })
    }

    var allAttachmentRefs: [AttachmentRef] {
        documents + transactions.flatMap(\.attachments) + legacy.flatMap(\.blobs)
    }

    func item(_ id: String) -> LocalItem? { items.first { $0.id == id } }
    func partner(_ id: String?) -> LocalPartner? { id.flatMap { id in partners.first { $0.id == id } } }
    func transaction(_ id: String) -> LocalTransaction? { transactions.first { $0.id == id } }

    /// 다른 기록이 정정·취소한 거래 ID
    var supersededIds: Set<String> { Set(transactions.compactMap(\.previousId)) }

    /// 품목별 기기 재고 (웹 addRecord 의 재고 검사와 같은 규칙)
    func balance(for itemId: String, including extra: LocalTransaction? = nil) throws -> Int128 {
        let all = transactions + (extra.map { [$0] } ?? [])
        let superseded = Set(all.compactMap(\.previousId))
        var balance: Int128 = 0
        for transaction in all where transaction.itemId == itemId && !superseded.contains(transaction.id) && transaction.reasonCode != .cancellation {
            let scaled = try Money.scaledQuantity(transaction.quantity)
            balance += transaction.kind == .outbound ? -scaled : scaled
        }
        return balance
    }
}

extension Money {
    /// lib/local/vault.ts scaledQuantity (음수 허용)
    static func scaledQuantity(_ input: String) throws -> Int128 {
        guard input.matches(#"^-?(0|[1-9][0-9]*)(\.[0-9]{1,4})?$"#) else { throw AppError.message("수량 형식이 올바르지 않습니다.") }
        let negative = input.hasPrefix("-")
        let value = try scaled(negative ? String(input.dropFirst()) : input, pattern: #"^(0|[1-9][0-9]{0,30})(\.[0-9]{1,4})?$"#)
        return negative ? -value : value
    }
}

// MARK: - 암호화 봉투 형식

struct EnvelopeV2: Sendable, Equatable {
    var companyId: String
    var revision: Int
    var salt: String
    var keyId: String
    var iv: String
    var ciphertext: String
    var objectCount: Int

    init(companyId: String, revision: Int, salt: String, keyId: String, iv: String, ciphertext: String, objectCount: Int) {
        self.companyId = companyId; self.revision = revision; self.salt = salt; self.keyId = keyId
        self.iv = iv; self.ciphertext = ciphertext; self.objectCount = objectCount
    }

    init(json: JSONValue) throws {
        let reader = try JSONObjectReader(json, context: "envelope", strictKeys: [
            "format", "companyId", "revision", "salt", "keyId", "iv", "ciphertext", "iterations", "objectCount",
        ])
        guard try reader.string("format") == "napum-vault-v2" else { throw VaultFormatError(field: "envelope.format") }
        companyId = try reader.string("companyId", pattern: VaultPatterns.uuid)
        revision = try reader.int("revision", range: 0...Int(Int32.max))
        salt = try reader.string("salt", max: 32)
        keyId = try reader.string("keyId", pattern: VaultPatterns.hash)
        iv = try reader.string("iv", max: 24)
        ciphertext = try reader.string("ciphertext", max: 90_000_000)
        guard try reader.int("iterations", range: 600_000...600_000) == 600_000 else { throw VaultFormatError(field: "envelope.iterations") }
        objectCount = try reader.int("objectCount", range: 0...100_000)
    }

    var json: JSONValue {
        .object([
            ("format", .string("napum-vault-v2")), ("companyId", .string(companyId)), ("revision", .int(revision)),
            ("salt", .string(salt)), ("keyId", .string(keyId)), ("iv", .string(iv)), ("ciphertext", .string(ciphertext)),
            ("iterations", .int(VaultCrypto.iterations)), ("objectCount", .int(objectCount)),
        ])
    }
}

struct EnvelopeV1: Sendable, Equatable {
    var companyId: String
    var revision: Int
    var salt: String
    var iv: String
    var ciphertext: String

    init(json: JSONValue) throws {
        let reader = try JSONObjectReader(json, context: "envelope", strictKeys: ["format", "companyId", "revision", "salt", "iv", "ciphertext", "iterations"])
        guard try reader.string("format") == "napum-vault-v1" else { throw VaultFormatError(field: "envelope.format") }
        companyId = try reader.string("companyId", pattern: VaultPatterns.uuid)
        revision = try reader.int("revision", range: 0...Int(Int32.max))
        salt = try reader.string("salt", max: 32)
        iv = try reader.string("iv", max: 24)
        ciphertext = try reader.string("ciphertext", max: 90_000_000)
        guard try reader.int("iterations", range: 600_000...600_000) == 600_000 else { throw VaultFormatError(field: "envelope.iterations") }
    }
}

struct EncryptedObject: Sendable, Equatable {
    var companyId: String
    var keyId: String
    var hash: String
    var size: Int
    var iv: String
    var ciphertext: String

    init(companyId: String, keyId: String, hash: String, size: Int, iv: String, ciphertext: String) {
        self.companyId = companyId; self.keyId = keyId; self.hash = hash; self.size = size; self.iv = iv; self.ciphertext = ciphertext
    }

    init(json: JSONValue) throws {
        let reader = try JSONObjectReader(json, context: "object", strictKeys: ["format", "companyId", "keyId", "hash", "size", "iv", "ciphertext"])
        guard try reader.string("format") == "napum-vault-object-v1" else { throw VaultFormatError(field: "object.format") }
        companyId = try reader.string("companyId", pattern: VaultPatterns.uuid)
        keyId = try reader.string("keyId", pattern: VaultPatterns.hash)
        hash = try reader.string("hash", pattern: VaultPatterns.hash)
        size = try reader.int("size", range: 0...VaultLimits.maxFileBytes)
        iv = try reader.string("iv", max: 24)
        ciphertext = try reader.string("ciphertext", max: 14_100_000)
    }

    var json: JSONValue {
        .object([
            ("format", .string("napum-vault-object-v1")), ("companyId", .string(companyId)), ("keyId", .string(keyId)),
            ("hash", .string(hash)), ("size", .int(size)), ("iv", .string(iv)), ("ciphertext", .string(ciphertext)),
        ])
    }
}

/// 품목·거래처 고치기·지우기 규칙 (웹 lib/local/masters.ts 와 같다).
/// 상대 회사에 보낸 거래의 증빙값(documentHash)은 그 거래의 품목·거래처 전체로 만들므로, 보낸 거래가 쓰는 항목은
/// 고치지도 지우지도 않는다. 보내지 않은 거래만 쓰면 고칠 수 있고, 어떤 거래도 쓰지 않으면 지울 수도 있다.
struct MasterUsage: Equatable, Sendable {
    let transactions: Int
    let published: Int
    /// 웹에서 적은 발주 기록이 쓰는 수.
    var orders: Int = 0
    var editable: Bool { published == 0 }
    var removable: Bool { transactions == 0 && orders == 0 }

    var lockedReason: String? {
        if published > 0 { return "상대 회사에 보낸 거래가 쓰고 있어 고치거나 지울 수 없습니다. 보낸 기록의 증빙값이 바뀌지 않게 하기 위해서입니다. 바뀐 내용은 새로 등록해 주세요." }
        if transactions > 0 { return "거래가 쓰고 있어 지울 수 없습니다. 내용은 고칠 수 있습니다." }
        if orders > 0 { return "발주 기록이 쓰고 있어 지울 수 없습니다. 내용은 고칠 수 있습니다." }
        return nil
    }
}

extension VaultManifest {
    func usage(itemId: String) -> MasterUsage {
        let used = transactions.filter { $0.itemId == itemId }
        return MasterUsage(transactions: used.count, published: used.filter(\.published).count, orders: orderCount("itemId", itemId))
    }

    func usage(partnerId: String) -> MasterUsage {
        let used = transactions.filter { $0.partnerId == partnerId }
        return MasterUsage(transactions: used.count, published: used.filter(\.published).count, orders: orderCount("partnerId", partnerId))
    }

    private func orderCount(_ key: String, _ id: String) -> Int {
        orders.filter { $0[key]?.stringValue == id }.count
    }
}
