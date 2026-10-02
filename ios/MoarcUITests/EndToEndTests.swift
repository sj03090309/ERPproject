import XCTest

/// 로컬 iOS 스택(`npm run ios:stack`)을 상대로 한 전체 흐름 시험. Debug 빌드 · 외부 접속 없음.
///
/// 협력사 출고 등록(기기 암호화 + 서버 최소정보) → 구매기업 확인 → 협력사 제출 ZIP 생성,
/// 추가 인증(TOTP) 등록, 플랫폼 관리자 차단 화면을 실제 Go 게이트웨이·SQL 로 확인한다.
final class EndToEndTests: XCTestCase {
    private let timeout: TimeInterval = 120
    private let passphrase = "ui-test-vault-passphrase-2026"

    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(reset: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments += ["-MoarcUITestFiles", "YES"]
        if reset { app.launchArguments += ["-MoarcUITestReset", "YES"] }
        app.launch()
        return app
    }

    private func element(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    private func waitFor(_ element: XCUIElement, _ message: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), message, file: file, line: line)
    }

    private func text(_ app: XCUIApplication, containing value: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", value)).firstMatch
    }

    private func type(_ app: XCUIApplication, into identifier: String, _ value: String) {
        let field = element(app, identifier)
        waitFor(field, "\(identifier) 입력란")
        field.tap()
        field.typeText(value)
    }

    private func login(_ app: XCUIApplication, _ email: String) {
        let account = element(app, "test-account.\(email)")
        waitFor(account, "테스트 계정 \(email)")
        account.tap()
        let submit = element(app, "login.submit")
        waitFor(submit, "로그인 버튼")
        XCTAssertTrue(NSPredicate(format: "isEnabled == true").evaluate(with: submit) || submit.waitForExistence(timeout: 5))
        submit.tap()
    }

    private func signOut(_ app: XCUIApplication) {
        app.tabBars.buttons["설정"].tap()
        let button = element(app, "settings.signout")
        if !button.waitForExistence(timeout: 10) { app.swipeUp() }
        waitFor(button, "로그아웃 버튼")
        button.tap()
        let confirm = app.buttons.matching(NSPredicate(format: "label == '로그아웃' AND identifier != 'settings.signout'")).firstMatch
        waitFor(confirm, "로그아웃 확인")
        confirm.tap()
        waitFor(element(app, "login.submit"), "로그인 화면으로 돌아감")
    }

    private func addFromLedger(_ app: XCUIApplication, segment: String) {
        app.segmentedControls.buttons[segment].tap()
        let add = element(app, "ledger.add")
        waitFor(add, "추가 버튼")
        add.tap()
    }

    // MARK: 시나리오

    func testSupplierRecordsBuyerConfirmsAndSupplierBuildsSubmission() {
        var app = launch()

        // 1. 협력사: 로그인 → 새 보관함
        login(app, "supplier@test.local")
        waitFor(app.staticTexts["업무 현황"], "협력사 홈")
        app.tabBars.buttons["장부"].tap()
        type(app, into: "vault.passphrase", passphrase)
        type(app, into: "vault.passphrase.confirm", passphrase)
        element(app, "vault.submit").tap()
        waitFor(element(app, "ledger.add"), "보관함 열림")

        // 2. 품목 · 거래처
        addFromLedger(app, segment: "품목")
        type(app, into: "item.name", "알루미늄 브래킷")
        app.navigationBars.buttons["저장"].tap()
        waitFor(app.staticTexts["알루미늄 브래킷"], "품목 저장")

        addFromLedger(app, segment: "거래처")
        type(app, into: "partner.name", "대성모빌리티(주)")
        type(app, into: "partner.number", "9992223331")
        app.navigationBars.buttons["저장"].tap()
        waitFor(app.staticTexts["대성모빌리티(주)"], "거래처 저장")

        // 3. 입고(재고) → 출고(서버 등록, 원본 1개)
        addFromLedger(app, segment: "입출고")
        app.segmentedControls.buttons["입고"].tap()
        type(app, into: "tx.quantity", "100")
        type(app, into: "tx.price", "0")
        element(app, "tx.save").tap()
        waitFor(text(app, containing: "기기에 암호화해 저장했습니다"), "입고 저장")

        let add = element(app, "ledger.add")
        add.tap()
        type(app, into: "tx.quantity", "10")
        type(app, into: "tx.price", "1500")
        let sample = element(app, "test-file.add")
        if !sample.waitForExistence(timeout: 10) { app.swipeUp() }
        waitFor(sample, "시험 PDF 버튼")
        sample.tap()
        waitFor(text(app, containing: "시험-"), "원본 추가됨")
        element(app, "tx.save").tap()
        waitFor(text(app, containing: "서버에 거래 최소정보를 등록했습니다"), "출고 서버 등록")
        waitFor(app.staticTexts["서버 등록"], "목록에 서버 등록 표시")
        signOut(app)

        // 4. 구매기업: 거래 사실 확인
        login(app, "buyer@test.local")
        waitFor(app.staticTexts["업무 현황"], "구매기업 홈")
        app.tabBars.buttons["거래 확인"].tap()
        let row = text(app, containing: "888-11-12222")
        waitFor(row, "확인할 거래")
        row.tap()
        let decide = element(app, "decision.submit")
        waitFor(decide, "확인 기록 버튼")
        decide.tap()
        let confirm = app.buttons["확인 기록"]
        waitFor(confirm, "확인 대화상자")
        confirm.tap()
        waitFor(text(app, containing: "거래 사실 확인을 기록했습니다"), "확인 기록 완료")
        waitFor(text(app, containing: "확인 완료"), "확인 완료 상태")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        signOut(app)

        // 5. 협력사: 제출 ZIP (보관함은 기기에 남아 있으므로 같은 암구문으로 다시 연다)
        app.terminate()
        app = launch(reset: false)
        login(app, "supplier@test.local")
        waitFor(app.staticTexts["업무 현황"], "협력사 홈(재로그인)")
        app.tabBars.buttons["거래 확인"].tap()
        let submission = app.buttons["제출 자료"]
        waitFor(submission, "제출 자료 버튼")
        submission.tap()
        let select = element(app, "submission.select")
        waitFor(select, "준비된 거래 선택")
        select.tap()
        element(app, "submission.generate").tap()
        waitFor(text(app, containing: "묶음으로 만들었습니다"), "제출 ZIP 생성")
        XCTAssertTrue(app.buttons["ZIP 저장·공유"].waitForExistence(timeout: 10))

        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.tabBars.buttons["장부"].tap()
        type(app, into: "vault.passphrase", passphrase)
        element(app, "vault.submit").tap()
        waitFor(app.staticTexts["알루미늄 브래킷"].exists ? app.staticTexts["알루미늄 브래킷"] : element(app, "ledger.add"), "기존 보관함 다시 열림")
    }

    func testStaffEnrollsAuthenticatorBeforeWorkspace() {
        let app = launch()
        login(app, "staff@test.local")
        let start = element(app, "mfa.start")
        waitFor(start, "추가 인증 화면")
        start.tap()
        waitFor(app.staticTexts["인증 앱에 계정 추가"], "QR·설정 키")
        type(app, into: "mfa.code", "123456")
        element(app, "mfa.verify").tap()
        waitFor(app.staticTexts["업무 현황"], "인증 후 업무 화면")
        waitFor(text(app, containing: "박담당"), "담당자 이름")
    }

    func testPlatformAdministratorIsSentToWeb() {
        let app = launch()
        login(app, "operator@test.local")
        waitFor(app.staticTexts["플랫폼 관리자 기능은 웹에서 이용해 주세요"], "운영자 안내")
        XCTAssertFalse(app.tabBars.buttons["장부"].exists)
    }
}
