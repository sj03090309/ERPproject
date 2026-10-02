import Foundation

/// 금액·수량은 서버와 같은 고정소수(소수점 4자리) 문자열로만 다룬다.
/// 이진 부동소수(Double)로 변환하지 않는다. lib/security/workspace.ts · finance.ts 와 같은 규칙이다.
enum Money {
    enum Failure: LocalizedError {
        case invalidAmount
        case invalidQuantityOrPrice
        case tooLarge

        var errorDescription: String? {
            switch self {
            case .invalidAmount: "금액 형식이 올바르지 않습니다."
            case .invalidQuantityOrPrice: "수량과 단가는 소수점 4자리까지 입력해 주세요."
            case .tooLarge: "금액이 허용 범위를 넘습니다."
            }
        }
    }

    static let scale: Int128 = 10_000
    /// 서버 recordSchema 의 money: 정수부 최대 20자리, 소수부 최대 4자리
    static let amountPattern = #"^(0|[1-9][0-9]{0,19})(\.[0-9]{1,4})?$"#
    /// multiplyMoney 입력: 정수부 최대 16자리
    static let operandPattern = #"^(0|[1-9][0-9]{0,15})(\.[0-9]{1,4})?$"#
    /// 로컬 수량(음수 조정 허용)
    static let quantityPattern = #"^-?[0-9]+(\.[0-9]{1,4})?$"#
    static let unitPricePattern = #"^[0-9]+(\.[0-9]{1,4})?$"#

    static func isAmount(_ value: String) -> Bool { value.matches(amountPattern) }

    static func scaled(_ value: String, pattern: String = amountPattern) throws -> Int128 {
        guard value.matches(pattern) else { throw Failure.invalidAmount }
        let parts = value.split(separator: ".", omittingEmptySubsequences: false)
        guard let whole = Int128(String(parts[0])) else { throw Failure.invalidAmount }
        let fraction = parts.count > 1 ? String(parts[1]) : ""
        guard let fractionValue = Int128(fraction.padding(toLength: 4, withPad: "0", startingAt: 0)) else { throw Failure.invalidAmount }
        return whole * scale + fractionValue
    }

    /// 소수점 4자리 고정 표기 ("12.3400")
    static func fixed(_ scaledValue: Int128) -> String {
        let negative = scaledValue < 0
        let magnitude = negative ? -scaledValue : scaledValue
        let fraction = String(magnitude % scale)
        return "\(negative ? "-" : "")\(magnitude / scale).\(String(repeating: "0", count: 4 - fraction.count))\(fraction)"
    }

    /// lib/security/workspace.ts multiplyMoney: 반올림(half-up) 후 소수점 4자리.
    static func multiply(quantity: String, price: String) throws -> String {
        let q: Int128, p: Int128
        do {
            q = try scaled(quantity, pattern: operandPattern)
            p = try scaled(price, pattern: operandPattern)
        } catch {
            throw Failure.invalidQuantityOrPrice
        }
        let (product, overflow) = q.multipliedReportingOverflow(by: p)
        guard !overflow else { throw Failure.tooLarge }
        let amount = (product + 5_000) / scale
        let result = fixed(amount)
        guard isAmount(result) else { throw Failure.tooLarge }
        return result
    }

    /// lib/security/finance.ts sumRecordAmounts
    static func sum(_ values: [String]) -> String {
        var total: Int128 = 0
        for value in values {
            guard let scaledValue = try? scaled(value) else { continue }
            let (next, overflow) = total.addingReportingOverflow(scaledValue)
            if overflow { return "-" }
            total = next
        }
        return fixed(total)
    }

    /// lib/security/workspace.ts formatRecordAmount: "1,234,000.5원"
    static func format(_ value: String) -> String {
        guard isAmount(value) else { return "-" }
        let parts = value.split(separator: ".", omittingEmptySubsequences: false)
        let whole = String(parts[0])
        var fraction = parts.count > 1 ? String(parts[1]) : ""
        while fraction.hasSuffix("0") { fraction.removeLast() }
        return "\(grouped(whole))\(fraction.isEmpty ? "" : "." + fraction)원"
    }

    static func grouped(_ digits: String) -> String {
        var result = ""
        for (index, character) in digits.reversed().enumerated() {
            if index > 0, index % 3 == 0 { result.append(",") }
            result.append(character)
        }
        return String(result.reversed())
    }

    /// 입력값 정리: 쉼표·공백 제거. 형식 검사는 호출자가 한다.
    static func normalizeInput(_ value: String) -> String {
        value.replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

nonisolated(unsafe) private let regexCache = NSCache<NSString, NSRegularExpression>()

extension String {
    /// 문자열 **전체**가 패턴과 일치하는지 검사한다.
    ///
    /// ICU 의 `$` 는 끝의 줄바꿈 앞에서도 일치하므로("123\n"), 일치 범위가 문자열 전체인지 따로 확인한다.
    /// 패턴에는 `\d` 대신 `[0-9]` 를 쓴다. ICU 의 `\d` 는 전각·아랍 숫자 등 유니코드 숫자도 받는다.
    func matches(_ pattern: String) -> Bool {
        let regex: NSRegularExpression
        if let cached = regexCache.object(forKey: pattern as NSString) {
            regex = cached
        } else {
            guard let compiled = try? NSRegularExpression(pattern: pattern) else { return false }
            regexCache.setObject(compiled, forKey: pattern as NSString)
            regex = compiled
        }
        let whole = NSRange(startIndex..., in: self)
        guard let match = regex.firstMatch(in: self, options: [.anchored], range: whole) else { return false }
        return match.range == whole
    }
}
