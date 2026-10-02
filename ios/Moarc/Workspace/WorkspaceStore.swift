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

    // MARK: 파생 값

    var decisions: [String: Decision] {
        Dictionary((state?.decisions ?? []).map { ($0.eventId, $0) }, uniquingKeysWith: { first, _ in first })
    }

    func events(side: CompanySide) -> [LedgerEvent] {
        Analytics.companyEvents(state?.events ?? [], companyId: companyId, side: side)
            .sorted { $0.createdAt > $1.createdAt }
    }

    func event(_ id: String) -> LedgerEvent? { state?.events.first { $0.id == id } }

    /// 이 거래를 정정한 더 최신 기록이 있는가
    func isSuperseded(_ id: String) -> Bool { state?.events.contains { $0.previousId == id } ?? false }
}
