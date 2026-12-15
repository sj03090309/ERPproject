#if DEBUG
import SwiftUI

/// 로컬 시험 환경의 합성 계정. **Debug 빌드에서만 컴파일된다.** Release 바이너리에는 들어가지 않는다.
///
/// - 로컬 iOS 스택(scripts/ios-local-stack.mjs): 외부에 접속하지 않는 시험용 어댑터 계정. 비밀번호를 검사하지 않는다.
/// - 로컬 테스트 서버: 테스트 Supabase 프로젝트에만 있는 계정. lib/security/test-accounts.ts 와 같아야 하며
///   tests/test-accounts.test.mjs 가 두 목록을 대조한다.
struct TestAccount: Identifiable, Sendable {
    let email: String
    let password: String
    let company: String
    let role: String
    let purpose: String
    var id: String { email }

    static func accounts(for environment: AppEnvironment?) -> [TestAccount] {
        switch environment?.kind {
        case .localStack?: localStack
        case .testServer? where environment?.supabaseURL.absoluteString == AppEnvironment.testSupabaseOrigin: testServer
        default: []
        }
    }

    static let localStack: [TestAccount] = [
        TestAccount(email: "supplier@test.local", password: "local-stack", company: "(주)한빛정밀", role: "협력사 관리자", purpose: "납품 등록 · 기기 보관함 · 증빙"),
        TestAccount(email: "staff@test.local", password: "local-stack", company: "(주)한빛정밀", role: "협력사 담당자", purpose: "추가 인증 등록 화면 (인증번호 123456)"),
        TestAccount(email: "buyer@test.local", password: "local-stack", company: "대성모빌리티(주)", role: "구매기업 관리자", purpose: "받은 납품 확인 · 이의제기"),
        TestAccount(email: "operator@test.local", password: "local-stack", company: "플랫폼", role: "플랫폼 관리자", purpose: "앱에서는 웹 이용 안내"),
    ]

    /// 저장소에는 비밀번호가 없다. Xcode 스킴 환경 변수 ERP_TEST_PASSWORD 로 넣으면 선택 때 채워진다.
    static var testPassword: String { ProcessInfo.processInfo.environment["ERP_TEST_PASSWORD"] ?? "" }

    // BEGIN test-server accounts (tests/test-accounts.test.mjs 가 lib/security/test-accounts.ts 와 대조)
    static var testServer: [TestAccount] { [
        TestAccount(email: "supplier@erp.test", password: testPassword, company: "(주)한빛정밀", role: "협력사 관리자", purpose: "납품 기록 · 증빙 · 제출 자료"),
        TestAccount(email: "staff@erp.test", password: testPassword, company: "(주)한빛정밀", role: "협력사 담당자", purpose: "관리자 권한 없는 담당자 화면"),
        TestAccount(email: "buyer@erp.test", password: testPassword, company: "대성모빌리티(주)", role: "구매기업 관리자", purpose: "받은 납품 확인 · 이의제기"),
        TestAccount(email: "bank@erp.test", password: testPassword, company: "한국상생은행", role: "금융기관 관리자", purpose: "종료된 금융기관 기능이 막혀 있는지 확인"),
    ] }
    // END test-server accounts
}

struct TestAccountsPanel: View {
    let environment: AppEnvironment?
    let select: (TestAccount) -> Void

    var body: some View {
        let accounts = TestAccount.accounts(for: environment)
        if !accounts.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("테스트 계정 (Debug 빌드 전용)").font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcWarn)
                ForEach(accounts) { account in
                    Button { select(account) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(account.email).font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcInk)
                            Text("\(account.company) · \(account.role) · \(account.purpose)").font(.footnote).foregroundStyle(Color.moarcMuted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .accessibilityHint("아이디와 비밀번호를 입력란에 채웁니다")
                    .accessibilityIdentifier("test-account.\(account.email)")
                }
            }
            .padding(14)
            .background(Color.moarcWarnSoft, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
}
#endif
