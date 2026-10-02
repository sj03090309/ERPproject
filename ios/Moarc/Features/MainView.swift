import SwiftUI

/// 로그인·권한 확인을 통과한 업무 화면
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(VaultSession.self) private var vault
    @Environment(\.scenePhase) private var scenePhase
    let profile: SessionProfile
    @State private var store: WorkspaceStore?
    @State private var selection: Tab = .home

    enum Tab: Hashable { case home, deliveries, ledger, settings }

    var body: some View {
        Group {
            if let store {
                TabView(selection: $selection) {
                    NavigationStack { HomeView(profile: profile, selection: $selection) }
                        .tabItem { Label("홈", systemImage: "house") }
                        .tag(Tab.home)
                    // 웹 메뉴(홈 · 입출고 · 거래 확인 · 제출 자료)와 같은 순서
                    NavigationStack { LedgerView(profile: profile) }
                        .tabItem { Label("장부", systemImage: "book.closed") }
                        .tag(Tab.ledger)
                    NavigationStack { DeliveriesView(profile: profile) }
                        .tabItem { Label("거래 확인", systemImage: "checkmark.seal") }
                        .tag(Tab.deliveries)
                        .badge(pendingBadge(store))
                    NavigationStack { SettingsView(profile: profile) }
                        .tabItem { Label("설정", systemImage: "gearshape") }
                        .tag(Tab.settings)
                }
                .environment(store)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if model.sessionGuard.warning { SessionWarningBanner().padding(.bottom, 56) }
                }
            } else {
                LaunchView()
            }
        }
        .onAppear(perform: setUp)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { store?.startPolling() } else { store?.stopPolling() }
        }
        .onDisappear { store?.stopPolling() }
    }

    private func setUp() {
        guard store == nil, let workspace = model.workspace else { return }
        let created = WorkspaceStore(client: workspace, companyId: profile.company.id)
        store = created
        created.startPolling()
        vault.configure(profile: profile, workspace: workspace)
        VaultSession.clearExports()
    }

    private func pendingBadge(_ store: WorkspaceStore) -> Int {
        guard profile.isBuyer else { return 0 }
        let decisions = store.decisions
        return store.events(side: .buyer).filter { decisions[$0.id] == nil }.count
    }
}

/// 만료 2분 전 경고 (components/session-guard.tsx 와 같은 문구)
struct SessionWarningBanner: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("곧 자동으로 로그아웃됩니다").font(.headline)
            Text("계정을 안전하게 보호하기 위해 세션이 만료됩니다. 작업을 계속하려면 아래 버튼을 눌러 주세요.")
                .font(.footnote).foregroundStyle(Color.moarcMuted)
            HStack {
                Button("계속 작업") { Task { await model.sessionGuard.extend() } }
                    .buttonStyle(PrimaryButtonStyle())
                Button("로그아웃") { Task { await model.signOut() } }
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(width: 110)
            }
        }
        .padding(16)
        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 24, y: 8)
        .padding(.horizontal, 16)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }
}

/// 마지막 조회 시각과 상태
struct SyncStatusLine: View {
    @Environment(WorkspaceStore.self) private var store

    var body: some View {
        HStack(spacing: 6) {
            switch store.phase {
            case .loading, .refreshing:
                ProgressView().controlSize(.mini)
                Text("최신 현황을 확인하는 중")
            case .error:
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.moarcWarn)
                Text(store.readAt == nil ? "현황을 불러오지 못했습니다" : "갱신 실패 · 이전 조회 결과 표시")
            case .ready:
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.moarcOk)
                if let readAt = store.readAt {
                    Text("\(readAt.formatted(date: .omitted, time: .shortened)) 기준")
                }
            }
            Spacer()
        }
        .font(.footnote)
        .foregroundStyle(Color.moarcMuted)
    }
}
