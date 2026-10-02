#if DEBUG
import Foundation

/// UI 자동 시험(MoarcUITests) 전용 실행 옵션. **Debug 빌드에서만 컴파일된다.**
///
/// - `-MoarcUITestReset YES`: 시작 시 이 앱의 기기 보관함·로그인 유지 항목을 지운다(시험 격리).
/// - `-MoarcUITestFiles YES`: 원본 추가 화면에 시험용 PDF 버튼을 보인다(시뮬레이터에는 문서 스캐너가 없음).
enum UITestSupport {
    static func flag(_ name: String) -> Bool {
        UserDefaults.standard.bool(forKey: name)
    }

    static var showsSampleFile: Bool { flag("MoarcUITestFiles") }

    static func resetIfRequested() {
        guard flag("MoarcUITestReset") else { return }
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: support.appending(path: "MoarcVault"))
        Keychain.delete(service: "com.moarc.erp.auth-session")
        Keychain.delete(service: "com.moarc.erp.vault-key")
        UserDefaults.standard.removeObject(forKey: "moarc.auth.remember")
    }

    /// 형식 검사를 통과하는 작은 PDF (매번 다른 내용)
    static func samplePDF() -> Data {
        Data("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% 시험용 거래명세서 \(UUID().uuidString)\n%%EOF\n".utf8)
    }
}
#endif
