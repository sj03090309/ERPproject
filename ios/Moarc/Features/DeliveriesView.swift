import SwiftUI
import UniformTypeIdentifiers

/// 상대방 거래 확인 목록 (ledger-panel 의 deliveries 화면)
struct DeliveriesView: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(AppModel.self) private var model
    let profile: SessionProfile
    @State private var filter: Confirmation?
    @State private var query = ""
    @State private var bulkTargets: [LedgerEvent] = []
    @State private var bulkConfirming = false
    @State private var bulkPending = false
    @State private var bulkNotice: (String, Tone)?
    @State private var olderPending = false

    var body: some View {
        let side: CompanySide = profile.isBuyer ? .buyer : .supplier
        let decisions = store.decisionsIncludingOlder
        let events = store.eventsIncludingOlder(side: side)
        let visible = events.filter { event in
            (filter == nil || Confirmation(decisions[event.id]) == filter)
                && (query.isEmpty || matches(event, query: query))
        }
        let bulk = profile.isBuyer ? Analytics.bulkConfirmable(visible, decisions: decisions, companyId: profile.company.id) : []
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
                Section { NoticeBox(text: store.state == nil ? error : "\(error) 마지막으로 불러온 내용을 보여 드려요.", tone: .danger) }
                    .listRowBackground(Color.clear)
            }
            if store.state?.truncated == true {
                Section {
                    NoticeBox(text: store.olderStale ? "새 거래가 들어와 목록이 밀렸어요. 이전 거래를 처음부터 다시 불러와 주세요."
                              : "최근 거래 1,000건만 먼저 보여 드려요. 아래에서 이전 거래를 더 불러올 수 있어요.", tone: .warn)
                        .listRowBackground(Color.clear)
                    if let older = store.older, !store.olderStale, older.done {
                        Text("가장 오래된 거래까지 모두 불러왔어요. (이전 거래 \(older.events.count)건)")
                            .font(.footnote).foregroundStyle(Color.moarcMuted)
                    } else {
                        Button {
                            loadOlder()
                        } label: {
                            if olderPending { ProgressView() } else {
                                Text(store.olderStale ? "이전 거래 처음부터 다시 보기" : "이전 거래 500건 더 보기")
                            }
                        }
                        .disabled(olderPending)
                        .accessibilityIdentifier("deliveries.loadOlder")
                    }
                }
            }
            if let bulkNotice {
                Section { NoticeBox(text: bulkNotice.0, tone: bulkNotice.1).accessibilityIdentifier("deliveries.bulkNotice") }
                    .listRowBackground(Color.clear)
            }
            if bulk.count >= 2 {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("확인 전 \(bulk.count)건 · 합계 \(Money.format(Money.sum(bulk.map(\.amount))))")
                            .font(.subheadline.weight(.semibold))
                        Text(bulk.count == Analytics.bulkConfirmLimit
                             ? "한 번에 \(Analytics.bulkConfirmLimit)건까지 확인할 수 있어요."
                             : "지금 보이는 확인 전 거래가 모두 맞으면 한 번에 확인할 수 있어요.")
                            .font(.footnote).foregroundStyle(Color.moarcMuted)
                    }
                    Button {
                        bulkTargets = bulk
                        bulkConfirming = true
                    } label: {
                        if bulkPending { ProgressView() } else { Text("\(bulk.count)건 모두 맞아요") }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(bulkPending)
                    .accessibilityIdentifier("deliveries.bulkConfirm")
                }
            }
            Section {
                if store.state == nil && store.phase != .error {
                    ProgressView("거래를 불러오는 중").frame(maxWidth: .infinity)
                } else if visible.isEmpty {
                    Text(filter == nil && query.isEmpty ? "아직 거래가 없어요." : "여기에 맞는 거래가 없어요.")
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
                HelpDisclosure(text: "서버에는 금액과 날짜만 있어요. 받은 내용과 다르면 ‘문제가 있어요’를 눌러 주세요.")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .searchable(text: $query, prompt: "사업자번호·금액·날짜로 찾기")
        .refreshable { await store.refresh() }
        .navigationTitle("거래 확인")
        .navigationDestination(for: LedgerEvent.self) { DeliveryDetailView(event: $0, profile: profile) }
        // 확인은 고칠 수 없으므로 건수·합계·공급 회사 수·납품 기간을 다시 보여 준다(웹 confirmAll 과 같은 문구).
        .confirmationDialog("확인 전 거래 \(bulkTargets.count)건이 모두 받은 내용과 맞나요?", isPresented: $bulkConfirming, titleVisibility: .visible) {
            Button("\(bulkTargets.count)건 모두 맞아요, 보내기") { confirmAll(bulkTargets) }
            Button("취소", role: .cancel) {}
        } message: {
            Text(bulkSummary(bulkTargets))
        }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                // 웹 '엑셀용 목록 내려받기'와 같은 파일. 지금 보이는(필터·검색 적용) 목록만 담는다.
                ShareLink(item: DeliveryListFile(events: visible, decisions: decisions, companyId: profile.company.id),
                          preview: SharePreview("거래 목록 (엑셀용 CSV)")) {
                    Label("엑셀용 목록", systemImage: "square.and.arrow.up")
                }
                .disabled(visible.isEmpty)
                // 내보내기도 이용 기록에 남긴다(DB 0064). 공유 시트는 앞에서 막을 수 없어 누르는 순간 기록을 보낸다.
                .simultaneousGesture(TapGesture().onEnded { Task { try? await model.workspace?.report(.deliveriesExported) } })
                .accessibilityIdentifier("deliveries.export")
            }
            if !profile.isBuyer {
                ToolbarItem(placement: .primaryAction) {
                    NavigationLink { SubmissionView(profile: profile) } label: { Label("제출 서류", systemImage: "doc.zipper") }
                }
            }
        }
    }

    private func loadOlder() {
        olderPending = true
        Task {
            defer { olderPending = false }
            do { try await store.loadOlder() } catch { bulkNotice = (AppError.describe(error), .danger) }
        }
    }

    private func bulkSummary(_ targets: [LedgerEvent]) -> String {
        let days = targets.map(\.deliveredOn).sorted()
        let suppliers = Set(targets.map(\.supplierNumber)).count
        return "합계 \(Money.format(Money.sum(targets.map(\.amount)))) · 공급 회사 \(suppliers)곳\n납품일 \(days.first ?? "") ~ \(days.last ?? "")\n보낸 뒤에는 바꿀 수 없어요. 하나라도 다르면 취소하고 그 거래만 ‘문제가 있어요’를 눌러 주세요."
    }

    /// 하나씩 보내고, 중간에 실패하면 몇 건까지 확인했는지 알려 준다.
    private func confirmAll(_ targets: [LedgerEvent]) {
        guard let workspace = model.workspace, !targets.isEmpty else { return }
        bulkPending = true
        bulkNotice = nil
        Task {
            defer { bulkPending = false }
            var done = 0
            do {
                for event in targets {
                    try await workspace.decide(eventId: event.id, reason: .accepted)
                    done += 1
                }
                bulkNotice = ("\(done)건을 확인했어요. 공급 회사에 알려 드렸어요.", .ok)
            } catch {
                bulkNotice = ("\(targets.count)건 중 \(done)건을 확인했어요. 나머지는 확인하지 못했어요. \(AppError.describe(error))", .danger)
            }
            await store.refresh()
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
    @State private var reportingProblem = false
    @State private var confirming = false
    @State private var pending = false
    @State private var notice: (String, Tone)?

    var body: some View {
        let current = store.event(event.id) ?? event
        let decision = store.decisionsIncludingOlder[current.id]
        let status = Confirmation(decision)
        let today = CalendarDay.today(store.readAt ?? Date())
        let lineage = Analytics.lineage(of: current, in: store.allEventsIncludingOlder)
        let canDecide = decision == nil && current.buyerId == profile.company.id && !store.isSuperseded(current.id)
            && current.reasonCode != .cancellation

        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        StatusBadge(text: status.label, tone: status.tone)
                        if current.reasonCode != .initial {
                            StatusBadge(text: current.reasonCode == .cancellation ? "취소된 거래" : "고친 거래", tone: .neutral)
                        }
                        Spacer()
                    }
                    AmountText(amount: current.amount, font: .largeTitle.weight(.bold))
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    Text("납품 \(CalendarDay.display(current.deliveredOn)) · 결제일 \(CalendarDay.display(current.dueOn))")
                        .font(.subheadline).foregroundStyle(Color.moarcMuted)
                }
                .padding(.vertical, 6)
            }

            if let notice { Section { NoticeBox(text: notice.0, tone: notice.1).accessibilityIdentifier("decision.notice") }.listRowBackground(Color.clear) }

            if canDecide {
                Section {
                    // 토스처럼 두 갈래: '맞아요' 한 번, 또는 '문제가 있어요' → 이유 하나 고르기
                    if !reportingProblem {
                        Button {
                            reason = .accepted
                            confirming = true
                        } label: {
                            if pending { ProgressView() } else { Text("맞아요") }
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(pending)
                        .accessibilityIdentifier("decision.submit")
                        Button("문제가 있어요") { reportingProblem = true; reason = .amount }
                            .buttonStyle(SecondaryButtonStyle())
                            .disabled(pending)
                            .accessibilityIdentifier("decision.problem")
                    } else {
                        Picker("어떤 문제인가요?", selection: $reason) {
                            ForEach(DecisionReason.allCases.filter { $0 != .accepted }) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.inline)
                        Button { confirming = true } label: {
                            if pending { ProgressView() } else { Text("문제 알리기") }
                        }
                        .disabled(pending)
                        .foregroundStyle(Color.moarcDanger)
                        .accessibilityIdentifier("decision.report")
                        Button("돌아가기") { reportingProblem = false; reason = .accepted }
                            .disabled(pending)
                    }
                } header: {
                    Text("받은 내용과 맞나요?")
                } footer: {
                    HelpDisclosure(text: "보낸 결과는 바꿀 수 없어요. 금액이나 날짜가 다르면 ‘문제가 있어요’를 눌러 주세요.")
                }
            } else if let decision {
                Section("확인 결과") {
                    LabeledContent("결과", value: decision.decision == .confirmed ? "확인 완료" : "문제 있음")
                    LabeledContent("사유", value: DecisionReason.label(for: decision.reasonCode))
                    LabeledContent("보낸 시각", value: Timestamp.display(decision.decidedAt))
                }
            } else if current.supplierId == profile.company.id, !store.isSuperseded(current.id),
                      current.reasonCode != .cancellation, let site = model.environment?.siteURL {
                Section {
                    ShareLink(item: ConfirmationRequest.text(current, supplierName: profile.company.name, site: site)) {
                        Label("확인 요청 보내기", systemImage: "paperplane")
                    }
                    .accessibilityIdentifier("delivery.requestConfirmation")
                } footer: {
                    Text("상대 회사가 확인하면 여기에 결과가 보여요. 알림 메일은 보내지 않으니 메신저로 확인 요청을 보내 주세요.")
                }
            }

            if !profile.isBuyer {
                let readiness = Analytics.readiness(current, decision: decision, today: today)
                Section("은행 제출") {
                    HStack {
                        StatusBadge(text: readiness.label, tone: readiness.ready ? .ok : .warn)
                        Spacer()
                    }
                    Text(readiness.detail).font(.footnote).foregroundStyle(Color.moarcMuted)
                }
                LocalDetailSection(eventId: current.id)
            }

            Section("거래한 회사") {
                LabeledContent("공급 회사", value: Analytics.formatBusinessNumber(current.supplierNumber))
                LabeledContent("받은 회사", value: Analytics.formatBusinessNumber(current.buyerNumber))
            }

            Section {
                HashRow(label: "거래번호", value: current.id)
                HashRow(label: "거래 문서 해시", value: current.documentHash)
                HashRow(label: "기록 해시", value: current.eventHash)
                LabeledContent("붙인 서류", value: current.evidenceHashes.isEmpty ? "없음" : "\(current.evidenceHashes.count)개")
                LabeledContent("기록 시각", value: Timestamp.display(current.createdAt))
            } header: {
                Text("확인값")
            } footer: {
                HelpDisclosure(text: "확인값은 서류 내용의 지문이에요. 서버는 서류 파일·품목·단가를 갖고 있지 않아요.")
            }

            if lineage.count > 1 {
                Section("고친 기록") {
                    ForEach(lineage) { item in
                        HStack {
                            Text(item.id == current.id ? "지금" : (item.reasonCode == .initial ? "처음" : "이전에 고침"))
                                .font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcMuted).frame(width: 72, alignment: .leading)
                            VStack(alignment: .leading) {
                                AmountText(amount: item.amount, font: .subheadline)
                                Text("납품 \(item.deliveredOn) · 결제일 \(item.dueOn)").font(.footnote).foregroundStyle(Color.moarcMuted)
                            }
                        }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .navigationTitle(profile.isBuyer ? "받은 거래" : "보낸 거래")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(reason == .accepted ? "이 거래가 맞다고 확인할까요?" : "‘\(reason.label)’라고 알릴까요?", isPresented: $confirming, titleVisibility: .visible) {
            Button(reason == .accepted ? "맞아요, 보내기" : "문제 알리기", role: reason == .accepted ? nil : .destructive) { decide(current) }
            Button("취소", role: .cancel) {}
        } message: {
            Text("\(Money.format(current.amount)) · \(current.deliveredOn) 납품\n보낸 뒤에는 바꿀 수 없어요.")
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
                notice = (reason == .accepted ? "확인했어요. 공급 회사에 알려 드렸어요." : "문제가 있다고 알렸어요. 공급 회사가 거래를 고쳐 다시 보내요.", .ok)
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
                LabeledContent("서류", value: "\(transaction.attachments.count)개")
            } header: {
                Text("이 기기에만 있는 내용")
            }
        } else if vault.isOpen == false {
            Section {
                HelpDisclosure(text: "장부 탭에서 장부를 열면 품목·수량·단가도 함께 보여요.").font(.footnote).foregroundStyle(Color.moarcMuted)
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
                    Text(copied ? "복사했어요" : "복사").font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcAccent)
                }
                Text(value).font(.footnote.monospaced()).foregroundStyle(Color.moarcMuted).lineLimit(2).truncationMode(.middle)
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint("값을 복사해요")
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
        let header = ["거래번호", "구분", "공급 회사 사업자번호", "받은 회사 사업자번호", "금액(원)", "납품일", "결제일", "기록 종류", "확인 상태", "확인 결과", "확인 시각", "서류 수"]
        let rows = events.map { event -> [String] in
            let decision = decisions[event.id]
            let change = switch event.reasonCode { case .initial: "처음"; case .correction: "고침"; case .cancellation: "취소" }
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

/// 공급 회사가 메신저로 상대 회사에 보낼 '확인 요청' 문구 (웹 lib/security/delivery-export.ts confirmationRequestText 와 같은 문구).
/// 알림 메일을 쓰지 않는 동안의 알림 수단이다. 서버가 아는 최소정보(사업자번호·날짜·금액)와 확인 화면 주소만 담는다.
enum ConfirmationRequest {
    static func text(_ event: LedgerEvent, supplierName: String, site: URL) -> String {
        let parts = event.deliveredOn.split(separator: "-").compactMap { Int($0) }
        let day = parts.count == 3 ? "\(parts[0])년 \(parts[1])월 \(parts[2])일" : event.deliveredOn
        var origin = site.absoluteString
        while origin.hasSuffix("/") { origin.removeLast() }
        return [
            "[모아크] \(supplierName)(\(Analytics.formatBusinessNumber(event.supplierNumber)))에서 보낸 납품 기록을 확인해 주세요.",
            "\(day) 납품 · \(Money.format(event.amount))",
            "\(origin)/deliveries?confirmation=pending",
            "로그인한 뒤 ‘거래 확인’에서 맞는지 눌러 주세요.",
        ].joined(separator: "\n")
    }
}
