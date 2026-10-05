import SwiftUI

/// 제출 자료 만들기 (app/(app)/workspace/finance-panel.tsx)
struct SubmissionView: View {
    @Environment(AppModel.self) private var model
    @Environment(WorkspaceStore.self) private var store
    let profile: SessionProfile
    @State private var selected: Set<String> = []
    @State private var pending = false
    @State private var notice: (String, Tone)?
    @State private var archiveURL: URL?

    var body: some View {
        let today = CalendarDay.today(store.readAt ?? Date())
        let decisions = store.decisions
        let events = store.events(side: .supplier)
        let readiness = Dictionary(events.map { ($0.id, Analytics.readiness($0, decision: decisions[$0.id], today: today)) }, uniquingKeysWith: { a, _ in a })
        let ready = events.filter { readiness[$0.id]?.ready == true }
        let confirmed = events.filter { decisions[$0.id]?.decision == .confirmed }
        let blockers = Dictionary(grouping: events.compactMap { readiness[$0.id] }.filter { !$0.ready }, by: \.label).mapValues(\.count)

        List {
            Section {
                LabeledContent("등록 매출채권") { Text(Money.format(Money.sum(events.map(\.amount)))).monospacedDigit() }
                LabeledContent("상대방 확인 완료") { Text("\(Money.format(Money.sum(confirmed.map(\.amount)))) · \(confirmed.count)건").monospacedDigit() }
                LabeledContent("제출 준비 완료") { Text("\(Money.format(Money.sum(ready.map(\.amount)))) · \(ready.count)건").monospacedDigit().foregroundStyle(Color.moarcOk) }
                if !blockers.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(blockers.sorted(by: { $0.key < $1.key }), id: \.key) { label, count in
                                StatusBadge(text: "\(label) \(count)건", tone: label.contains("이의") ? .danger : .warn)
                            }
                        }
                    }
                }
            } header: {
                Text("제출 준비 현황")
            } footer: {
                HelpDisclosure(text: "거래 확인·원본 연결·지급예정일을 점검합니다. ‘제출 준비 완료’는 금융 승인을 뜻하지 않습니다.")
            }

            if let notice { Section { NoticeBox(text: notice.0, tone: notice.1).accessibilityIdentifier("submission.notice") }.listRowBackground(Color.clear) }
            if !profile.isAdmin {
                Section { Text("제출 파일은 관리자만 만들 수 있습니다.").font(.subheadline).foregroundStyle(Color.moarcMuted) }
                    .listRowBackground(Color.clear)
            }
            if store.state?.truncated == true {
                Section { NoticeBox(text: "최근 1,000건만 표시합니다. 이전 정정 이력이 없는 거래는 제출 묶음을 만들 수 없습니다.", tone: .warn) }
                    .listRowBackground(Color.clear)
            }

            Section {
                if events.isEmpty { Text("등록된 매출 거래가 없습니다.").font(.footnote).foregroundStyle(Color.moarcMuted) }
                ForEach(events) { event in
                    let check = readiness[event.id]!
                    Button { toggle(event.id, ready: check.ready) } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: selected.contains(event.id) ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(check.ready && profile.isAdmin ? Color.moarcAccent : Color.moarcLine)
                                .font(.title3)
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(Analytics.formatBusinessNumber(event.buyerNumber)).font(.subheadline.weight(.semibold))
                                    Spacer()
                                    AmountText(amount: event.amount, font: .subheadline.weight(.semibold))
                                }
                                Text("납품 \(event.deliveredOn) · 지급예정 \(event.dueOn) · 원본 \(event.evidenceHashes.count)개")
                                    .font(.footnote).foregroundStyle(Color.moarcMuted)
                                StatusBadge(text: check.label, tone: check.ready ? .ok : (check.code == .disputed ? .danger : .warn))
                                if !check.ready { Text(check.detail).font(.caption).foregroundStyle(Color.moarcMuted) }
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!check.ready || !profile.isAdmin || pending)
                }
            } header: {
                HStack {
                    Text("1. 제출할 거래 고르기 (\(selected.count)/20)")
                    Spacer()
                    if profile.isAdmin && !ready.isEmpty {
                        Button(selected.isEmpty ? "준비된 거래 선택" : "선택 해제") {
                            selected = selected.isEmpty ? Set(ready.prefix(20).map(\.id)) : []
                        }
                        .font(.footnote.weight(.semibold))
                        .textCase(nil)
                        .accessibilityIdentifier("submission.select")
                    }
                }
            }

            Section {
                // 웹 제출 자료 화면과 같은 설명 (파일 형식 자체는 바꾸지 않음)
                DisclosureGroup("ZIP에 들어가는 파일 보기") {
                ForEach([("문서", "검토 요약", "거래 내용과 상대방 확인 결과를 읽기 쉽게 정리"), ("엑셀용", "거래 목록", "엑셀 같은 표 프로그램에서 열 수 있는 목록"),
                         ("확인 기록", "검증 자료", "상대방 확인과 정정 이력"), ("위변조 확인", "파일 목록", "파일이 바뀌지 않았는지 확인하는 값")], id: \.0) { kind, title, detail in
                    HStack(alignment: .top) {
                        Text(kind).font(.footnote.weight(.bold)).foregroundStyle(Color.moarcAccent).frame(width: 76, alignment: .leading)
                        VStack(alignment: .leading) {
                            Text(title).font(.subheadline.weight(.semibold))
                            Text(detail).font(.footnote).foregroundStyle(Color.moarcMuted)
                        }
                    }
                }
                }
                .font(.subheadline)
                Button(action: generate) {
                    HStack { Text("제출 묶음(ZIP) 만들기"); Spacer(); if pending { ProgressView() } }
                }
                .disabled(!profile.isAdmin || selected.isEmpty || pending)
                .accessibilityIdentifier("submission.generate")
                if let archiveURL {
                    ShareLink(item: archiveURL) { Label("ZIP 저장·공유", systemImage: "square.and.arrow.up") }
                }
            } header: {
                Text("2. 제출 묶음 만들기")
            } footer: {
                HelpDisclosure(text: "파일은 이 기기에서 만들어지며 은행으로 자동 전송되지 않습니다. 저장한 뒤 원하는 제출처에 직접 전달하세요. 품목·단가·원본 파일은 포함되지 않습니다.")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .navigationTitle("제출 서류")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refresh() }
    }

    private func toggle(_ id: String, ready: Bool) {
        guard ready, profile.isAdmin else { return }
        if selected.contains(id) { selected.remove(id); return }
        guard selected.count < 20 else { notice = ("한 번에 최대 20건까지 선택할 수 있습니다.", .danger); return }
        selected.insert(id)
    }

    private func generate() {
        guard let workspace = model.workspace, !selected.isEmpty else { return }
        pending = true
        notice = nil
        archiveURL = nil
        let chosen = selected
        let supplierId = profile.company.id
        Task {
            defer { pending = false }
            do {
                // 표시된 화면 이후에 정정·취소가 있었을 수 있으므로 최신 기록으로 다시 검사한다.
                let latest = try await workspace.state()
                let decisions = Dictionary(latest.decisions.map { ($0.eventId, $0) }, uniquingKeysWith: { a, _ in a })
                let current = Analytics.companyEvents(latest.events, companyId: supplierId, side: .supplier).filter { chosen.contains($0.id) }
                let day = CalendarDay.today()
                guard current.count == chosen.count,
                      current.allSatisfy({ Analytics.readiness($0, decision: decisions[$0.id], today: day).ready }) else {
                    selected = []
                    throw AppError.message("선택한 거래의 상태가 바뀌었습니다. 최신 현황을 확인하고 다시 선택해 주세요.")
                }
                let packets = try current.map { event in
                    SubmissionPacket(event: event, confirmation: decisions[event.id]!, lineage: try SubmissionPackage.lineage(of: event, in: latest.events))
                }
                let generatedAt = Timestamp.iso()
                let archive = try await Task.detached(priority: .userInitiated) {
                    try SubmissionPackage.archive(packets, generatedAt: generatedAt, supplierId: supplierId)
                }.value
                let directory = FileManager.default.temporaryDirectory.appending(path: "submission-export", directoryHint: .isDirectory)
                try? FileManager.default.removeItem(at: directory)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                let url = directory.appending(path: archive.filename)
                try archive.data.write(to: url, options: [.atomic, .completeFileProtection])
                archiveURL = url
                selected = []
                notice = ("\(packets.count)건을 \(archive.packageId) 묶음으로 만들었습니다. ‘ZIP 저장·공유’로 저장해 주세요. 은행으로 자동 전송되지 않았습니다.", .ok)
                await store.refresh()
            } catch {
                notice = (AppError.describe(error), .danger)
            }
        }
    }
}
