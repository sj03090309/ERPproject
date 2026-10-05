import Foundation

/// 서버가 보유한 거래 최소정보. 품목·수량·단가·원본은 포함하지 않는다.
/// lib/security/workspace.ts 의 LedgerEvent 와 같은 형태(snake_case → camelCase).
struct LedgerEvent: Codable, Sendable, Hashable, Identifiable {
    enum ReasonCode: String, Codable, Sendable { case initial, correction, cancellation }

    let id: String
    let supplierId: String
    let buyerId: String
    let supplierNumber: String
    let buyerNumber: String
    let amount: String
    let deliveredOn: String
    let dueOn: String
    let previousId: String?
    let reasonCode: ReasonCode
    let documentHash: String
    let evidenceHashes: [String]
    let createdBy: String
    let createdAt: String
    let eventHash: String
}

struct Decision: Codable, Sendable, Hashable {
    enum Kind: String, Codable, Sendable { case confirmed, disputed }
    let eventId: String
    let decision: Kind
    let reasonCode: String
    let decidedAt: String
    let actorId: String
}

struct WorkspaceState: Codable, Sendable, Equatable {
    let events: [LedgerEvent]
    let decisions: [Decision]
    let truncated: Bool?
}

struct Member: Codable, Sendable, Hashable, Identifiable {
    enum Role: String, Codable, Sendable { case admin, staff }
    let id: String
    let name: String
    let email: String
    let role: Role
    let isActive: Bool
}

struct SecurityEvent: Codable, Sendable, Hashable, Identifiable {
    let id: Int64
    let action: String
    let actorId: String
    let resourceId: String?
    let occurredAt: String
    let eventHash: String
    let previousHash: String
}

/// 상대방 확인 결과 사유. lib/security/workspace.ts 의 decide 스키마와 같은 값.
enum DecisionReason: String, CaseIterable, Sendable, Identifiable {
    case accepted, amount, date, notReceived = "not_received", other

    var id: String { rawValue }
    var decision: Decision.Kind { self == .accepted ? .confirmed : .disputed }
    var label: String {
        switch self {
        case .accepted: "맞아요"
        case .amount: "금액이 달라요"
        case .date: "날짜가 달라요"
        case .notReceived: "물건을 받지 못했어요"
        case .other: "다른 문제가 있어요"
        }
    }

    static func label(for code: String) -> String {
        DecisionReason(rawValue: code)?.label ?? "다른 문제가 있어요"
    }
}

/// 서버에 등록하는 거래 최소정보 (lib/security/workspace.ts recordSchema)
struct PublicRecord: Sendable, Equatable {
    let id: String
    let buyerNumber: String
    let amount: String
    let deliveredOn: String
    let dueOn: String
    let previousId: String?
    let reasonCode: LedgerEvent.ReasonCode
    let documentHash: String
    let evidenceHashes: [String]

    /// recordSchema 와 같은 검사. 서버도 다시 검사하지만 잘못된 요청을 보내지 않게 미리 막는다.
    func validate() throws {
        let uuid = #"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"#
        let hash = #"^[0-9a-f]{64}$"#
        guard id.matches(uuid), previousId.map({ $0.matches(uuid) }) ?? true,
              buyerNumber.matches(#"^[0-9]{10}$"#), Money.isAmount(amount),
              CalendarDay.isValid(deliveredOn), CalendarDay.isValid(dueOn),
              documentHash.matches(hash), evidenceHashes.count <= 20, evidenceHashes.allSatisfy({ $0.matches(hash) })
        else { throw AppError.invalidRequest }
        guard dueOn >= deliveredOn else { throw AppError.message("만기일은 납품일 이후여야 합니다.") }
    }

    var json: JSONValue {
        .object([
            ("id", .string(id)), ("buyerNumber", .string(buyerNumber)), ("amount", .string(amount)),
            ("deliveredOn", .string(deliveredOn)), ("dueOn", .string(dueOn)),
            ("previousId", previousId.map(JSONValue.string) ?? .null), ("reasonCode", .string(reasonCode.rawValue)),
            ("documentHash", .string(documentHash)), ("evidenceHashes", .array(evidenceHashes.map(JSONValue.string))),
        ])
    }
}

/// 세션 확인 결과 (app/actions/auth.ts 의 security_profile 결과)
struct SessionProfile: Codable, Sendable, Equatable {
    struct Company: Codable, Sendable, Equatable {
        enum Kind: String, Codable, Sendable { case supplier, buyer, financialInstitution = "financial_institution" }
        let id: String
        let name: String
        let companyType: Kind
        let tier: Int?
        let businessRegistrationNumber: String
        let businessStartDate: String?
        let businessVerifiedAt: String?
        let institutionApproved: Bool
    }

    let id: String
    let companyId: String
    let name: String
    let email: String
    let role: Member.Role
    let companies: Company

    var company: Company { companies }
    var isAdmin: Bool { role == .admin }
    var isBuyer: Bool { companies.companyType == .buyer }
    /// 기기 보관함 이름공간. 웹과 같은 `${companyId}:${userId}`.
    var vaultNamespace: String { "\(companies.id):\(id)" }
}
