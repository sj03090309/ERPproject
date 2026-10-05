import Foundation
import Observation

/// 서버 거래 현황 조회 상태. components/use-workspace-state.ts 와 같은 갱신 정책:
/// 30초 간격(실패 시 최대 4배까지 늘림), 앱이 화면에 있을 때만, 등록·확인 직후 즉시 갱신.
@MainActor
@Observable
final class WorkspaceStore {
    enum Phase: Equatable { case loading, refreshing, ready, error }

    static let refreshInterval: TimeInterval = 30

    private(set) var state: WorkspaceState?
    private(set) var readAt: Date?
    private(set) var phase: Phase = .loading
    private(set) var error: String?
    /// 최근 1,000건보다 오래된 거래(DB 0064, 웹 ledger-panel 의 older 와 같다). 거래 확인 목록에만 합친다.
    private(set) var older: OlderPages?

    struct OlderPages: Sendable, Equatable {
        /// 처음 더 불러올 때 첫 화면의 가장 오래된 거래. 새 거래가 들어와 바뀌면 그 사이가 빠질 수 있다.
        let anchorId: String
        var events: [LedgerEvent]
        var decisions: [Decision]
        var done: Bool
    }

    @ObservationIgnored private let client: WorkspaceClient
    @ObservationIgnored private let companyId: String
    @ObservationIgnored private var inFlight: Task<Void, Never>?
    @ObservationIgnored private var poller: Task<Void, Never>?
    @ObservationIgnored private var failures = 0

    init(client: WorkspaceClient, companyId: String) {
        self.client = client
        self.companyId = companyId
    }

    func startPolling() {
        guard poller == nil else { return }
        poller = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                let delay = Self.refreshInterval * Double(min(4, 1 << (self?.failures ?? 0)))
                try? await Task.sleep(for: .seconds(delay))
            }
        }
    }

    func stopPolling() {
        poller?.cancel()
        poller = nil
    }

    /// 진행 중인 조회가 있으면 그 결과를 기다린다.
    func refresh() async {
        if let inFlight { await inFlight.value; return }
        phase = state == nil ? .loading : .refreshing
        let task = Task { [client] in
            do {
                let next = try await client.state()
                self.state = next
                self.readAt = Date()
                self.error = nil
                self.phase = .ready
                self.failures = 0
            } catch is CancellationError {
                self.phase = self.state == nil ? .loading : .ready
            } catch {
                self.error = AppError.describe(error)
                self.phase = .error
                self.failures += 1
            }
        }
        inFlight = task
        await task.value
        inFlight = nil
    }

    /// 더 불러온 뒤 첫 화면의 가장 오래된 거래가 바뀌었는가. 그러면 처음부터 다시 불러오게 한다.
    var olderStale: Bool {
        guard let older, let oldest = state?.events.last else { return false }
        return older.anchorId != oldest.id
    }

    /// 화면에 있는 가장 오래된 거래 앞의 거래를 500건씩 더 불러온다.
    func loadOlder() async throws {
        guard let anchor = state?.events.last else { return }
        let fresh = older == nil || olderStale
        let cursor = (fresh ? nil : older?.events.last) ?? anchor
        let page = try await client.history(before: cursor)
        var base = fresh ? OlderPages(anchorId: anchor.id, events: [], decisions: [], done: false) : (older ?? OlderPages(anchorId: anchor.id, events: [], decisions: [], done: false))
        base.events += page.events
        base.decisions += page.decisions
        base.done = !(page.truncated ?? false)
        older = base
    }

    private var olderEvents: [LedgerEvent] {
        guard let older, !olderStale else { return [] }
        let recent = Set((state?.events ?? []).map(\.id))
        return older.events.filter { !recent.contains($0.id) }
    }

    /// 첫 화면 거래와 더 불러온 거래(정정 계보를 따라갈 때 쓴다).
    var allEventsIncludingOlder: [LedgerEvent] { (state?.events ?? []) + olderEvents }

    /// 거래 확인 목록: 첫 화면 거래와 더 불러온 거래를 합친다(정정 관계도 함께 따른다).
    func eventsIncludingOlder(side: CompanySide) -> [LedgerEvent] {
        Analytics.companyEvents((state?.events ?? []) + olderEvents, companyId: companyId, side: side)
            .sorted { $0.createdAt > $1.createdAt }
    }

    var decisionsIncludingOlder: [String: Decision] {
        let olderDecisions = olderStale ? [] : (older?.decisions ?? [])
        return Dictionary(((state?.decisions ?? []) + olderDecisions).map { ($0.eventId, $0) }, uniquingKeysWith: { first, _ in first })
    }

    // MARK: 파생 값

    var decisions: [String: Decision] {
        Dictionary((state?.decisions ?? []).map { ($0.eventId, $0) }, uniquingKeysWith: { first, _ in first })
    }

    func events(side: CompanySide) -> [LedgerEvent] {
        Analytics.companyEvents(state?.events ?? [], companyId: companyId, side: side)
            .sorted { $0.createdAt > $1.createdAt }
    }

    func event(_ id: String) -> LedgerEvent? { state?.events.first { $0.id == id } ?? olderEvents.first { $0.id == id } }

    /// 이 거래를 정정한 더 최신 기록이 있는가
    func isSuperseded(_ id: String) -> Bool {
        (state?.events.contains { $0.previousId == id } ?? false) || olderEvents.contains { $0.previousId == id }
    }
}
