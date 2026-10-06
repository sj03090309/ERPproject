import Foundation
import Testing
@testable import Moarc

/// 웹 components/service-notice.tsx readNotice 와 같은 규칙으로 서버 응답을 받아들이는지 본다.
struct ServiceNoticeTests {
    private func data(_ json: String) -> Data { Data(json.utf8) }

    @Test func parsesTheServerShape() throws {
        let notice = try #require(ServiceNotice.parse(data(#"{"id":7,"message":"오늘 23시부터 30분간 점검합니다.","tone":"warning","startsAt":"2026-10-06T14:00:00+00:00","endsAt":null}"#)))
        #expect(notice == ServiceNotice(id: 7, message: "오늘 23시부터 30분간 점검합니다.", kind: .warning))
        #expect(notice.label == "점검·장애 안내")
        #expect(ServiceNotice.parse(data(#"{"id":8,"message":"새 기능이 추가되었습니다.","tone":"info"}"#))?.label == "서비스 공지")
    }

    @Test func noNoticeOrUnexpectedShapeShowsNothing() {
        for json in [
            "null", "{}", "[]", #""text""#,
            #"{"id":0,"message":"점검 안내입니다","tone":"info"}"#,
            #"{"id":"7","message":"점검 안내입니다","tone":"info"}"#,
            #"{"id":7,"message":"","tone":"info"}"#,
            #"{"id":7,"message":"점검 안내입니다","tone":"danger"}"#,
            #"{"id":7,"message":"줄\n바꿈","tone":"info"}"#,
            "{\"id\":7,\"message\":\"\(String(repeating: "가", count: 201))\",\"tone\":\"info\"}",
            "not json",
        ] {
            #expect(ServiceNotice.parse(data(json)) == nil, "\(json.prefix(40))")
        }
    }

    @Test func dismissedNoticeStaysHiddenUntilANewOneArrives() {
        let first = ServiceNotice(id: 1, message: "점검 안내입니다", kind: .warning)
        let second = ServiceNotice(id: 2, message: "점검이 끝났습니다", kind: .info)
        #expect(ServiceNotice.visible(first, dismissedID: nil) == first)
        #expect(ServiceNotice.visible(first, dismissedID: 1) == nil)
        #expect(ServiceNotice.visible(second, dismissedID: 1) == second)
        #expect(ServiceNotice.visible(nil, dismissedID: nil) == nil)
    }
}
