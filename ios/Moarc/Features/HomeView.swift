import Charts
import SwiftUI

/// 홈 (app/(app)/dashboard/role-dashboard.tsx 와 같은 구성과 말)
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(WorkspaceStore.self) private var store
    @Environment(VaultSession.self) private var vault
    let profile: SessionProfile
    @Binding var selection: MainView.Tab

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                // 장부가 이 기기에만 있고 백업 뒤 바뀌었으면 한 줄로 알린다(웹 BackupReminder).
                if vault.backupOutdated && (vault.presence == .present || vault.presence == .presentLegacy) {
                    Button { selection = .settings } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "externaldrive.badge.exclamationmark").foregroundStyle(Color.moarcWarn)
                            Text("장부를 백업하지 않았거나 백업한 뒤 바뀌었어요. 기기를 잃어버리면 되찾을 수 없어요.")
                                .font(.footnote).foregroundStyle(Color.moarcInk).multilineTextAlignment(.leading)
                            Spacer(minLength: 4)
                            Text("백업하기").font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcAccent)
                        }
                        .padding(12)
                        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("home.backupReminder")
                }
                if let state = store.state {
                    content(state)
                } else if store.phase == .error {
                    NoticeBox(text: store.error ?? "인터넷 연결을 확인해 주세요.", tone: .danger, title: "거래 현황을 불러오지 못했어요")
                    Button("다시 불러오기") { Task { await store.refresh() } }.buttonStyle(SecondaryButtonStyle())
                } else {
                    ProgressView("불러오는 중").frame(maxWidth: .infinity).padding(.top, 60)
                }
            }
            .padding(16)
        }
        .refreshable { await store.refresh() }
        .moarcScreen()
        .navigationTitle("홈")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: LedgerEvent.self) { DeliveryDetailView(event: $0, profile: profile) }
    }

    private func headline(_ tasks: [HomeTask]) -> String {
        let total = tasks.reduce(0) { $0 + $1.count }
        return total > 0 ? "할 일이 \(total)건 있어요" : "지금 처리할 일이 없어요"
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("\(profile.name)님, 안녕하세요").font(.body.weight(.semibold)).foregroundStyle(Color.moarcMuted)
                Spacer()
                EnvironmentRibbon(environment: model.environment, mfaBypassed: model.mfaBypassedForTest)
            }
            SyncStatusLine().padding(.top, 2)
        }
    }

    @ViewBuilder private func content(_ state: WorkspaceState) -> some View {
        let side: CompanySide = profile.isBuyer ? .buyer : .supplier
        let decisions = store.decisions
        let related = store.events(side: side)
        let waiting = related.filter { decisions[$0.id] == nil }
        let disputed = related.filter { decisions[$0.id]?.decision == .disputed }
        let confirmed = related.filter { decisions[$0.id]?.decision == .confirmed }
        let today = CalendarDay.today(store.readAt ?? Date())
        let ready = related.filter { Analytics.readiness($0, decision: decisions[$0.id], today: today).ready }
        let needsEvidence = related.filter { $0.reasonCode != .cancellation && $0.evidenceHashes.isEmpty }
        let todo = tasks(waiting: waiting.count, disputed: disputed.count, needsEvidence: needsEvidence.count, ready: ready.count)

        // 웹 홈과 같은 순서: 한 문장 요약 → 할 일과 주 버튼 → 합계 → 최근 거래 → 월별 납품
        Text(headline(todo)).font(.largeTitle.weight(.bold)).foregroundStyle(Color.moarcInk)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
        if store.phase == .error, let error = store.error { NoticeBox(text: "\(error) 마지막으로 불러온 내용을 보여 드려요.", tone: .danger) }
        if state.truncated == true {
            NoticeBox(text: "최근 거래 1,000건만 보고 있어요. 그보다 오래된 거래는 합계에 들어가지 않아요.", tone: .warn)
        }

        TaskListCard(tasks: todo, isBuyer: profile.isBuyer, selection: $selection)

        SummaryCard(rows: [
            SummaryRow(label: profile.isBuyer ? "받은 거래 금액" : "기록한 거래 금액", hint: "\(related.count)건",
                       value: Money.format(Money.sum(related.map(\.amount))), tone: .accent),
            SummaryRow(label: profile.isBuyer ? "확인해 줄 거래" : "확인 기다리는 중", value: "\(waiting.count)건", tone: waiting.isEmpty ? .neutral : .accent),
            SummaryRow(label: "확인 완료", value: "\(confirmed.count)건", tone: confirmed.isEmpty ? .neutral : .ok),
        ])

        SectionCard(title: "최근 거래") {
            if related.isEmpty {
                Text(profile.isBuyer ? "거래하는 회사가 납품을 기록하면 여기에 보여요." : "장부 탭에서 납품을 기록하면 여기에 보여요.")
                    .font(.subheadline).foregroundStyle(Color.moarcMuted)
            } else {
                VStack(spacing: 0) {
                    ForEach(related.prefix(5)) { event in
                        NavigationLink(value: event) {
                            EventRow(event: event, decision: decisions[event.id], buyerView: profile.isBuyer)
                        }
                        .buttonStyle(.plain)
                        if event.id != related.prefix(5).last?.id { Divider() }
                    }
                }
            }
        }

        if !profile.isBuyer && !related.isEmpty {
            SectionCard(title: "월별 납품 금액", subtitle: "최근 6개월 · 납품일 기준") {
                MonthlyTrendChart(buckets: Analytics.monthlyTrend(related, today: today))
            }
        }
    }

    private func tasks(waiting: Int, disputed: Int, needsEvidence: Int, ready: Int) -> [HomeTask] {
        let all: [HomeTask] = profile.isBuyer ? [
            HomeTask(title: "확인해 줄 거래", count: waiting, tone: .accent, tab: .deliveries),
            HomeTask(title: "문제가 있다고 한 거래", count: disputed, tone: .danger, tab: .deliveries),
        ] : [
            HomeTask(title: "상대 회사가 문제가 있다고 한 거래", count: disputed, tone: .danger, tab: .deliveries),
            HomeTask(title: "서류를 붙여야 하는 거래", count: needsEvidence, tone: .warn, tab: .ledger),
            HomeTask(title: profile.isAdmin ? "은행에 낼 수 있는 거래" : "관리자가 제출 서류를 만들 수 있는 거래",
                     count: ready, tone: .ok, tab: .deliveries),
        ]
        return all.filter { $0.count > 0 }
    }
}

struct HomeTask: Identifiable {
    let title: String
    let count: Int
    let tone: Tone
    let tab: MainView.Tab
    var id: String { title }
}

/// 홈의 첫 구획. 지금 할 일 줄과, 화면의 주 버튼 하나(납품 기록하기 / 받은 거래 확인하기).
struct TaskListCard: View {
    let tasks: [HomeTask]
    let isBuyer: Bool
    @Binding var selection: MainView.Tab

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if tasks.isEmpty {
                Label(isBuyer ? "확인해 줄 거래가 없어요." : "새 거래를 기록하면 상대 회사가 확인할 수 있어요.", systemImage: "checkmark")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.moarcInk)
                    .labelStyle(OkLabelStyle())
            } else {
                VStack(spacing: 0) {
                    ForEach(tasks) { task in
                        Button { selection = task.tab } label: {
                            HStack(spacing: 14) {
                                Text(task.title).font(.body.weight(.semibold)).foregroundStyle(Color.moarcInk)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 0)
                                Text("\(task.count)건")
                                    .font(.headline.weight(.bold).monospacedDigit())
                                    .foregroundStyle(task.tone.foreground)
                                Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcMuted)
                            }
                            .padding(.vertical, 14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("눌러서 해당 화면으로 가요")
                        if task.id != tasks.last?.id { Divider() }
                    }
                }
            }
            Button(isBuyer ? "받은 거래 확인하기" : "+ 납품 기록하기") { selection = isBuyer ? .deliveries : .ledger }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("home.primary")
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

struct SummaryRow: Identifiable {
    let label: String
    var hint: String? = nil
    let value: String
    var tone: Tone = .neutral
    var id: String { label }
}

/// 장부의 합계처럼: 첫 숫자는 크게, 아래에 이중 밑줄(회계에서 최종 합계 표시). 나머지는 이름과 값만 한 줄씩.
struct SummaryCard: View {
    let rows: [SummaryRow]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let total = rows.first {
                VStack(alignment: .leading, spacing: 6) {
                    Text(total.label).font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcMuted)
                    Text(total.value)
                        .font(.largeTitle.weight(.bold).monospacedDigit())
                        .foregroundStyle(Color.moarcInk)
                        .minimumScaleFactor(0.5)
                        .lineLimit(1)
                        .padding(.bottom, 4)
                        .overlay(alignment: .bottom) {
                            VStack(spacing: 2) {
                                Rectangle().frame(height: 1.2)
                                Rectangle().frame(height: 1.2)
                            }
                            .foregroundStyle(Color.moarcInk)
                            .offset(y: 2)
                        }
                    if let hint = total.hint { Text(hint).font(.footnote).foregroundStyle(Color.moarcMuted).padding(.top, 4) }
                }
                .padding(.bottom, 14)
                .accessibilityElement(children: .combine)
            }
            ForEach(rows.dropFirst()) { row in
                Divider()
                HStack(alignment: .firstTextBaseline) {
                    Text(row.label).font(.subheadline).foregroundStyle(Color.moarcMuted)
                    Spacer(minLength: 8)
                    Text(row.value)
                        .font(.title3.weight(.bold).monospacedDigit())
                        .foregroundStyle(row.tone == .neutral ? Color.moarcInk : row.tone.foreground)
                }
                .padding(.vertical, 12)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

/// 체크 표시만 초록으로
struct OkLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) {
            configuration.icon.foregroundStyle(Color.moarcOk).fontWeight(.bold)
            configuration.title
        }
    }
}

struct MonthlyTrendChart: View {
    let buckets: [Analytics.Bucket]

    var body: some View {
        let total = Money.sum(buckets.map(\.amount))
        VStack(alignment: .leading, spacing: 10) {
            Text(Money.format(total)).font(.title2.weight(.bold).monospacedDigit()).foregroundStyle(Color.moarcInk)
            if buckets.allSatisfy({ $0.count == 0 }) {
                Text("최근 6개월 동안 납품한 거래가 없어요.").font(.footnote).foregroundStyle(Color.moarcMuted)
            } else {
                Chart(buckets) { bucket in
                    BarMark(x: .value("달", bucket.label), y: .value("금액", (try? Money.scaled(bucket.amount)).map { Double($0) / 10_000 } ?? 0))
                        .foregroundStyle(Color.moarcAccent.gradient)
                        .cornerRadius(4)
                }
                .chartYAxis(.hidden)
                .frame(height: 150)
                .accessibilityLabel("최근 6개월 월별 납품 금액")
                .accessibilityValue(buckets.map { "\($0.label) \(Money.format($0.amount))" }.joined(separator: ", "))
            }
        }
    }
}

/// 거래 목록 한 줄
struct EventRow: View {
    let event: LedgerEvent
    let decision: Decision?
    let buyerView: Bool

    var body: some View {
        let status = Confirmation(decision)
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(Analytics.formatBusinessNumber(buyerView ? event.supplierNumber : event.buyerNumber))
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcInk)
                Text("납품 \(CalendarDay.display(event.deliveredOn)) · 결제일 \(CalendarDay.display(event.dueOn))")
                    .font(.footnote).foregroundStyle(Color.moarcMuted)
                if event.reasonCode == .correction { StatusBadge(text: "고친 거래", tone: .neutral) }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 6) {
                AmountText(amount: event.amount, font: .subheadline.weight(.semibold))
                StatusBadge(text: status.label, tone: status.tone)
            }
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
