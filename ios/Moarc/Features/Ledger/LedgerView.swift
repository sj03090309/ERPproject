import SwiftUI

/// 기기 장부: 입출고 · 품목 · 거래처 · 원본 (웹 vault-panel)
struct LedgerView: View {
    @Environment(VaultSession.self) private var vault
    let profile: SessionProfile
    @State private var section: Section = .transactions
    @State private var sheet: Sheet?

    enum Section: String, CaseIterable, Identifiable {
        case transactions = "입출고", items = "품목", partners = "거래처", documents = "원본"
        var id: String { rawValue }
    }

    enum Sheet: Identifiable {
        case transaction(TransactionDraft)
        case item, partner, documents
        case editItem(LocalItem), editPartner(LocalPartner)
        var id: String {
            switch self {
            case .transaction(let draft): "transaction-\(draft.previousId ?? "new")"
            case .item: "item"
            case .partner: "partner"
            case .documents: "documents"
            case .editItem(let item): "item-\(item.id)"
            case .editPartner(let partner): "partner-\(partner.id)"
            }
        }
    }

    var body: some View {
        Group {
            if let manifest = vault.manifest {
                List {
                    SwiftUI.Section {
                        Picker("구분", selection: $section) {
                            ForEach(Section.allCases) { Text($0.rawValue).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                        if let notice = vault.notice {
                            NoticeBox(text: notice, tone: .accent)
                                .accessibilityIdentifier("vault.notice")
                                .listRowBackground(Color.clear)
                                .listRowInsets(EdgeInsets())
                                .onTapGesture { vault.notice = nil }
                        }
                    }
                    switch section {
                    case .transactions: TransactionList(manifest: manifest, sheet: $sheet)
                    case .items: ItemList(manifest: manifest, sheet: $sheet)
                    case .partners: PartnerList(manifest: manifest, sheet: $sheet)
                    case .documents: DocumentList(manifest: manifest)
                    }
                }
                .listStyle(.insetGrouped)
                .scrollContentBackground(.hidden)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { vault.lock() } label: { Label("잠그기", systemImage: "lock") }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button { sheet = addSheet(manifest) } label: { Label("추가", systemImage: "plus") }
                            .accessibilityIdentifier("ledger.add")
                    }
                }
            } else {
                VaultGateView()
            }
        }
        .moarcScreen()
        .navigationTitle("장부")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .transaction(let draft): TransactionFormView(draft: draft)
            case .item: ItemFormView()
            case .partner: PartnerFormView()
            case .editItem(let item): ItemFormView(editing: item)
            case .editPartner(let partner): PartnerFormView(editing: partner)
            case .documents: DocumentIntakeView()
            }
        }
    }

    private func addSheet(_ manifest: VaultManifest) -> Sheet {
        switch section {
        case .transactions:
            var draft = TransactionDraft()
            draft.itemId = manifest.items.first?.id ?? ""
            draft.partnerId = manifest.partners.first(where: { $0.businessNumber.count == 10 })?.id
            return .transaction(draft)
        case .items: return .item
        case .partners: return .partner
        case .documents: return .documents
        }
    }
}

// MARK: - 입출고

private struct TransactionList: View {
    @Environment(VaultSession.self) private var vault
    let manifest: VaultManifest
    @Binding var sheet: LedgerView.Sheet?
    @State private var retrying: String?
    @State private var error: String?

    var body: some View {
        let superseded = manifest.supersededIds
        let transactions = manifest.transactions.sorted { $0.createdAt > $1.createdAt }
        if let error {
            SwiftUI.Section { NoticeBox(text: error, tone: .danger) }.listRowBackground(Color.clear)
        }
        if manifest.items.isEmpty {
            SwiftUI.Section {
                Text("먼저 ‘품목’에서 품목을, ‘거래처’에서 사업자등록번호가 있는 거래처를 추가해 주세요.")
                    .font(.footnote).foregroundStyle(Color.moarcMuted)
            }
        }
        SwiftUI.Section {
            if transactions.isEmpty {
                Text("기록된 입출고가 없습니다. 오른쪽 위 ＋ 버튼으로 첫 거래를 기록하세요.").font(.footnote).foregroundStyle(Color.moarcMuted)
            }
            ForEach(transactions) { transaction in
                let current = !superseded.contains(transaction.id)
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(manifest.item(transaction.itemId)?.name ?? "알 수 없는 품목").font(.subheadline.weight(.semibold))
                        Spacer()
                        Text(transaction.reasonCode == .cancellation ? "0원" : ((try? Money.multiply(quantity: transaction.quantity, price: transaction.unitPrice)).map(Money.format) ?? "-"))
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                    }
                    Text("\(kindLabel(transaction.kind)) · \(manifest.partner(transaction.partnerId)?.name ?? "거래처 없음") · \(transaction.quantity) × \(Money.format(transaction.unitPrice))")
                        .font(.footnote).foregroundStyle(Color.moarcMuted)
                    HStack(spacing: 6) {
                        Text(CalendarDay.display(transaction.date)).font(.footnote).foregroundStyle(Color.moarcMuted)
                        if transaction.reasonCode != .initial {
                            StatusBadge(text: transaction.reasonCode == .cancellation ? "취소" : "정정", tone: .neutral)
                        }
                        if !current { StatusBadge(text: "정정됨", tone: .neutral) }
                        if !transaction.attachments.isEmpty {
                            Label("\(transaction.attachments.count)", systemImage: "paperclip").font(.footnote).foregroundStyle(Color.moarcMuted)
                        }
                        Spacer()
                        if transaction.kind == .outbound {
                            if transaction.published {
                                StatusBadge(text: "서버 등록", tone: .ok)
                            } else {
                                Button {
                                    retry(transaction.id)
                                } label: {
                                    if retrying == transaction.id { ProgressView() } else { Text("등록 재시도") }
                                }
                                .font(.footnote.weight(.semibold))
                                .buttonStyle(.borderless)
                                .disabled(retrying != nil)
                            }
                        }
                    }
                }
                .padding(.vertical, 4)
                .opacity(current ? 1 : 0.55)
                .swipeActions(edge: .trailing) {
                    if current && transaction.reasonCode != .cancellation {
                        Button("정정") { sheet = .transaction(correction(of: transaction, cancel: false)) }.tint(.moarcAccent)
                        Button("취소 기록") { sheet = .transaction(correction(of: transaction, cancel: true)) }.tint(.moarcDanger)
                    }
                }
                .contextMenu {
                    if current && transaction.reasonCode != .cancellation {
                        Button("정정 기록 작성") { sheet = .transaction(correction(of: transaction, cancel: false)) }
                        Button("취소 기록 작성", role: .destructive) { sheet = .transaction(correction(of: transaction, cancel: true)) }
                    }
                }
            }
        } header: {
            Text("입출고 \(transactions.count)건")
        } footer: {
            HelpDisclosure(text: "출고는 기기에 저장한 뒤 거래 당사자·금액·날짜·해시만 서버에 등록합니다. 기존 기록은 바꾸지 않고, 정정·취소는 새 기록으로 남깁니다. 왼쪽으로 밀어 정정할 수 있습니다. 예전 ERP 의 엑셀·CSV 자료를 한 번에 등록하려면 PC 웹의 ‘장부 → 엑셀로 한 번에 등록’을 써 주세요. 그렇게 등록한 거래도 이 앱의 ‘거래 확인’에 보입니다.")
        }
    }

    private func kindLabel(_ kind: LocalTransaction.Kind) -> String {
        switch kind {
        case .inbound: "입고"
        case .outbound: "출고"
        case .adjustment: "조정"
        }
    }

    private func correction(of transaction: LocalTransaction, cancel: Bool) -> TransactionDraft {
        var draft = TransactionDraft()
        draft.previousId = transaction.id
        draft.kind = transaction.kind
        draft.cancel = cancel
        draft.itemId = transaction.itemId
        draft.partnerId = transaction.partnerId
        draft.quantity = transaction.quantity
        draft.unitPrice = transaction.unitPrice
        draft.date = transaction.date
        draft.dueDate = transaction.dueDate
        draft.memo = transaction.memo
        return draft
    }

    private func retry(_ id: String) {
        retrying = id
        error = nil
        Task {
            defer { retrying = nil }
            do { try await vault.publish(transactionId: id) } catch { self.error = AppError.describe(error) }
        }
    }
}

// MARK: - 품목 · 거래처

private struct ItemList: View {
    @Environment(VaultSession.self) private var vault
    let manifest: VaultManifest
    @Binding var sheet: LedgerView.Sheet?
    @State private var removing: LocalItem?

    var body: some View {
        SwiftUI.Section {
            if manifest.items.isEmpty {
                Text("등록된 품목이 없습니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
            }
            ForEach(manifest.items) { item in
                let usage = manifest.usage(itemId: item.id)
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(item.name).font(.subheadline.weight(.semibold))
                        if !usage.editable { Image(systemName: "lock.fill").font(.caption2).foregroundStyle(Color.moarcMuted).accessibilityLabel("고칠 수 없음") }
                        Spacer()
                        Text("재고 \(stock(item.id))").font(.footnote.monospacedDigit()).foregroundStyle(Color.moarcMuted)
                    }
                    Text([item.code, item.spec, item.unit].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.footnote).foregroundStyle(Color.moarcMuted)
                }
                .contentShape(Rectangle())
                .onTapGesture { if usage.editable { sheet = .editItem(item) } else { vault.notice = usage.lockedReason } }
                .swipeActions(edge: .trailing) {
                    if usage.removable { Button("지우기", role: .destructive) { removing = item } }
                    if usage.editable { Button("고치기") { sheet = .editItem(item) }.tint(.moarcAccent) }
                }
            }
        } header: {
            Text("품목 \(manifest.items.count)개")
        } footer: {
            Text("재고는 이 기기에 기록한 입고·출고로 계산합니다. 눌러서 고치고, 밀어서 지울 수 있습니다. 상대 회사에 보낸 거래가 쓰는 품목(자물쇠)은 증빙값을 지키려고 고칠 수 없습니다.")
        }
        .confirmationDialog("‘\(removing?.name ?? "")’ 품목을 지울까요?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("지우기", role: .destructive) {
                guard let item = removing else { return }
                Task { do { try await vault.removeItem(id: item.id) } catch { vault.notice = AppError.describe(error) } }
            }
        } message: {
            Text("이 기기 장부에서 지워집니다.")
        }
    }

    private func stock(_ id: String) -> String {
        guard let balance = try? manifest.balance(for: id) else { return "-" }
        var text = Money.fixed(balance)
        while text.hasSuffix("0") { text.removeLast() }
        if text.hasSuffix(".") { text.removeLast() }
        return text
    }
}

private struct PartnerList: View {
    @Environment(VaultSession.self) private var vault
    let manifest: VaultManifest
    @Binding var sheet: LedgerView.Sheet?
    @State private var removing: LocalPartner?

    var body: some View {
        SwiftUI.Section {
            if manifest.partners.isEmpty {
                Text("등록된 거래처가 없습니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
            }
            ForEach(manifest.partners) { partner in
                let usage = manifest.usage(partnerId: partner.id)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 4) {
                        Text(partner.name).font(.subheadline.weight(.semibold))
                        if !usage.editable { Image(systemName: "lock.fill").font(.caption2).foregroundStyle(Color.moarcMuted).accessibilityLabel("고칠 수 없음") }
                    }
                    Text(partner.businessNumber.isEmpty ? "사업자등록번호 없음 · 출고 등록 불가" : Analytics.formatBusinessNumber(partner.businessNumber))
                        .font(.footnote.monospacedDigit())
                        .foregroundStyle(partner.businessNumber.isEmpty ? Color.moarcWarn : Color.moarcMuted)
                    if !partner.contact.isEmpty || !partner.terms.isEmpty {
                        Text([partner.contact, partner.terms].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.footnote).foregroundStyle(Color.moarcMuted)
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture { if usage.editable { sheet = .editPartner(partner) } else { vault.notice = usage.lockedReason } }
                .swipeActions(edge: .trailing) {
                    if usage.removable { Button("지우기", role: .destructive) { removing = partner } }
                    if usage.editable { Button("고치기") { sheet = .editPartner(partner) }.tint(.moarcAccent) }
                }
            }
        } header: {
            Text("거래처 \(manifest.partners.count)곳")
        } footer: {
            HelpDisclosure(text: "연락처·결제 조건은 이 기기에만 저장합니다. 서버에는 출고 시 구매기업 사업자등록번호만 등록됩니다. 상대 회사에 보낸 거래가 쓰는 거래처(자물쇠)는 증빙값을 지키려고 고칠 수 없습니다.")
        }
        .confirmationDialog("‘\(removing?.name ?? "")’ 거래처를 지울까요?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("지우기", role: .destructive) {
                guard let partner = removing else { return }
                Task { do { try await vault.removePartner(id: partner.id) } catch { vault.notice = AppError.describe(error) } }
            }
        } message: {
            Text("이 기기 장부에서 지워집니다.")
        }
    }
}

struct ItemFormView: View {
    @Environment(VaultSession.self) private var vault
    @Environment(\.dismiss) private var dismiss
    var editing: LocalItem? = nil
    @State private var name = ""
    @State private var code = ""
    @State private var unit = "EA"
    @State private var spec = ""
    @State private var pending = false
    @State private var error: String?

    init(editing: LocalItem? = nil) {
        self.editing = editing
        _name = State(initialValue: editing?.name ?? "")
        _code = State(initialValue: editing?.code ?? "")
        _unit = State(initialValue: editing?.unit ?? "EA")
        _spec = State(initialValue: editing?.spec ?? "")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("품목명 (필수)", text: $name).accessibilityIdentifier("item.name")
                    TextField("품목 코드", text: $code).textInputAutocapitalization(.characters)
                    TextField("단위", text: $unit)
                    TextField("규격", text: $spec)
                } footer: {
                    Text("품목 정보는 암호화해 이 기기에만 저장합니다.")
                }
                if let error { Section { NoticeBox(text: error, tone: .danger) } }
            }
            .navigationTitle(editing == nil ? "품목 추가" : "품목 고치기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("저장") { save() }.disabled(pending || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .interactiveDismissDisabled(pending)
    }

    private func save() {
        pending = true
        Task {
            defer { pending = false }
            do {
                if let editing {
                    try await vault.updateItem(id: editing.id, name: name, code: code, unit: unit, spec: spec)
                } else {
                    try await vault.addItem(name: name, code: code, unit: unit, spec: spec)
                }
                dismiss()
            } catch { self.error = AppError.describe(error) }
        }
    }
}

struct PartnerFormView: View {
    @Environment(VaultSession.self) private var vault
    @Environment(\.dismiss) private var dismiss
    var editing: LocalPartner? = nil
    @State private var name = ""
    @State private var number = ""
    @State private var contact = ""
    @State private var terms = ""
    @State private var pending = false
    @State private var error: String?

    init(editing: LocalPartner? = nil) {
        self.editing = editing
        _name = State(initialValue: editing?.name ?? "")
        _number = State(initialValue: editing?.businessNumber ?? "")
        _contact = State(initialValue: editing?.contact ?? "")
        _terms = State(initialValue: editing?.terms ?? "")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("거래처명 (필수)", text: $name).accessibilityIdentifier("partner.name")
                    TextField("사업자등록번호 10자리", text: $number)
                        .keyboardType(.numberPad)
                        .accessibilityIdentifier("partner.number")
                        .onChange(of: number) { _, value in
                            let digits = String(value.filter(\.isASCIIDigit).prefix(10))
                            if digits != value { number = digits }
                        }
                } footer: {
                    HelpDisclosure(text: "출고를 서버에 등록하려면 구매기업의 사업자등록번호가 필요합니다. 상대 기업도 플랫폼에 등록·진위확인되어 있어야 합니다.")
                }
                Section {
                    TextField("담당자 연락처", text: $contact)
                    TextField("결제 조건 (예: 월말 마감 60일)", text: $terms)
                } footer: {
                    Text("연락처와 결제 조건은 이 기기에만 저장합니다.")
                }
                if let error { Section { NoticeBox(text: error, tone: .danger) } }
            }
            .navigationTitle(editing == nil ? "거래처 추가" : "거래처 고치기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("저장") { save() }.disabled(pending || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .interactiveDismissDisabled(pending)
    }

    private func save() {
        pending = true
        Task {
            defer { pending = false }
            do {
                if let editing {
                    try await vault.updatePartner(id: editing.id, name: name, businessNumber: number, contact: contact, terms: terms)
                } else {
                    try await vault.addPartner(name: name, businessNumber: number, contact: contact, terms: terms)
                }
                dismiss()
            } catch { self.error = AppError.describe(error) }
        }
    }
}
