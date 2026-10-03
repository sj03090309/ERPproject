import SwiftUI

/// 입출고 기록·정정·취소 작성
struct TransactionFormView: View {
    @Environment(VaultSession.self) private var vault
    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var draft: TransactionDraft
    @State private var pending = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            if let manifest = vault.manifest {
                form(manifest)
            } else {
                ContentUnavailableView("보관함이 잠겼습니다", systemImage: "lock", description: Text("장부 탭에서 보관함을 다시 열어 주세요."))
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } } }
            }
        }
        .interactiveDismissDisabled(pending)
    }

    @ViewBuilder private func form(_ manifest: VaultManifest) -> some View {
        let prior = draft.previousId.flatMap(manifest.transaction)
        let amount = amountPreview()
        Form {
            if let prior {
                Section {
                    LabeledContent("이전 기록", value: "\(manifest.item(prior.itemId)?.name ?? "-") · \(prior.quantity) × \(Money.format(prior.unitPrice))")
                    LabeledContent("거래일", value: prior.date)
                    if prior.kind == .outbound && !prior.published {
                        NoticeBox(text: "이전 거래의 최소정보를 먼저 서버에 등록해 주세요(목록의 ‘등록 재시도’).", tone: .warn)
                    }
                } header: {
                    Text(draft.cancel ? "취소 기록" : "정정 기록")
                } footer: {
                    HelpDisclosure(text: "기존 기록은 바꾸지 않습니다. 이전 기록을 참조하는 새 기록을 남기고, 출고라면 서버에도 정정 이벤트로 등록합니다.")
                }
            } else {
                Section {
                    Picker("구분", selection: $draft.kind) {
                        Text("출고 (납품)").tag(LocalTransaction.Kind.outbound)
                        Text("입고").tag(LocalTransaction.Kind.inbound)
                    }
                    .pickerStyle(.segmented)
                    Picker("품목", selection: $draft.itemId) {
                        if manifest.items.isEmpty { Text("품목을 먼저 추가하세요").tag("") }
                        ForEach(manifest.items) { Text($0.name).tag($0.id) }
                    }
                    Picker(draft.kind == .outbound ? "구매기업" : "거래처", selection: $draft.partnerId) {
                        Text("선택 안 함").tag(String?.none)
                        ForEach(manifest.partners) { partner in
                            Text(partner.businessNumber.isEmpty ? "\(partner.name) (번호 없음)" : partner.name).tag(String?.some(partner.id))
                        }
                    }
                } footer: {
                    if draft.kind == .outbound {
                        HelpDisclosure(text: "출고는 구매기업 사업자등록번호와 금액·날짜·해시만 서버에 등록합니다. 품목·수량·단가는 이 기기에만 남습니다.")
                    }
                }
            }

            Section {
                TextField("수량", text: $draft.quantity).keyboardType(.decimalPad).accessibilityIdentifier("tx.quantity")
                TextField("단가 (원)", text: $draft.unitPrice).keyboardType(.decimalPad).accessibilityIdentifier("tx.price")
                LabeledContent("금액") {
                    Text(draft.cancel ? "0원 (취소)" : (amount.map(Money.format) ?? "-"))
                        .monospacedDigit().fontWeight(.semibold)
                }
            } footer: {
                HelpDisclosure(text: "소수점 4자리까지 입력할 수 있습니다. 금액은 수량 × 단가를 반올림해 계산합니다.")
            }

            Section {
                DatePicker("거래일", selection: dateBinding(\.date), displayedComponents: .date)
                DatePicker("지급예정일", selection: dateBinding(\.dueDate), in: (CalendarDay.date(draft.date) ?? .distantPast)..., displayedComponents: .date)
                HStack {
                    ForEach([0, 30, 60, 90], id: \.self) { days in
                        Button(days == 0 ? "당일" : "\(days)일") {
                            draft.dueDate = CalendarDay.offset(draft.date, days: days)
                        }
                        .buttonStyle(.bordered)
                        .font(.footnote)
                    }
                }
            }
            .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)

            Section {
                TextField(prior == nil ? "메모 (명세서 번호 등)" : "메모", text: $draft.memo, axis: .vertical)
                if prior != nil {
                    TextField("정정 사유 (필수)", text: $draft.reason, axis: .vertical)
                }
            } footer: {
                Text(prior == nil ? "메모는 이 기기에만 저장합니다." : "사유 원문은 기기에만 저장되고 서버에는 정정 관계만 남습니다.")
            }

            Section {
                if !manifest.documents.isEmpty {
                    NavigationLink {
                        DocumentPicker(documents: manifest.documents, selected: $draft.documentIds)
                    } label: {
                        LabeledContent("보관한 원본에서 선택", value: draft.documentIds.isEmpty ? "없음" : "\(draft.documentIds.count)개")
                    }
                }
                FileIntakeButtons(files: $draft.newFiles, error: $error)
                PendingFileList(files: $draft.newFiles)
                if let prior, !prior.attachments.isEmpty {
                    Text("이전 기록의 원본 \(prior.attachments.count)개가 함께 연결됩니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
                }
            } header: {
                Text("원본 증빙")
            } footer: {
                HelpDisclosure(text: "연결한 원본의 해시가 서버 기록에 포함되어 제출 자료의 원본 점검에 쓰입니다. 원본 파일 자체는 보내지 않습니다.")
            }

            if let error { Section { NoticeBox(text: error, tone: .danger) } }
        }
        .navigationTitle(prior == nil ? "입출고 기록" : (draft.cancel ? "취소 기록" : "정정 기록"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button {
                    save()
                } label: {
                    if pending { ProgressView() } else { Text(saveTitle(prior: prior)) }
                }
                .disabled(pending)
                .accessibilityIdentifier("tx.save")
            }
        }
    }

    private func saveTitle(prior: LocalTransaction?) -> String {
        (prior?.kind ?? draft.kind) == .outbound ? "저장·등록" : "저장"
    }

    private func amountPreview() -> String? {
        try? Money.multiply(quantity: Money.normalizeInput(draft.quantity), price: Money.normalizeInput(draft.unitPrice))
    }

    private func dateBinding(_ keyPath: WritableKeyPath<TransactionDraft, String>) -> Binding<Date> {
        Binding {
            CalendarDay.date(draft[keyPath: keyPath]) ?? Date()
        } set: { value in
            draft[keyPath: keyPath] = CalendarDay.string(value)
            if keyPath == \.date && draft.dueDate < draft.date { draft.dueDate = draft.date }
        }
    }

    private func save() {
        pending = true
        error = nil
        Task {
            defer { pending = false }
            do {
                if let warning = try await vault.recordTransaction(draft) {
                    vault.notice = warning
                } else {
                    vault.notice = (draft.previousId.flatMap { vault.manifest?.transaction($0) }?.kind ?? draft.kind) == .outbound
                        ? "기기에 암호화해 저장하고 서버에 거래 최소정보를 등록했습니다."
                        : "기기에 암호화해 저장했습니다."
                }
                await store.refresh()
                dismiss()
            } catch {
                self.error = AppError.describe(error)
            }
        }
    }
}

private struct DocumentPicker: View {
    let documents: [AttachmentRef]
    @Binding var selected: [String]

    var body: some View {
        List(documents) { document in
            Button {
                if let index = selected.firstIndex(of: document.id) { selected.remove(at: index) } else { selected.append(document.id) }
            } label: {
                HStack {
                    Image(systemName: selected.contains(document.id) ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(selected.contains(document.id) ? Color.moarcAccent : Color.moarcMuted)
                    VStack(alignment: .leading) {
                        Text(document.name).foregroundStyle(Color.moarcInk).lineLimit(1)
                        Text("\(document.format ?? "-") · \(document.size.map(DocumentInspector.formatSize) ?? "-")").font(.footnote).foregroundStyle(Color.moarcMuted)
                    }
                }
            }
        }
        .navigationTitle("원본 선택")
    }
}
