import Foundation

/// 달력 날짜(YYYY-MM-DD) 문자열. 시간대 변환 없이 문자열 그대로 비교·저장한다(웹과 같음).
enum CalendarDay {
    static let seoul = TimeZone(identifier: "Asia/Seoul")!

    private static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return calendar
    }

    /// 실제로 존재하는 날짜인지 (2026-02-30 거부)
    static func isValid(_ value: String) -> Bool {
        guard value.matches(#"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"#), let date = date(value) else { return false }
        return string(date) == value
    }

    static func date(_ value: String) -> Date? {
        let parts = value.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    static func string(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// 한국 시간 기준 오늘 (대시보드와 같은 기준)
    static func today(_ now: Date = Date()) -> String {
        var seoulCalendar = Calendar(identifier: .gregorian)
        seoulCalendar.timeZone = seoul
        let parts = seoulCalendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func offset(_ value: String, days: Int) -> String {
        guard let date = date(value), let moved = calendar.date(byAdding: .day, value: days, to: date) else { return value }
        return string(moved)
    }

    /// 화면용: "2026. 10. 2."
    static func display(_ value: String) -> String {
        let parts = value.split(separator: "-")
        guard parts.count == 3, let month = Int(parts[1]), let day = Int(parts[2]) else { return value }
        return "\(parts[0]). \(month). \(day)."
    }
}

enum Timestamp {
    nonisolated(unsafe) private static let fractional: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    nonisolated(unsafe) private static let plain: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    static func parse(_ value: String) -> Date? { fractional.date(from: value) ?? plain.date(from: value) }

    /// JavaScript `new Date().toISOString()` 과 같은 형식 (UTC, 밀리초 3자리, Z)
    static func iso(_ date: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second, .nanosecond], from: date)
        let millis = min(999, (parts.nanosecond ?? 0) / 1_000_000)
        return String(format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0,
                      parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0, millis)
    }

    static func display(_ value: String) -> String {
        guard let date = parse(value) else { return value }
        return date.formatted(.dateTime.year().month(.twoDigits).day(.twoDigits).hour().minute().locale(Locale(identifier: "ko_KR")))
    }
}

enum Confirmation: String, CaseIterable, Sendable, Identifiable {
    case pending, confirmed, disputed
    var id: String { rawValue }
    var label: String {
        switch self {
        case .pending: "확인 전"
        case .confirmed: "확인 완료"
        case .disputed: "문제 있음"
        }
    }

    init(_ decision: Decision?) {
        switch decision?.decision {
        case .confirmed?: self = .confirmed
        case .disputed?: self = .disputed
        case nil: self = .pending
        }
    }
}

enum CompanySide: Sendable { case buyer, supplier, either }

/// lib/security/analytics.ts · finance.ts 의 집계 규칙.
enum Analytics {
    /// 현재 유효한(정정되지 않았고 취소가 아닌) 이 회사의 거래만. 소유권을 먼저 적용한 뒤 정정 관계를 따른다.
    static func companyEvents(_ events: [LedgerEvent], companyId: String, side: CompanySide = .either) -> [LedgerEvent] {
        let owned = events.filter { event in
            switch side {
            case .either: event.buyerId == companyId || event.supplierId == companyId
            case .buyer: event.buyerId == companyId
            case .supplier: event.supplierId == companyId
            }
        }
        let superseded = Set(owned.compactMap(\.previousId))
        return owned.filter { !superseded.contains($0.id) && $0.reasonCode != .cancellation }
    }

    /// 한 번에 확인할 수 있는 최대 건수 (웹 BULK_CONFIRM_LIMIT 와 같은 값). 업무 요청 상한 안에서 자동 새로고침과 함께 쓰도록 여유를 둔다.
    static let bulkConfirmLimit = 50

    /// 구매기업이 '모두 맞아요'로 한 번에 확인할 거래 (웹 bulkConfirmable 과 같은 규칙).
    /// events 는 companyEvents 결과(정정된 이전 기록·취소 기록 제외)여야 한다.
    static func bulkConfirmable(_ events: [LedgerEvent], decisions: [String: Decision], companyId: String) -> [LedgerEvent] {
        Array(events.filter { $0.buyerId == companyId && decisions[$0.id] == nil }.prefix(bulkConfirmLimit))
    }

    /// 한 거래의 정정 계보 (현재 → 이전 순). 순환·누락이 있으면 확인된 범위까지만.
    static func lineage(of event: LedgerEvent, in events: [LedgerEvent]) -> [LedgerEvent] {
        let byId = Dictionary(events.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var result: [LedgerEvent] = []
        var visited = Set<String>()
        var cursor: LedgerEvent? = event
        while let current = cursor, visited.insert(current.id).inserted {
            result.append(current)
            cursor = current.previousId.flatMap { byId[$0] }
        }
        return result
    }

    struct Readiness: Sendable, Equatable {
        enum Code: String, Sendable { case ready, futureDelivery, waitingConfirmation, disputed, missingOriginal, matured, cancelled }
        let code: Code
        let label: String
        let detail: String
        var ready: Bool { code == .ready }
    }

    /// lib/security/finance.ts receivableReadiness (화면에 보이는 말도 웹과 같다)
    static func readiness(_ event: LedgerEvent, decision: Decision?, today: String) -> Readiness {
        if event.reasonCode == .cancellation || (try? Money.scaled(event.amount)) == 0 {
            return Readiness(code: .cancelled, label: "취소됨", detail: "취소한 거래는 제출할 수 없어요.")
        }
        if event.deliveredOn > today {
            return Readiness(code: .futureDelivery, label: "납품 전", detail: "납품일이 아직 오지 않았어요. 납품한 뒤에 제출할 수 있어요.")
        }
        if decision?.decision == .disputed {
            return Readiness(code: .disputed, label: "문제 있음", detail: "상대 회사가 문제가 있다고 했어요. 거래를 고친 뒤 다시 확인받아야 해요.")
        }
        if decision?.decision != .confirmed {
            return Readiness(code: .waitingConfirmation, label: "확인 전", detail: "상대 회사가 아직 확인하지 않았어요.")
        }
        if event.evidenceHashes.isEmpty {
            return Readiness(code: .missingOriginal, label: "서류 없음", detail: "거래명세서나 세금계산서 같은 서류를 붙여서 다시 기록해야 해요.")
        }
        if event.dueOn < today {
            return Readiness(code: .matured, label: "결제일 지남", detail: "결제일이 지났어요. 이미 받은 돈인지 먼저 확인해 주세요.")
        }
        return Readiness(code: .ready, label: "제출 가능", detail: "상대 회사가 확인했고 서류도 붙어 있어요.")
    }

    struct Bucket: Sendable, Identifiable, Equatable {
        let id: String
        let label: String
        let from: String?
        let to: String?
        var count = 0
        var amount = "0.0000"
    }

    /// 최근 8주 납품 추이 (월요일 시작, 오늘까지)
    static func weeklyTrend(_ events: [LedgerEvent], today: String) -> [Bucket] {
        guard let date = CalendarDay.date(today) else { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let weekday = calendar.component(.weekday, from: date) // 1 = 일요일
        let monday = CalendarDay.offset(today, days: -((weekday + 5) % 7))
        return (0..<8).map { index in
            let from = CalendarDay.offset(monday, days: (index - 7) * 7)
            let end = CalendarDay.offset(from, days: 6)
            let to = end > today ? today : end
            let matches = events.filter { $0.deliveredOn >= from && $0.deliveredOn <= to }
            let parts = from.split(separator: "-")
            return Bucket(id: from, label: "\(Int(parts[1]) ?? 0).\(Int(parts[2]) ?? 0)", from: from, to: to,
                          count: matches.count, amount: Money.sum(matches.map(\.amount)))
        }
    }

    /// 최근 6개월 납품 금액 (웹 홈 '월별 납품 금액'과 같은 구간, 오늘까지)
    static func monthlyTrend(_ events: [LedgerEvent], today: String) -> [Bucket] {
        let parts = today.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return [] }
        return (0..<6).map { index in
            let months = parts[0] * 12 + (parts[1] - 1) - (5 - index)
            let year = months / 12, month = months % 12 + 1
            let from = String(format: "%04d-%02d-01", year, month)
            let end = CalendarDay.offset(String(format: "%04d-%02d-01", (months + 1) / 12, (months + 1) % 12 + 1), days: -1)
            let to = end > today ? today : end
            let matches = events.filter { $0.deliveredOn >= from && $0.deliveredOn <= to }
            return Bucket(id: from, label: "\(month)월", from: from, to: to, count: matches.count, amount: Money.sum(matches.map(\.amount)))
        }
    }

    /// 7일 안에 도래하는 결제일
    static func dueSoon(_ events: [LedgerEvent], today: String) -> [LedgerEvent] {
        let limit = CalendarDay.offset(today, days: 7)
        return events.filter { $0.dueOn >= today && $0.dueOn <= limit }.sorted { $0.dueOn < $1.dueOn }
    }

    /// 국세청 사업자등록번호 검증번호 확인 (웹 lib/business-number.ts 와 같은 계산)
    static func isValidBusinessNumber(_ value: String) -> Bool {
        let digits = value.compactMap(\.wholeNumberValue)
        guard value.count == 10, digits.count == 10, value.allSatisfy(\.isASCIIDigit) else { return false }
        let weights = [1, 3, 7, 1, 3, 7, 1, 3, 5]
        var sum = zip(digits.prefix(9), weights).reduce(0) { $0 + $1.0 * $1.1 }
        sum += (digits[8] * 5) / 10
        return (10 - sum % 10) % 10 == digits[9]
    }

    static func formatBusinessNumber(_ value: String) -> String {
        guard value.count == 10 else { return value }
        let characters = Array(value)
        return "\(String(characters[0..<3]))-\(String(characters[3..<5]))-\(String(characters[5...]))"
    }
}
