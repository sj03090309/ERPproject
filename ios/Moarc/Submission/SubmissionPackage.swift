import Foundation

/// 금융기관 제출용 묶음 (lib/security/finance.ts financingPackage + financing-submission.ts 의 Swift 이식).
///
/// 같은 거래·같은 생성 시각이면 웹과 같은 `검증자료.json`·`거래목록.csv`·payloadHash·packageId 를 만든다.
/// 서버 거래 최소정보만 담는다. 품목·단가·원본 파일은 들어가지 않는다. 은행에 자동 전송하지 않는다.
struct SubmissionPacket: Sendable {
    let event: LedgerEvent
    let confirmation: Decision
    /// 오래된 기록 → 현재 기록 순서
    let lineage: [LedgerEvent]
}

enum SubmissionPackage {
    struct Archive: Sendable {
        let data: Data
        let filename: String
        let packageId: String
        let archiveHash: String
    }

    static let notice = "기업이 직접 제출하기 위해 생성한 거래 사실 증빙 자료입니다. 플랫폼은 은행에 자료를 자동 전송하지 않으며 대출 승인, 현재 채권 잔액 또는 회수 가능성을 보증하지 않습니다."

    // MARK: 묶을 거래 선택 (finance-panel collectLineage)

    static func lineage(of event: LedgerEvent, in events: [LedgerEvent]) throws -> [LedgerEvent] {
        let byId = Dictionary(events.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var result: [LedgerEvent] = []
        var visited = Set<String>()
        var cursor: LedgerEvent? = event
        while let current = cursor {
            guard visited.insert(current.id).inserted else { throw AppError.message("정정 이력이 순환하여 제출 자료를 만들 수 없습니다.") }
            result.insert(current, at: 0)
            guard let previous = current.previousId else { break }
            guard let next = byId[previous] else { throw AppError.message("직전 정정 기록이 없어 제출 자료를 만들 수 없습니다.") }
            cursor = next
        }
        return result
    }

    // MARK: 검증 (finance.ts validateSubmissionPacket)

    static func validate(_ packets: [SubmissionPacket], generatedAt: String, supplierId: String) throws {
        guard (1...20).contains(packets.count) else { throw AppError.message("제출 자료는 1~20건까지 묶을 수 있습니다.") }
        guard let generated = Timestamp.parse(generatedAt) else { throw AppError.message("자료 생성 시각이 올바르지 않습니다.") }
        guard Set(packets.map(\.event.id)).count == packets.count else { throw AppError.message("같은 거래가 중복되었습니다.") }
        // 납품일은 한국 날짜다. 생성 시각도 서울 날짜로 비교해야 자정~오전 9시에 오늘 납품을 미래로 오판하지 않는다.
        let generatedDay = CalendarDay.today(generated)
        for packet in packets {
            let event = packet.event, confirmation = packet.confirmation
            guard event.supplierId == supplierId else { throw AppError.message("현재 기업의 매출 거래만 제출 묶음에 포함할 수 있습니다.") }
            guard confirmation.eventId == event.id, confirmation.decision == .confirmed else { throw AppError.message("구매기업이 확인한 거래만 묶을 수 있습니다.") }
            guard event.reasonCode != .cancellation, (try? Money.scaled(event.amount)) ?? 0 > 0 else { throw AppError.message("취소 또는 0원 거래는 묶을 수 없습니다.") }
            guard CalendarDay.isValid(event.deliveredOn), CalendarDay.isValid(event.dueOn), event.dueOn >= event.deliveredOn else {
                throw AppError.message("납품일과 만기일이 올바르지 않습니다.")
            }
            guard event.deliveredOn <= generatedDay else { throw AppError.message("미래 납품 거래는 묶을 수 없습니다.") }
            guard let created = Timestamp.parse(event.createdAt), let decided = Timestamp.parse(confirmation.decidedAt),
                  created <= generated, decided <= generated else { throw AppError.message("거래 또는 확인 시각이 자료 생성 시각보다 늦습니다.") }
            guard event.documentHash.matches(VaultPatterns.hash), event.eventHash.matches(VaultPatterns.hash) else {
                throw AppError.message("거래 검증 해시 형식이 올바르지 않습니다.")
            }
            guard !event.evidenceHashes.isEmpty, event.evidenceHashes.allSatisfy({ $0.matches(VaultPatterns.hash) }) else {
                throw AppError.message("원본 증빙 해시가 없거나 형식이 올바르지 않습니다.")
            }
            // 정정 이력이 현재 거래에서 끊김 없이 이어져야 한다.
            let ids = packet.lineage.map(\.id)
            guard Set(ids).count == ids.count, ids.last == event.id else { throw AppError.message("정정 이력이 현재 거래와 연속으로 연결되지 않습니다.") }
            for (index, item) in packet.lineage.enumerated() {
                let expectedPrevious = index == 0 ? nil : packet.lineage[index - 1].id
                guard item.previousId == expectedPrevious else { throw AppError.message("정정 이력이 현재 거래와 연속으로 연결되지 않습니다.") }
            }
        }
        guard Set(packets.map(\.event.supplierNumber)).count == 1 else { throw AppError.message("하나의 공급기업 거래만 묶을 수 있습니다.") }
    }

    // MARK: 검증 자료 JSON (키 순서는 웹과 같음)

    static func eventJSON(_ event: LedgerEvent) -> JSONValue {
        .object([
            ("id", .string(event.id)), ("supplier_id", .string(event.supplierId)), ("buyer_id", .string(event.buyerId)),
            ("supplier_number", .string(event.supplierNumber)), ("buyer_number", .string(event.buyerNumber)),
            ("amount", .string(event.amount)), ("delivered_on", .string(event.deliveredOn)), ("due_on", .string(event.dueOn)),
            ("previous_id", event.previousId.map(JSONValue.string) ?? .null), ("reason_code", .string(event.reasonCode.rawValue)),
            ("document_hash", .string(event.documentHash)), ("evidence_hashes", .array(event.evidenceHashes.map(JSONValue.string))),
            ("created_by", .string(event.createdBy)), ("created_at", .string(event.createdAt)), ("event_hash", .string(event.eventHash)),
        ])
    }

    static func decisionJSON(_ decision: Decision) -> JSONValue {
        .object([
            ("event_id", .string(decision.eventId)), ("decision", .string(decision.decision.rawValue)),
            ("reason_code", .string(decision.reasonCode)), ("decided_at", .string(decision.decidedAt)), ("actor_id", .string(decision.actorId)),
        ])
    }

    static func payload(_ packets: [SubmissionPacket], generatedAt: String, supplierId: String) throws -> JSONValue {
        try validate(packets, generatedAt: generatedAt, supplierId: supplierId)
        let ordered = packets.sorted { $0.event.id < $1.event.id }
        let delivered = ordered.map(\.event.deliveredOn).sorted()
        let due = ordered.map(\.event.dueOn).sorted()
        return .object([
            ("format", .string("napum-financing-evidence-v3")),
            ("generatedAt", .string(generatedAt)),
            ("purpose", .string("receivable_submission_preparation")),
            ("notice", .string(notice)),
            ("preparedBy", .object([("supplierNumber", .string(ordered[0].event.supplierNumber))])),
            ("summary", .object([
                ("transactionCount", .int(ordered.count)),
                ("totalAmount", .string(Money.sum(ordered.map(\.event.amount)))),
                ("supplierCount", .int(Set(ordered.map(\.event.supplierNumber)).count)),
                ("buyerCount", .int(Set(ordered.map(\.event.buyerNumber)).count)),
                ("deliveredFrom", .string(delivered.first!)), ("deliveredTo", .string(delivered.last!)),
                ("dueFrom", .string(due.first!)), ("dueTo", .string(due.last!)),
            ])),
            ("validation", .object([
                ("ownership", .string("supplier_owned_records")), ("counterpartyConfirmation", .string("confirmed")),
                ("evidenceHash", .string("sha256_present")), ("correctionLineage", .string("continuous")),
            ])),
            ("transactions", .array(ordered.map { packet in
                .object([("event", eventJSON(packet.event)), ("confirmation", decisionJSON(packet.confirmation)),
                         ("lineage", .array(packet.lineage.map(eventJSON)))])
            })),
        ])
    }

    // MARK: 묶음 만들기

    static func archive(_ packets: [SubmissionPacket], generatedAt: String, supplierId: String) throws -> Archive {
        let payload = try payload(packets, generatedAt: generatedAt, supplierId: supplierId)
        let payloadHash = VaultCrypto.sha256Hex(payload.serialized)
        let packageId = "NRP-\(generatedAt.prefix(10).replacingOccurrences(of: "-", with: ""))-\(payloadHash.prefix(12).uppercased())"
        let submission = JSONValue.object([
            ("format", .string("napum-financing-submission-v3")), ("packageId", .string(packageId)),
            ("generatedAt", .string(generatedAt)), ("payloadHash", .string(payloadHash)), ("payload", payload),
        ])
        let ordered = packets.sorted { $0.event.id < $1.event.id }
        let files: [(name: String, mediaType: String, data: Data)] = [
            ("매출채권 검토요약.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
             try SubmissionDocx.make(packets: ordered, summary: payload["summary"]!, supplierNumber: ordered[0].event.supplierNumber,
                                     generatedAt: generatedAt, packageId: packageId)),
            ("거래목록.csv", "text/csv; charset=utf-8", csv(ordered)),
            ("검증자료.json", "application/json", Data(submission.prettySerialized().utf8)),
        ]
        let manifest = JSONValue.object([
            ("format", .string("napum-financing-manifest-v1")), ("packageId", .string(packageId)), ("generatedAt", .string(generatedAt)),
            ("files", .array(files.map { file in
                .object([("name", .string(file.name)), ("mediaType", .string(file.mediaType)),
                         ("bytes", .int(file.data.count)), ("sha256", .string(VaultCrypto.sha256Hex(file.data)))])
            })),
        ])
        var zip = ZipWriter()
        for file in files { try zip.add(file.name, file.data) }
        try zip.add("MANIFEST.json", Data(manifest.prettySerialized().utf8))
        let data = zip.finish()
        return Archive(data: data, filename: "매출채권-은행제출-\(packageId).zip", packageId: packageId, archiveHash: VaultCrypto.sha256Hex(data))
    }

    static func csv(_ packets: [SubmissionPacket]) -> Data {
        func cell(_ value: String) -> String {
            value.contains(where: { $0 == "\"" || $0 == "," || $0 == "\r" || $0 == "\n" }) ? "\"\(value.replacingOccurrences(of: "\"", with: "\"\""))\"" : value
        }
        let header = ["거래ID", "공급기업", "구매기업", "금액", "납품일", "만기일", "확인시각", "증빙해시수", "거래해시"]
        let rows = [header] + packets.map { packet in
            [packet.event.id, packet.event.supplierNumber, packet.event.buyerNumber, packet.event.amount, packet.event.deliveredOn,
             packet.event.dueOn, packet.confirmation.decidedAt, String(packet.event.evidenceHashes.count), packet.event.eventHash]
        }
        return Data(("\u{FEFF}" + rows.map { $0.map(cell).joined(separator: ",") }.joined(separator: "\r\n") + "\r\n").utf8)
    }
}

extension JSONValue {
    /// `JSON.stringify(value, null, 2)` 와 같은 형식
    func prettySerialized(indent: Int = 2) -> String {
        var output = ""
        writePretty(into: &output, level: 0, indent: indent)
        return output
    }

    private func writePretty(into output: inout String, level: Int, indent: Int) {
        let pad = String(repeating: " ", count: (level + 1) * indent)
        let closing = String(repeating: " ", count: level * indent)
        switch self {
        case .array(let values) where !values.isEmpty:
            output += "[\n"
            for (index, value) in values.enumerated() {
                output += pad
                value.writePretty(into: &output, level: level + 1, indent: indent)
                output += index == values.count - 1 ? "\n" : ",\n"
            }
            output += closing + "]"
        case .object(let members) where !members.isEmpty:
            output += "{\n"
            for (index, member) in members.enumerated() {
                output += pad + JSONValue.string(member.0).serializedString + ": "
                member.1.writePretty(into: &output, level: level + 1, indent: indent)
                output += index == members.count - 1 ? "\n" : ",\n"
            }
            output += closing + "}"
        default:
            output += serializedString
        }
    }
}
