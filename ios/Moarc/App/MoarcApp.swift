import SwiftUI

@main
struct MoarcApp: App {
    @State private var model: AppModel
    @State private var vault = VaultSession()

    init() {
        #if DEBUG
        UITestSupport.resetIfRequested()
        #endif
        _model = State(initialValue: AppModel())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(vault)
                .tint(.moarcAccent)
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(VaultSession.self) private var vault
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            content
                .transition(.opacity)
                .safeAreaInset(edge: .top, spacing: 0) {
                    if showsNotice, let notice = model.serviceNotice {
                        ServiceNoticeBanner(notice: notice) { model.dismissServiceNotice() }
                            .transition(.move(edge: .top).combined(with: .opacity))
                    }
                }
            // 앱 전환기 스냅샷에 거래 정보가 남지 않게 가린다.
            if scenePhase != .active {
                PrivacyCover().transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: phaseKey)
        .background(ActivityMonitor {
            model.sessionGuard.activity()
            vault.activity()
        })
        .task { await model.start() }
        .task { await model.refreshServiceNotice(force: true) }
        .onChange(of: phaseKey) { _, key in
            // 중지 화면으로 바뀌면 이유(전체 긴급 중지 안내)를 바로 다시 확인한다.
            Task { await model.refreshServiceNotice(force: key == "blocked-suspended") }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background:
                // 웹과 같이 화면을 떠나면 기기 보관함을 잠근다(메모리의 키 제거). 복호화한 미리보기 파일도 지운다.
                vault.lock()
                VaultSession.clearDecryptedPreviews()
            case .active:
                model.sessionGuard.resumed()
                Task { await model.refreshServiceNotice() }
            default:
                break
            }
        }
        .onChange(of: model.profile?.vaultNamespace) { _, namespace in
            // 다른 계정·회사로 바뀌면 이전 보관함을 즉시 닫는다.
            if vault.namespace != namespace { vault.lock() }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .launching:
            LaunchView()
        case .configurationError(let message):
            ConfigurationErrorView(message: message)
        case .signedOut:
            LoginView()
        case .mfa:
            MfaView()
        case .blocked(let reason):
            BlockedView(reason: reason)
        case .ready(let profile):
            MainView(profile: profile)
                .id(profile.vaultNamespace)
        }
    }

    /// 설정 오류·시작 화면에는 띄우지 않는다.
    private var showsNotice: Bool {
        switch model.phase {
        case .launching, .configurationError: false
        default: true
        }
    }

    private var phaseKey: String {
        switch model.phase {
        case .launching: "launching"
        case .configurationError: "config"
        case .signedOut: "signedOut"
        case .mfa: "mfa"
        case .blocked(let reason): "blocked-\(reason)"
        case .ready(let profile): "ready-\(profile.vaultNamespace)"
        }
    }
}

struct LaunchView: View {
    var body: some View {
        VStack(spacing: 24) {
            BrandHeader(size: 88)
            ProgressView().accessibilityLabel("확인 중")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .moarcScreen()
    }
}

struct PrivacyCover: View {
    var body: some View {
        ZStack {
            Color.moarcBackground.ignoresSafeArea()
            Image("BrandMark")
                .resizable()
                .frame(width: 72, height: 72)
                .clipShape(RoundedRectangle(cornerRadius: 17, style: .continuous))
                .accessibilityHidden(true)
        }
    }
}

struct ConfigurationErrorView: View {
    let message: String

    var body: some View {
        VStack(spacing: 20) {
            BrandHeader()
            NoticeBox(text: message, tone: .danger, title: "앱을 시작할 수 없습니다")
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .moarcScreen()
    }
}
