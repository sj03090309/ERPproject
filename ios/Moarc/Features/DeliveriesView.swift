import SwiftUI
import UniformTypeIdentifiers

/// 상대방 거래 확인 목록 (ledger-panel 의 deliveries 화면)
struct DeliveriesView: View {
    @Environment(WorkspaceStore.self) private var store
    let profile: SessionProfile
    @State private var filter: Confirmation?
    @State private var query = ""

    var body: some View {
        let side: CompanySide = profile.isBuyer ? .buyer : .supplier
        let decisions = store.decisions
        let events = store.events(side: side)
        let visible = events.filter { event in
            (filter == nil || Confirmation(decisions[event.id]) == filter)
                && (query.isEmpty || matches(event, query: query))
        }
        List {
            Section {
                Picker("확인 상태", selection: $filter) {
                    Text("전체").tag(Confirmation?.none)
                    ForEach(Confirmation.allCases) { status in
                        Text(status.label).tag(Confirmation?.some(status))
                    }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                SyncStatusLine()
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
            }
            if let error = store.error, store.phase == .error {
                Section { NoticeBox(text: store.state == nil ? error : "\(error) 이전 조회 결과를 표시하고 있습니다.", tone: .danger) }
                    .listRowBackground(Color.clear)
            }
            if store.state?.truncated == true {
                Section { NoticeBox(text: "최근 1,000건 기준입니다. 이전 거래는 이 화면에 포함되지 않습니다.", tone: .warn) }
                    .listRowBackground(Color.clear)
            }
            Section {
                if store.state == nil && store.phase != .error {
                    ProgressView("거래 확인 기록을 불러오는 중").frame(maxWidth: .infinity)
                } else if visible.isEmpty {
                    Text(filter == nil && query.isEmpty ? "확인할 거래가 없습니다." : "조건에 맞는 거래가 없습니다.")
                        .font(.footnote).foregroundStyle(Color.moarcMuted)
                } else {
                    ForEach(visible) { event in
                        NavigationLink(value: event) {
                            EventRow(event: event, decision: decisions[event.id], buyerView: profile.isBuyer)
                        }
                    }
                }
            } header: {
                Text("표시 \(visible.count)건 / 조회 \(events.count)건")
            } footer: {
                HelpDisclosure(text: "품목·수량·단가·원본 파일은 서버에 없습니다. 금액과 날짜가 다르면 확인 대신 이의를 기록해 주세요.")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .searchable(text: $query, prompt: "사업자번호·금액·날짜")
        .refreshable { await store.refresh() }
        .navigationTitle("거래 확인")
        .navigationDestination(for: LedgerEvent.self) { DeliveryDetailView(event: $0, profile: profile) }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                // 웹 '엑셀용 목록 내려받기'와 같은 파일. 지금 보이는(필터·검색 적용) 목록만 담는다.
                ShareLink(item: DeliveryListFile(events: visible, decisions: decisions, companyId: profile.company.id),
                          preview: SharePreview("거래 목록 (엑셀용 CSV)")) {
                    Label("엑셀용 목록", systemImage: "square.and.arrow.up")
                }
                .disabled(visible.isEmpty)
                .accessibilityIdentifier("deliveries.export")
            }
            if !profile.isBuyer {
                ToolbarItem(placement: .primaryAction) {
                    NavigationLink { SubmissionView(profile: profile) } label: { Label("제출 자료", systemImage: "doc.zipper") }
                }
            }
        }
    }

    private func matches(_ event: LedgerEvent, query: String) -> Bool {
        let digits = query.filter(\.isASCIIDigit)
        let text = query.trimmingCharacters(in: .whitespaces)
        if !digits.isEmpty, event.buyerNumber.contains(digits) || event.supplierNumber.contains(digits)
            || event.amount.replacingOccurrences(of: ".", with: "").contains(digits) { return true }
        return event.deliveredOn.contains(text) || event.dueOn.contains(text) || event.id.hasPrefix(text.lowercased())
    }
}

/// 거래 상세와 확인·이의 기록
struct DeliveryDetailView: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(AppModel.self) private var model
    @Environment(VaultSession.self) private var vault
    let event: LedgerEvent
    let profile: SessionProfile
    @State private var reason: DecisionReason = .accepted
    @State private var confirming = false
    @State private var pending = false
    @State private var notice: (String, Tone)?

    var body: some View {
        let current = store.event(event.id) ?? event
        let decision = store.decisions[current.id]
        let status = Confirmation(decision)
        let today = CalendarDay.today(store.readAt ?? Date())
        let lineage = Analytics.lineage(of: current, in: store.state?.events ?? [])
        let canDecide = decision == nil && current.buyerId == profile.company.id && !store.isSuperseded(current.id)
            && current.reasonCode != .cancellation

        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        StatusBadge(text: status.label, tone: status.tone)
                        if current.reasonCode != .initial {
                            StatusBadge(text: current.reasonCode == .cancellation ? "취소 기록" : "정정 기록", tone: .neutral)
                        }
                        Spacer()
                    }
                    AmountText(amount: current.amount, font: .largeTitle.weight(.bold))
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    Text("납품 \(CalendarDay.display(current.deliveredOn)) · 지급예정 \(CalendarDay.display(current.dueOn))")
                        .font(.subheadline).foregroundStyle(Color.moarcMuted)
                }
                .padding(.vertical, 6)
            }

            if let notice { Section { NoticeBox(text: notice.0, tone: notice.1).accessibilityIdentifier("decision.notice") }.listRowBackground(Color.clear) }

            if canDecide {
                Section {
                    Picker("확인 결과", selection: $reason) {
                        ForEach(DecisionReason.allCases) { Text($0.label).tag($0) }
                    }
                    Button {
                        confirming = true
                    } label: {
                        if pending { ProgressView() } else { Text(reason == .accepted ? "거래 사실 확인 기록" : "이의 기록") }
                    }
                    .disabled(pending)
                    .foregroundStyle(reason == .accepted ? Color.moarcAccent : Color.moarcDanger)
                    .accessibilityIdentifier("decision.submit")
                } header: {
                    Text("상대방 확인")
                } footer: {
                    HelpDisclosure(text: "기록한 확인·이의는 수정할 수 없고 감사 체인에 남습니다. 금액과 날짜가 다르면 확인 대신 이의를 기록해 주세요.")
                }
            } else if let decision {
                Section("상대방 확인") {
                    LabeledContent("결과", value: decision.decision == .confirmed ? "확인 완료" : "이의 제기")
                    LabeledContent("사유", value: DecisionReason.label(for: decision.reasonCode))
                    LabeledContent("기록 시각", value: Timestamp.display(decision.decidedAt))
                }
            }

            if !profile.isBuyer {
                let readiness = Analytics.readiness(current, decision: decision, today: today)
                Section("제출 준비 점검") {
                    HStack {
                        StatusBadge(text: readiness.label, tone: readiness.ready ? .ok : .warn)
                        Spacer()
                    }
                    Text(readiness.detail).font(.footnote).foregroundStyle(Color.moarcMuted)
                }
                LocalDetailSection(eventId: current.id)
            }

            Section("거래 당사자") {
                LabeledContent("공급기업", value: Analytics.formatBusinessNumber(current.supplierNumber))
                LabeledContent("구매기업", value: Analytics.formatBusinessNumber(current.buyerNumber))
            }

            Section {
                HashRow(label: "거래번호", value: current.id)
                HashRow(label: "거래 문서 해시", value: current.documentHash)
                HashRow(label: "기록 해시", value: current.eventHash)
                LabeledContent("원본 증빙", value: current.evidenceHashes.isEmpty ? "연결 없음" : "\(current.evidenceHashes.count)개 해시")
                LabeledContent("등록 시각", value: Timestamp.display(current.createdAt))
            } header: {
                Text("검증 정보")
            } footer: {
                HelpDisclosure(text: "해시는 원본 내용의 지문입니다. 서버는 원본 파일·품목·단가를 보관하지 않습니다.")
            }

            if lineage.count > 1 {
                Section("정정 이력") {
                    ForEach(lineage) { item in
                        HStack {
                            Text(item.id == current.id ? "현재" : (item.reasonCode == .initial ? "최초" : "이전 정정"))
                                .font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcMuted).frame(width: 72, alignment: .leading)
                            VStack(alignment: .leading) {
                                AmountText(amount: item.amount, font: .subheadline)
                                Text("납품 \(item.deliveredOn) · 지급예정 \(item.dueOn)").font(.footnote).foregroundStyle(Color.moarcMuted)
                            }
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .navigationTitle(profile.isBuyer ? "매입 거래" : "매출 거래")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(reason == .accepted ? "거래 사실을 확인할까요?" : "이의를 기록할까요?", isPresented: $confirming, titleVisibility: .visible) {
            Button(reason == .accepted ? "확인 기록" : "\(reason.label) 기록", role: reason == .accepted ? nil : .destructive) { decide(current) }
            Button("취소", role: .cancel) {}
        } message: {
            Text("\(Money.format(current.amount)) · 납품 \(current.deliveredOn)\n기록 후에는 수정할 수 없습니다.")
        }
    }

    private func decide(_ event: LedgerEvent) {
        guard let workspace = model.workspace else { return }
        pending = true
        notice = nil
        Task {
            defer { pending = false }
            do {
                try await workspace.decide(eventId: event.id, reason: reason)
                notice = (reason == .accepted ? "거래 사실 확인을 기록했습니다." : "이의를 기록했습니다. 공급기업이 정정 기록을 등록할 수 있습니다.", .ok)
                await store.refresh()
            } catch {
                notice = (AppError.describe(error), .danger)
            }
        }
    }
}

/// 이 기기 보관함에 같은 거래가 있으면 품목·수량·단가를 함께 보여준다(기기 안에서만).
private struct LocalDetailSection: View {
    @Environment(VaultSession.self) private var vault
    let eventId: String

    var body: some View {
        if let manifest = vault.manifest, let transaction = manifest.transaction(eventId) {
            Section {
                LabeledContent("품목", value: manifest.item(transaction.itemId)?.name ?? "-")
                LabeledContent("거래처", value: manifest.partner(transaction.partnerId)?.name ?? "-")
                LabeledContent("수량 × 단가", value: "\(transaction.quantity) × \(Money.format(transaction.unitPrice))")
                LabeledContent("원본", value: "\(transaction.attachments.count)개")
            } header: {
                Text("이 기기의 상세 (서버에 없음)")
            }
        } else if vault.isOpen == false {
            Section {
                HelpDisclosure(text: "장부 탭에서 보관함을 열면 품목·수량·단가를 함께 볼 수 있습니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
            }
        }
    }
}

struct HashRow: View {
    let label: String
    let value: String
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: value]], options: [.localOnly: true])
            copied = true
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(label).font(.subheadline).foregroundStyle(Color.moarcInk)
                    Spacer()
                    Text(copied ? "복사됨" : "복사").font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcAccent)
                }
                Text(value).font(.footnote.monospaced()).foregroundStyle(Color.moarcMuted).lineLimit(2).truncationMode(.middle)
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint("값을 복사합니다")
    }
}

/// 거래 확인 목록을 엑셀에서 열 수 있는 CSV 로 (웹 lib/security/delivery-export.ts 와 같은 열·규칙).
/// 서버가 아는 최소정보만 담고, 공유할 때 기기 임시 폴더에 만들어 로그인·로그아웃 때 지운다.
struct DeliveryListFile: Transferable, Sendable {
    let events: [LedgerEvent]
    let decisions: [String: Decision]
    let companyId: String

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { file in
            let directory = FileManager.default.temporaryDirectory.appending(path: "list-export", directoryHint: .isDirectory)
            try? FileManager.default.removeItem(at: directory)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let url = directory.appending(path: "거래목록-\(CalendarDay.today()).csv")
            try Data(file.csv.utf8).write(to: url, options: [.atomic, .completeFileProtection])
            return SentTransferredFile(url)
        }
    }

    var csv: String {
        let header = ["거래번호", "구분", "공급기업 사업자번호", "구매기업 사업자번호", "금액(원)", "납품일", "지급예정일", "기록 종류", "확인 상태", "확인 사유", "확인 시각", "원본 수"]
        let rows = events.map { event -> [String] in
            let decision = decisions[event.id]
            let change = switch event.reasonCode { case .initial: "최초"; case .correction: "정정"; case .cancellation: "취소" }
            return [
                event.id, event.supplierId == companyId ? "매출" : "매입", event.supplierNumber, event.buyerNumber, event.amount,
                event.deliveredOn, event.dueOn, change, Confirmation(decision).label,
                decision.map { DecisionReason(rawValue: $0.reasonCode)?.label ?? $0.reasonCode } ?? "",
                decision?.decidedAt ?? "", String(event.evidenceHashes.count),
            ]
        }
        return "\u{FEFF}" + ([header] + rows).map { $0.map(Self.cell).joined(separator: ",") }.joined(separator: "\r\n") + "\r\n"
    }

    /// 표 프로그램이 수식으로 실행하지 않도록 =,+,-,@ 와 제어문자로 시작하는 칸 앞에 ' 를 붙인다.
    static func cell(_ value: String) -> String {
        let safe = value.first.map { "=+-@\t\r".contains($0) } == true ? "'" + value : value
        return safe.contains(where: { $0 == "\"" || $0 == "," || $0 == "\r" || $0 == "\n" })
            ? "\"" + safe.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : safe
    }
}
