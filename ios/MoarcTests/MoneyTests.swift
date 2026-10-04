import Testing
@testable import Moarc

struct MoneyTests {
    @Test func multiplyMatchesWebRounding() throws {
        #expect(try Money.multiply(quantity: "3", price: "1500") == "4500.0000")
        #expect(try Money.multiply(quantity: "0.3333", price: "0.0002") == "0.0001")
        #expect(try Money.multiply(quantity: "1.5", price: "0.3333") == "0.5000")
    }

    @Test func formatsLikeWeb() {
        #expect(Money.format("1234567.5000") == "1,234,567.5원")
        #expect(Money.format("0.0000") == "0원")
        #expect(Money.format("12.3400") == "12.34원")
        #expect(Money.format("1e5") == "-")
        // 요약 표시도 금액을 반올림·절사하지 않는다 (15,000원이 1만원으로 보이면 안 됨)
        #expect(Money.format(Money.sum(["15000.0000"])) == "15,000원")
        #expect(Money.format(Money.sum(["1234567890123.4500", "0.0500"])) == "1,234,567,890,123.5원")
    }

    /// 웹 lib/business-number.ts 와 같은 검증번호 계산 (tests/convenience-helpers.test.mjs 와 같은 예)
    @Test func businessNumberChecksumMatchesWeb() {
        for valid in ["9992223331", "8881112222", "1234567891", "2018123454"] {
            #expect(Analytics.isValidBusinessNumber(valid), "\(valid)")
        }
        for invalid in ["9992223332", "0000000001", "123456789", "12345678901", "", "999-22-23331", "١٢٣٤٥٦٧٨٩١"] {
            #expect(!Analytics.isValidBusinessNumber(invalid), "\(invalid)")
        }
    }

    @Test func rejectsTrailingNewlineAndUnicodeDigits() {
        #expect(!Money.isAmount("123\n"))
        #expect(!Money.isAmount("١٢٣"))
        #expect(Money.isAmount("123"))
    }
}
