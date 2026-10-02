import Charts
import SwiftUI

/// 업무 현황 (app/(app)/dashboard/role-dashboard.tsx 와 같은 지표)
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(WorkspaceStore.self) private var store
    let profile: SessionProfile
    @Binding var selection: MainView.Tab

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if let state = store.state {
                    content(state)
                } else if store.phase == .error {
                    NoticeBox(text: store.error ?? "네트워크 연결을 확인해 주세요.", tone: .danger, title: "업무 현황을 불러오지 못했습니다")
                    Button("다시 불러오기") { Task { await store.refresh() } }.buttonStyle(SecondaryButtonStyle())
                } else {
                    ProgressView("업무 화면을 불러오는 중입니다").frame(maxWidth: .infinity).padding(.top, 60)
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

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("업무 현황").font(.largeTitle.weight(.bold)).foregroundStyle(Color.moarcInk)
                Spacer()
                EnvironmentRibbon(environment: model.environment, mfaBypassed: model.mfaBypassedForTest)
            }
            Text("\(profile.name)님, 오늘 할 일부터 확인하세요.")
                .font(.body).foregroundStyle(Color.moarcMuted)
            SyncStatusLine().padding(.top, 2)
        }
    }

    @ViewBuilder private func content(_ state: WorkspaceState) -> some View {
        let side: CompanySide = profile.isBuyer ? .buyer : .supplier
        let decisions = store.decisions
        let related = store.events(side: side)
        let waiting = related.filter { decisions[$0.id] == nil }
        let disputed = related.filter { decisions[$0.id]?.decision == .disputed }
        let today = CalendarDay.today(store.readAt ?? Date())
        let ready = related.filter { Analytics.readiness($0, decision: decisions[$0.id], today: today).ready }
        let needsEvidence = related.filter { $0.reasonCode != .cancellation && $0.evidenceHashes.isEmpty }

        if store.phase == .error, let error = store.error { NoticeBox(text: "\(error) 이전 조회 결과를 표시하고 있습니다.", tone: .danger) }
        if state.truncated == true {
            NoticeBox(text: "최근 1,000건 기준 요약입니다. 이전 거래는 이 화면의 합계에 포함되지 않습니다.", tone: .warn)
        }

        // 웹 홈과 같은 순서: 지금 할 일 → 숫자 세 가지 → 그래프 → 최근 거래
        TaskListCard(tasks: tasks(waiting: waiting.count, disputed: disputed.count, needsEvidence: needsEvidence.count, ready: ready.count),
                     emptyAction: profile.isBuyer ? (label: "거래 확인 열기", tab: MainView.Tab.deliveries) : (label: "장부에 기록하기", tab: MainView.Tab.ledger),
                     selection: $selection)

        SummaryCard(rows: profile.isBuyer ? [
            SummaryRow(label: "받은 거래", hint: "우리 회사가 구매자로 지정된 거래", value: "\(related.count)건", icon: "tray.full"),
            SummaryRow(label: "확인할 거래", hint: "금액과 날짜를 확인해 주세요", value: "\(waiting.count)건", icon: "clock", tone: waiting.isEmpty ? .neutral : .accent),
            SummaryRow(label: "이의를 남긴 거래", hint: "공급기업의 정정을 기다리는 중", value: "\(disputed.count)건", icon: "exclamationmark.bubble", tone: disputed.isEmpty ? .neutral : .danger),
        ] : [
            SummaryRow(label: "등록한 거래 금액", hint: "\(related.count)건 · 실제 입금 여부는 따로 확인", value: Money.format(Money.sum(related.map(\.amount))), icon: "wonsign.circle", tone: .accent),
            SummaryRow(label: "상대방 확인 대기", hint: disputed.isEmpty ? "구매기업이 확인하면 바뀝니다" : "이의 \(disputed.count)건은 따로 표시", value: "\(waiting.count)건", icon: "clock"),
            SummaryRow(label: "제출할 수 있는 거래", hint: "상대방 확인·원본·지급예정일 점검 완료", value: "\(ready.count)건", icon: "checkmark.seal", tone: ready.isEmpty ? .neutral : .ok),
        ])

        SectionCard(title: "납품 추이", subtitle: "최근 8주 · 납품일 기준") {
            WeeklyTrendChart(buckets: Analytics.weeklyTrend(related, today: today))
        }

        SectionCard(title: "거래 확인 현황", subtitle: "상대방이 확인한 결과") {
            ConfirmationBreakdown(events: related, decisions: decisions)
        }

        SectionCard(title: "최근 거래") {
            if related.isEmpty {
                Text(profile.isBuyer ? "공급기업이 거래를 등록하면 여기에서 확인할 수 있습니다." : "장부 탭에서 출고를 기록하면 첫 거래가 등록됩니다.")
                    .font(.subheadline).foregroundStyle(Color.moarcMuted)
            } else {
                VStack(spacing: 0) {
                    ForEach(related.prefix(6)) { event in
                        NavigationLink(value: event) {
                            EventRow(event: event, decision: decisions[event.id], buyerView: profile.isBuyer)
                        }
                        .buttonStyle(.plain)
                        if event.id != related.prefix(6).last?.id { Divider() }
                    }
                }
            }
        }
    }

    private func tasks(waiting: Int, disputed: Int, needsEvidence: Int, ready: Int) -> [HomeTask] {
        if profile.isBuyer {
            return [
                HomeTask(title: "확인할 거래", detail: "금액과 날짜가 맞으면 확인, 다르면 이의를 남겨 주세요.", count: waiting, tone: .accent, tab: .deliveries),
                HomeTask(title: "이의를 남긴 거래", detail: "공급기업이 정정 기록을 올리면 다시 확인합니다.", count: disputed, tone: .danger, tab: .deliveries),
            ]
        }
        return [
            HomeTask(title: "이의가 남은 거래", detail: "내용을 확인하고 장부에서 정정 기록을 등록해 주세요.", count: disputed, tone: .danger, tab: .ledger),
            HomeTask(title: "원본 파일을 연결할 거래", detail: "거래명세서 같은 원본을 연결해야 제출 자료가 완성됩니다.", count: needsEvidence, tone: .warn, tab: .ledger),
            HomeTask(title: profile.isAdmin ? "제출할 수 있는 거래" : "관리자 내려받기를 기다리는 거래",
                     detail: profile.isAdmin ? "거래 확인 탭의 ‘제출 자료’에서 파일로 만듭니다." : "제출 파일은 관리자가 만들 수 있습니다.",
                     count: ready, tone: .ok, tab: .deliveries),
        ]
    }
}

struct HomeTask: Identifiable {
    let title: String
    let detail: String
    let count: Int
    let tone: Tone
    let tab: MainView.Tab
    var id: String { title }
}

/// 홈의 첫 구획. 지금 손이 가야 하는 일만 보여 주고, 없으면 없다고 분명히 말한다.
struct TaskListCard: View {
    let tasks: [HomeTask]
    let emptyAction: (label: String, tab: MainView.Tab)
    @Binding var selection: MainView.Tab

    var body: some View {
        let active = tasks.filter { $0.count > 0 }
        SectionCard(title: "지금 할 일") {
            if active.isEmpty {
                HStack(alignment: .top, spacing: 14) {
                    Image(systemName: "checkmark")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.moarcSurface)
                        .frame(width: 44, height: 44)
                        .background(Color.moarcOk, in: Circle())
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("지금 처리할 일이 없습니다").font(.headline).foregroundStyle(Color.moarcInk)
                        Text("새 거래가 생기면 여기에 바로 표시됩니다.").font(.subheadline).foregroundStyle(Color.moarcMuted)
                        Button("\(emptyAction.label) ›") { selection = emptyAction.tab }
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.moarcAccent)
                            .padding(.top, 4)
                    }
                    Spacer(minLength: 0)
                }
                .padding(16)
                .background(Color.moarcOkSoft, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else {
                VStack(spacing: 10) {
                    ForEach(active) { task in
                        Button { selection = task.tab } label: {
                            HStack(spacing: 14) {
                                Text("\(task.count)")
                                    .font(.title3.weight(.bold).monospacedDigit())
                                    .foregroundStyle(task.tone.foreground)
                                    .frame(minWidth: 48, minHeight: 48)
                                    .background(task.tone.background, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(task.title).font(.headline).foregroundStyle(Color.moarcInk)
                                    Text(task.detail).font(.subheadline).foregroundStyle(Color.moarcMuted)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcMuted)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.moarcLine))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("눌러서 해당 화면으로 이동")
                    }
                }
            }
        }
    }
}

struct SummaryRow: Identifiable {
    let label: String
    let hint: String
    let value: String
    let icon: String
    var tone: Tone = .neutral
    var id: String { label }
}

/// 핵심 숫자 세 가지. 한 줄에 하나씩: 왼쪽 설명, 오른쪽 숫자.
struct SummaryCard: View {
    let rows: [SummaryRow]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows) { row in
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Label(row.label, systemImage: row.icon)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.moarcMuted)
                        Text(row.hint).font(.footnote).foregroundStyle(Color.moarcMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    Text(row.value)
                        .font(.title2.weight(.bold).monospacedDigit())
                        .foregroundStyle(row.tone == .neutral ? Color.moarcInk : row.tone.foreground)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 16)
                .accessibilityElement(children: .combine)
                if row.id != rows.last?.id { Divider().padding(.leading, 18) }
            }
        }
        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.moarcLine, lineWidth: 1))
    }
}

struct WeeklyTrendChart: View {
    let buckets: [Analytics.Bucket]

    var body: some View {
        if buckets.allSatisfy({ $0.count == 0 }) {
            Text("최근 8주에 등록된 납품이 없습니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
        } else {
            Chart(buckets) { bucket in
                BarMark(x: .value("주", bucket.label), y: .value("건수", bucket.count))
                    .foregroundStyle(Color.moarcAccent.gradient)
                    .cornerRadius(4)
                    .annotation(position: .top) {
                        if bucket.count > 0 { Text("\(bucket.count)").font(.caption).foregroundStyle(Color.moarcMuted) }
                    }
            }
            .chartYAxis { AxisMarks(position: .leading, values: .automatic(desiredCount: 3)) }
            .frame(height: 160)
            .accessibilityLabel("최근 8주 주별 납품 건수")
        }
    }
}

struct ConfirmationBreakdown: View {
    let events: [LedgerEvent]
    let decisions: [String: Decision]

    var body: some View {
        let groups = Confirmation.allCases.map { status in
            (status, events.filter { Confirmation(decisions[$0.id]) == status })
        }
        if events.isEmpty {
            Text("표시할 거래가 없습니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
        } else {
            Chart(groups, id: \.0) { status, matches in
                BarMark(x: .value("건수", matches.count), stacking: .normalized)
                    .foregroundStyle(by: .value("상태", status.label))
            }
            .chartForegroundStyleScale(["확인 대기": Color.moarcWarn, "확인 완료": Color.moarcOk, "이의 제기": Color.moarcDanger])
            .chartXAxis(.hidden)
            .frame(height: 44)
            VStack(spacing: 6) {
                ForEach(groups, id: \.0) { status, matches in
                    HStack {
                        Circle().fill(status.tone.foreground).frame(width: 8, height: 8)
                        Text(status.label).font(.footnote)
                        Spacer()
                        Text("\(matches.count)건").font(.footnote.monospacedDigit().weight(.semibold))
                        Text(Money.format(Money.sum(matches.map(\.amount)))).font(.footnote.monospacedDigit()).foregroundStyle(Color.moarcMuted)
                            .frame(minWidth: 72, alignment: .trailing)
                    }
                }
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
                Text("납품 \(CalendarDay.display(event.deliveredOn)) · 지급예정 \(CalendarDay.display(event.dueOn))")
                    .font(.footnote).foregroundStyle(Color.moarcMuted)
                if event.reasonCode == .correction { StatusBadge(text: "정정 기록", tone: .neutral) }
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
