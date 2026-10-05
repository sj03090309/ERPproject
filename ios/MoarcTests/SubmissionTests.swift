import Foundation
import Testing
@testable import Moarc

@Suite("제출 묶음")
struct SubmissionTests {
    private func hash(_ seed: String) -> String { VaultCrypto.sha256Hex(seed) }

    private func event(id: String, previous: String? = nil, reason: LedgerEvent.ReasonCode = .initial, amount: String = "1500000.0000",
                       evidence: [String]? = nil, supplier: String = "s-company") -> LedgerEvent {
        LedgerEvent(id: id, supplierId: supplier, buyerId: "b-company", supplierNumber: "8881112222", buyerNumber: "9992223331",
                    amount: amount, deliveredOn: "2026-09-20", dueOn: "2026-12-20", previousId: previous, reasonCode: reason,
                    documentHash: hash("doc-\(id)"), evidenceHashes: evidence ?? [hash("pdf-\(id)")], createdBy: "u",
                    createdAt: "2026-09-21T01:02:03.000Z", eventHash: hash("event-\(id)"))
    }

    private func confirmation(_ id: String) -> Decision {
        Decision(eventId: id, decision: .confirmed, reasonCode: "accepted", decidedAt: "2026-09-22T00:00:00.000Z", actorId: "buyer-user")
    }

    /// 웹 tests/convenience-helpers.test.mjs 의 거래 목록 CSV 와 같은 열·차단 규칙
    @Test func deliveryListCsvMatchesWebRules() {
        let sale = event(id: "00000000-0000-4000-8000-000000000011")
        let purchase = LedgerEvent(id: "00000000-0000-4000-8000-000000000012", supplierId: "other", buyerId: "s-company", supplierNumber: "9992223331",
                                   buyerNumber: "8881112222", amount: "1234.5000", deliveredOn: "2026-09-20", dueOn: "2026-10-20", previousId: nil,
                                   reasonCode: .correction, documentHash: hash("d"), evidenceHashes: [], createdBy: "u",
                                   createdAt: "2026-09-21T01:02:03.000Z", eventHash: hash("e"))
        let disputed = Decision(eventId: sale.id, decision: .disputed, reasonCode: "=HYPERLINK(\"x\")", decidedAt: "2026-09-22T00:00:00.000Z", actorId: "b")
        let csv = DeliveryListFile(events: [sale, purchase], decisions: [sale.id: disputed], companyId: "s-company").csv
        #expect(csv.hasPrefix("\u{FEFF}거래번호,구분,"))
        let lines = csv.dropFirst().split(separator: "\r\n", omittingEmptySubsequences: true)
        #expect(lines.count == 3)
        #expect(lines[1].contains(",매출,8881112222,9992223331,1500000.0000,2026-09-20,2026-12-20,처음,문제 있음,\"'=HYPERLINK(\"\"x\"\")\","))
        #expect(lines[2].contains(",매입,") && lines[2].hasSuffix(",고침,확인 전,,,0"))
        #expect(!csv.contains(sale.eventHash) && !csv.contains(sale.documentHash))
    }

    /// 한 번에 확인: 받은 거래 중 아직 확인하지 않은 것만, 최대 50건 (tests/convenience-helpers.test.mjs 와 같은 규칙)
    @Test func bulkConfirmableMatchesWeb() {
        let received = event(id: "00000000-0000-4000-8000-000000000031")
        let decided = event(id: "00000000-0000-4000-8000-000000000032")
        let sent = LedgerEvent(id: "00000000-0000-4000-8000-000000000033", supplierId: "b-company", buyerId: "other", supplierNumber: "9992223331",
                               buyerNumber: "8881112222", amount: "1.0000", deliveredOn: "2026-09-20", dueOn: "2026-12-20", previousId: nil,
                               reasonCode: .initial, documentHash: hash("d"), evidenceHashes: [], createdBy: "u", createdAt: "2026-09-21T01:02:03.000Z", eventHash: hash("e"))
        let confirmed = Decision(eventId: decided.id, decision: .confirmed, reasonCode: "accepted", decidedAt: "2026-09-22T00:00:00.000Z", actorId: "b")
        #expect(Analytics.bulkConfirmable([received, decided, sent], decisions: [decided.id: confirmed], companyId: "b-company").map(\.id) == [received.id])
        let many = (0..<70).map { event(id: String(format: "00000000-0000-4000-8000-%012d", 100 + $0)) }
        #expect(Analytics.bulkConfirmable(many, decisions: [:], companyId: "b-company").count == Analytics.bulkConfirmLimit)
    }

    @Test func confirmationRequestMatchesWeb() throws {
        // tests/convenience-helpers.test.mjs '확인 요청 문구' 와 같은 입력·같은 결과
        let sent = LedgerEvent(id: "00000000-0000-4000-8000-000000000021", supplierId: "s-company", buyerId: "b-company", supplierNumber: "8881112222",
                               buyerNumber: "9992223331", amount: "1234567.5000", deliveredOn: "2026-09-05", dueOn: "2026-10-05", previousId: nil,
                               reasonCode: .initial, documentHash: hash("a"), evidenceHashes: [hash("b")], createdBy: "u",
                               createdAt: "2026-09-05T00:00:00.000Z", eventHash: hash("c"))
        let text = ConfirmationRequest.text(sent, supplierName: "(주)한빛정밀", site: try #require(URL(string: "https://napum-erp.vercel.app/")))
        #expect(text == """
            [모아크] (주)한빛정밀(888-11-12222)에서 보낸 납품 기록을 확인해 주세요.
            2026년 9월 5일 납품 · 1,234,567.5원
            https://napum-erp.vercel.app/deliveries?confirmation=pending
            로그인한 뒤 ‘거래 확인’에서 맞는지 눌러 주세요.
            """)
        #expect(!text.contains(sent.buyerNumber) && !text.contains(sent.documentHash) && !text.contains(sent.id))
    }

    @Test func buildsArchiveWithVerifiableManifest() throws {
        let first = event(id: "00000000-0000-4000-8000-000000000002")
        let original = event(id: "00000000-0000-4000-8000-000000000001", amount: "1000.0000")
        let corrected = event(id: "00000000-0000-4000-8000-000000000003", previous: original.id, reason: .correction, amount: "2500.5000")
        let events = [first, original, corrected]
        let packets = try [first, corrected].map {
            SubmissionPacket(event: $0, confirmation: confirmation($0.id), lineage: try SubmissionPackage.lineage(of: $0, in: events))
        }
        #expect(packets[1].lineage.map(\.id) == [original.id, corrected.id])
        let archive = try SubmissionPackage.archive(packets, generatedAt: "2026-10-02T06:00:00.000Z", supplierId: "s-company")
        #expect(archive.filename == "매출채권-은행제출-\(archive.packageId).zip")
        #expect(archive.packageId.hasPrefix("NRP-20261002-"))

        let payload = try SubmissionPackage.payload(packets, generatedAt: "2026-10-02T06:00:00.000Z", supplierId: "s-company")
        #expect(payload["summary"]?["totalAmount"]?.stringValue == "1502500.5000")
        #expect(payload["transactions"]?.arrayValue?.first?["event"]?["id"]?.stringValue == first.id)
        #expect(archive.packageId == "NRP-20261002-\(VaultCrypto.sha256Hex(payload.serialized).prefix(12).uppercased())")

        if let out = ProcessInfo.processInfo.environment["MOARC_FIXTURE_OUT"], !out.isEmpty {
            let directory = URL(filePath: out, directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try archive.data.write(to: directory.appending(path: "ios-submission.zip"))
            try payload.serialized.write(to: directory.appending(path: "ios-submission-payload.json"))
        }
    }

    @Test func rejectsUnconfirmedCancelledForeignAndBrokenLineage() throws {
        let valid = event(id: "00000000-0000-4000-8000-000000000010")
        let generated = "2026-10-02T06:00:00.000Z"
        let disputed = Decision(eventId: valid.id, decision: .disputed, reasonCode: "amount", decidedAt: "2026-09-22T00:00:00.000Z", actorId: "b")
        #expect(throws: (any Error).self) {
            try SubmissionPackage.validate([SubmissionPacket(event: valid, confirmation: disputed, lineage: [valid])], generatedAt: generated, supplierId: "s-company")
        }
        let foreign = event(id: "00000000-0000-4000-8000-000000000011", supplier: "other")
        #expect(throws: (any Error).self) {
            try SubmissionPackage.validate([SubmissionPacket(event: foreign, confirmation: confirmation(foreign.id), lineage: [foreign])], generatedAt: generated, supplierId: "s-company")
        }
        let zero = event(id: "00000000-0000-4000-8000-000000000012", amount: "0.0000")
        #expect(throws: (any Error).self) {
            try SubmissionPackage.validate([SubmissionPacket(event: zero, confirmation: confirmation(zero.id), lineage: [zero])], generatedAt: generated, supplierId: "s-company")
        }
        let noEvidence = event(id: "00000000-0000-4000-8000-000000000013", evidence: [])
        #expect(throws: (any Error).self) {
            try SubmissionPackage.validate([SubmissionPacket(event: noEvidence, confirmation: confirmation(noEvidence.id), lineage: [noEvidence])], generatedAt: generated, supplierId: "s-company")
        }
        let orphan = event(id: "00000000-0000-4000-8000-000000000014", previous: "00000000-0000-4000-8000-000000000099", reason: .correction)
        #expect(throws: (any Error).self) { try SubmissionPackage.lineage(of: orphan, in: [orphan]) }
        #expect(throws: (any Error).self) {
            try SubmissionPackage.validate([SubmissionPacket(event: orphan, confirmation: confirmation(orphan.id), lineage: [orphan])], generatedAt: generated, supplierId: "s-company")
        }
        // 확인 시각이 생성 시각보다 늦으면 거부
        let late = Decision(eventId: valid.id, decision: .confirmed, reasonCode: "accepted", decidedAt: "2026-10-03T00:00:00.000Z", actorId: "b")
        #expect(throws: (any Error).self) {
            try SubmissionPackage.validate([SubmissionPacket(event: valid, confirmation: late, lineage: [valid])], generatedAt: generated, supplierId: "s-company")
        }
    }

    @Test func prettyJSONMatchesJavaScriptIndentation() throws {
        let value = try JSONValue.parse(#"{"a":[],"b":{},"c":[1,{"d":"e"}],"f":null}"#)
        #expect(value.prettySerialized() == "{\n  \"a\": [],\n  \"b\": {},\n  \"c\": [\n    1,\n    {\n      \"d\": \"e\"\n    }\n  ],\n  \"f\": null\n}")
    }

    @Test func crc32MatchesKnownVector() {
        #expect(CRC32.checksum(Data("123456789".utf8)) == 0xCBF43926)
    }
}
