import SwiftUI

/// 로그인은 됐지만 업무 화면을 열 수 없는 경우의 안내.
struct BlockedView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let reason: AppModel.Blocked
    @State private var retrying = false

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                BrandHeader(size: 64).padding(.top, 48)
                SectionCard(title: copy.title) {
                    Text(copy.detail).font(.subheadline).foregroundStyle(Color.moarcMuted)
                        .fixedSize(horizontal: false, vertical: true)
                    if reason == .reauthenticate, let notice = model.signInNotice {
                        NoticeBox(text: notice, tone: .warn)
                    }
                    VStack(spacing: 10) {
                        if let path = copy.webPath {
                            Button(copy.webLabel) { open(path) }.buttonStyle(PrimaryButtonStyle())
                        }
                        if reason == .reauthenticate || reason == .onboarding {
                            Button {
                                retrying = true
                                Task { await model.resolve(); retrying = false }
                            } label: {
                                if retrying { ProgressView() } else { Text("다시 확인") }
                            }
                            .buttonStyle(SecondaryButtonStyle())
                            .disabled(retrying)
                        }
                        Button("로그아웃") { Task { await model.signOut() } }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                }
            }
            .padding(20)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .moarcScreen()
    }

    private var copy: (title: String, detail: String, webPath: String?, webLabel: String) {
        switch reason {
        case .reauthenticate:
            ("로그인 상태를 확인하지 못했습니다", "보안 확인 서버에 연결하지 못했습니다. 잠시 후 다시 확인하거나 다시 로그인해 주세요.", nil, "")
        case .platformAdmin:
            ("플랫폼 관리자 기능은 웹에서 이용해 주세요", "사고 대응·접근 중지 같은 운영자 기능은 보안상 앱에서 제공하지 않습니다. 운영자 계정으로는 고객사 업무 자료를 열람할 수 없습니다.", "/platform-admin", "웹에서 열기")
        case .suspended:
            ("기업 접근권한이 중지되었습니다", "화면 위에 서비스 안내가 있으면 서비스 점검 중입니다. 안내가 없으면 회사 관리자에게 문의해 주세요. 이 기기에 이미 저장된 자료의 회수는 회사의 기기 관리 절차를 따릅니다.", nil, "")
        case .onboarding:
            ("기업 등록을 웹에서 완료해 주세요", "기업 진위확인(국세청 조회)과 초대 수락은 웹에서 진행합니다. 완료한 뒤 ‘다시 확인’을 눌러 주세요.", "/onboarding", "웹에서 기업 등록")
        case .institution:
            ("금융기관용 화면은 제공하지 않습니다", "이 계정으로는 고객사 자료에 접근할 수 없습니다. 은행 API 연결, 수신함, 심사용 계정과 자동 전송 기능은 제품 범위에서 제외되었습니다. 기업이 자신의 제출 묶음을 만들어 금융기관에 직접 전달합니다.", "/trust", "데이터 보호 방식 확인")
        }
    }

    private func open(_ path: String) {
        guard let base = model.environment?.siteURL else { return }
        openURL(base.appending(path: path))
    }
}
