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
                Text("업무 현황").font(.title.weight(.bold)).foregroundStyle(Color.moarcInk)
                Spacer()
                EnvironmentRibbon(environment: model.environment, mfaBypassed: model.mfaBypassedForTest)
            }
            Text("\(profile.name)님, \(profile.company.name)의 거래 흐름을 확인하세요.")
                .font(.subheadline).foregroundStyle(Color.moarcMuted)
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
        let needsEvidence = related.filter { $0.evidenceHashes.isEmpty }

        if store.phase == .error, let error = store.error { NoticeBox(text: "\(error) 이전 조회 결과를 표시하고 있습니다.", tone: .danger) }
        if state.truncated == true {
            NoticeBox(text: "최근 1,000건 기준 요약입니다. 이전 거래는 이 화면의 합계에 포함되지 않습니다.", tone: .warn)
        }

        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            if profile.isBuyer {
                MetricTile(label: "확인할 매입 거래", value: "\(related.count)건", hint: "우리 회사가 구매자로 지정된 거래", icon: "tray.full")
                MetricTile(label: "확인 대기", value: "\(waiting.count)건", hint: "금액·날짜를 확인해야 함", icon: "clock", tone: waiting.isEmpty ? .neutral : .accent)
                MetricTile(label: "이의 확인", value: "\(disputed.count)건", hint: "공급기업의 정정 필요", icon: "exclamationmark.bubble", tone: disputed.isEmpty ? .neutral : .danger)
                MetricTile(label: "7일 내 지급예정", value: "\(Analytics.dueSoon(related, today: today).count)건", hint: "실제 지급 여부는 별도 확인", icon: "calendar")
            } else {
                MetricTile(label: "등록 매출채권", value: Money.format(Money.sum(related.map(\.amount))), hint: "\(related.count)건 · 지급 여부는 별도 확인", icon: "wonsign.circle")
                MetricTile(label: "상대방 확인 대기", value: "\(waiting.count)건", hint: disputed.isEmpty ? "최신 거래 기록 기준" : "이의 확인 \(disputed.count)건 별도", icon: "clock", tone: waiting.isEmpty ? .neutral : .accent)
                MetricTile(label: "제출 준비 완료", value: "\(ready.count)건", hint: "상대방 확인·원본 해시·만기 점검", icon: "checkmark.seal", tone: ready.isEmpty ? .neutral : .ok)
                MetricTile(label: "원본 연결 필요", value: "\(needsEvidence.count)건", hint: "증빙 해시가 없는 거래", icon: "paperclip", tone: needsEvidence.isEmpty ? .neutral : .warn)
            }
        }

        TaskListCard(tasks: tasks(waiting: waiting.count, disputed: disputed.count, needsEvidence: needsEvidence.count, ready: ready.count),
                     selection: $selection)

        SectionCard(title: "최근 8주 납품 추이", subtitle: "납품일 기준 · 현재 유효한 거래만") {
            WeeklyTrendChart(buckets: Analytics.weeklyTrend(related, today: today))
        }

        SectionCard(title: "확인 상태", subtitle: "상대방 거래 확인 결과") {
            ConfirmationBreakdown(events: related, decisions: decisions)
        }

        SectionCard(title: "최근 등록 거래") {
            if related.isEmpty {
                Text(profile.isBuyer ? "공급기업이 거래를 등록하면 여기에서 확인할 수 있습니다." : "장부 탭에서 출고를 기록하면 첫 거래가 등록됩니다.")
                    .font(.footnote).foregroundStyle(Color.moarcMuted)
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
                HomeTask(title: "거래 사실 확인", detail: "금액·날짜가 다르면 확인 대신 이의를 기록합니다.", count: waiting, tone: .accent, tab: .deliveries),
                HomeTask(title: "이의가 기록된 거래", detail: "공급기업의 정정 기록이 필요한 거래입니다.", count: disputed, tone: .danger, tab: .deliveries),
            ]
        }
        return [
            HomeTask(title: "상대방 확인을 기다리는 거래", detail: "구매기업의 거래 사실 확인이 필요합니다.", count: waiting, tone: .accent, tab: .deliveries),
            HomeTask(title: "이의가 기록된 거래", detail: "장부에서 정정 기록을 등록해 주세요.", count: disputed, tone: .danger, tab: .ledger),
            HomeTask(title: "원본 연결이 필요한 거래", detail: "제출 자료에 증빙 해시가 포함되도록 준비합니다.", count: needsEvidence, tone: .warn, tab: .ledger),
            HomeTask(title: profile.isAdmin ? "제출 묶음 생성 가능" : "관리자 내려받기 대기",
                     detail: "거래 확인 탭의 ‘제출 자료’에서 ZIP 묶음을 만듭니다.", count: ready, tone: .ok, tab: .deliveries),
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

struct TaskListCard: View {
    let tasks: [HomeTask]
    @Binding var selection: MainView.Tab

    var body: some View {
        let active = tasks.filter { $0.count > 0 }
        SectionCard(title: "확인할 업무", subtitle: "지금 처리할 일") {
            if active.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("현재 확인 대기 중인 업무가 없습니다").font(.subheadline.weight(.semibold))
                    Text("새 거래가 등록되면 이곳에 필요한 확인 작업이 표시됩니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
                }
            } else {
                VStack(spacing: 0) {
                    ForEach(active) { task in
                        Button { selection = task.tab } label: {
                            HStack(spacing: 12) {
                                Text("\(task.count)")
                                    .font(.headline.monospacedDigit())
                                    .foregroundStyle(task.tone.foreground)
                                    .frame(minWidth: 36, minHeight: 36)
                                    .background(task.tone.background, in: RoundedRectangle(cornerRadius: 10))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(task.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcInk)
                                    Text(task.detail).font(.caption).foregroundStyle(Color.moarcMuted)
                                }
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.moarcMuted)
                            }
                            .padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if task.id != active.last?.id { Divider() }
                    }
                }
            }
        }
    }
}

struct MetricTile: View {
    let label: String
    let value: String
    let hint: String
    let icon: String
    var tone: Tone = .neutral

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(label, systemImage: icon)
                .font(.caption.weight(.semibold))
                .foregroundStyle(tone == .neutral ? Color.moarcMuted : tone.foreground)
            Text(value)
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(Color.moarcInk)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
            Text(hint).font(.caption2).foregroundStyle(Color.moarcMuted).lineLimit(2)
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 104, alignment: .topLeading)
        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Color.moarcLine))
        .accessibilityElement(children: .combine)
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
                        if bucket.count > 0 { Text("\(bucket.count)").font(.caption2).foregroundStyle(Color.moarcMuted) }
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
                Text("납품 \(CalendarDay.display(event.deliveredOn)) · 만기 \(CalendarDay.display(event.dueOn))")
                    .font(.caption).foregroundStyle(Color.moarcMuted)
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
