import Foundation

/// 순서를 보존하는 JSON 값.
///
/// 웹과 같은 바이트를 만들어야 하는 곳(거래 commitment 해시, 보관함 목록)에서 사용한다.
/// - 파서는 RFC 8259 를 엄격히 따르고 **중복 키를 거부**한다(Go 게이트웨이와 같은 정책).
/// - 직렬화는 JavaScript `JSON.stringify` 와 같은 바이트를 만든다(공백 없음, 같은 문자열 이스케이프).
/// - 숫자는 원래 표기를 그대로 보존한다. 부동소수 변환으로 값이 바뀌지 않게 하기 위함이다.
indirect enum JSONValue: Sendable, Equatable {
    case null
    case bool(Bool)
    /// JSON 숫자 리터럴 원문 (예: "600000", "-1.5e3")
    case number(String)
    case string(String)
    case array([JSONValue])
    case object([(String, JSONValue)])

    static func == (lhs: JSONValue, rhs: JSONValue) -> Bool {
        switch (lhs, rhs) {
        case (.null, .null): true
        case let (.bool(a), .bool(b)): a == b
        case let (.number(a), .number(b)): a == b
        case let (.string(a), .string(b)): a == b
        case let (.array(a), .array(b)): a == b
        case let (.object(a), .object(b)): a.count == b.count && zip(a, b).allSatisfy { $0.0 == $1.0 && $0.1 == $1.1 }
        default: false
        }
    }

    static func int(_ value: Int) -> JSONValue { .number(String(value)) }

    // MARK: 접근 도우미

    subscript(key: String) -> JSONValue? {
        guard case .object(let members) = self else { return nil }
        return members.first { $0.0 == key }?.1
    }

    var stringValue: String? { if case .string(let value) = self { value } else { nil } }
    var boolValue: Bool? { if case .bool(let value) = self { value } else { nil } }
    var arrayValue: [JSONValue]? { if case .array(let value) = self { value } else { nil } }
    var objectKeys: [String]? { if case .object(let members) = self { members.map(\.0) } else { nil } }
    var isNull: Bool { if case .null = self { true } else { false } }

    /// 정수 리터럴만 정수로 읽는다. "1.0" 이나 지수 표기는 정수로 취급하지 않는다(zod int 와 같음).
    var intValue: Int? {
        guard case .number(let literal) = self, literal.range(of: #"^-?(0|[1-9][0-9]*)$"#, options: .regularExpression) != nil else { return nil }
        return Int(literal)
    }
}

// MARK: - 직렬화 (JSON.stringify 호환)

extension JSONValue {
    /// `JSON.stringify(value)` 와 같은 UTF-8 바이트.
    var serialized: Data { Data(serializedString.utf8) }

    var serializedString: String {
        var output = ""
        write(into: &output)
        return output
    }

    private func write(into output: inout String) {
        switch self {
        case .null: output += "null"
        case .bool(let value): output += value ? "true" : "false"
        case .number(let literal): output += literal
        case .string(let value): Self.writeString(value, into: &output)
        case .array(let values):
            output += "["
            for (index, value) in values.enumerated() {
                if index > 0 { output += "," }
                value.write(into: &output)
            }
            output += "]"
        case .object(let members):
            output += "{"
            for (index, member) in members.enumerated() {
                if index > 0 { output += "," }
                Self.writeString(member.0, into: &output)
                output += ":"
                member.1.write(into: &output)
            }
            output += "}"
        }
    }

    /// ECMAScript QuoteJSONString: `"`·`\`·제어문자만 이스케이프하고 나머지는 그대로 둔다.
    /// U+2028/U+2029 와 `/` 도 이스케이프하지 않는다. Swift String 에는 짝 없는 서로게이트가 없다.
    private static func writeString(_ value: String, into output: inout String) {
        output += "\""
        for scalar in value.unicodeScalars {
            switch scalar {
            case "\"": output += "\\\""
            case "\\": output += "\\\\"
            case "\u{08}": output += "\\b"
            case "\u{0C}": output += "\\f"
            case "\n": output += "\\n"
            case "\r": output += "\\r"
            case "\t": output += "\\t"
            default:
                if scalar.value < 0x20 {
                    output += "\\u00" + String(format: "%02x", scalar.value)
                } else {
                    output.unicodeScalars.append(scalar)
                }
            }
        }
        output += "\""
    }
}

// MARK: - 파서 (엄격, 중복 키 거부)

extension JSONValue {
    enum ParseError: Error, Equatable {
        case invalid(offset: Int)
        case duplicateKey(String)
        case tooDeep
        case invalidUTF8
    }

    static func parse(_ data: Data, maxDepth: Int = 64) throws -> JSONValue {
        var parser = Parser(bytes: [UInt8](data), maxDepth: maxDepth)
        return try parser.parseDocument()
    }

    static func parse(_ text: String, maxDepth: Int = 64) throws -> JSONValue {
        try parse(Data(text.utf8), maxDepth: maxDepth)
    }

    private struct Parser {
        let bytes: [UInt8]
        let maxDepth: Int
        var index = 0
        var depth = 0

        init(bytes: [UInt8], maxDepth: Int) {
            self.bytes = bytes
            self.maxDepth = maxDepth
        }

        mutating func parseDocument() throws -> JSONValue {
            // UTF-8 BOM 은 JSON 텍스트로 허용하지 않는다(JSON.parse 와 같음).
            skipWhitespace()
            let value = try parseValue()
            skipWhitespace()
            guard index == bytes.count else { throw ParseError.invalid(offset: index) }
            return value
        }

        mutating func skipWhitespace() {
            while index < bytes.count, [0x20, 0x09, 0x0A, 0x0D].contains(bytes[index]) { index += 1 }
        }

        mutating func expect(_ literal: String) throws {
            for byte in literal.utf8 {
                guard index < bytes.count, bytes[index] == byte else { throw ParseError.invalid(offset: index) }
                index += 1
            }
        }

        mutating func parseValue() throws -> JSONValue {
            guard index < bytes.count else { throw ParseError.invalid(offset: index) }
            switch bytes[index] {
            case UInt8(ascii: "{"): return try parseObject()
            case UInt8(ascii: "["): return try parseArray()
            case UInt8(ascii: "\""): return .string(try parseString())
            case UInt8(ascii: "t"): try expect("true"); return .bool(true)
            case UInt8(ascii: "f"): try expect("false"); return .bool(false)
            case UInt8(ascii: "n"): try expect("null"); return .null
            default: return .number(try parseNumber())
            }
        }

        mutating func enter() throws {
            depth += 1
            if depth > maxDepth { throw ParseError.tooDeep }
        }

        mutating func parseObject() throws -> JSONValue {
            try enter(); defer { depth -= 1 }
            index += 1
            var members: [(String, JSONValue)] = []
            var seen = Set<String>()
            skipWhitespace()
            if index < bytes.count, bytes[index] == UInt8(ascii: "}") { index += 1; return .object(members) }
            while true {
                skipWhitespace()
                guard index < bytes.count, bytes[index] == UInt8(ascii: "\"") else { throw ParseError.invalid(offset: index) }
                let key = try parseString()
                guard seen.insert(key).inserted else { throw ParseError.duplicateKey(key) }
                skipWhitespace()
                try expect(":")
                skipWhitespace()
                members.append((key, try parseValue()))
                skipWhitespace()
                guard index < bytes.count else { throw ParseError.invalid(offset: index) }
                if bytes[index] == UInt8(ascii: ",") { index += 1; continue }
                if bytes[index] == UInt8(ascii: "}") { index += 1; return .object(members) }
                throw ParseError.invalid(offset: index)
            }
        }

        mutating func parseArray() throws -> JSONValue {
            try enter(); defer { depth -= 1 }
            index += 1
            var values: [JSONValue] = []
            skipWhitespace()
            if index < bytes.count, bytes[index] == UInt8(ascii: "]") { index += 1; return .array(values) }
            while true {
                skipWhitespace()
                values.append(try parseValue())
                skipWhitespace()
                guard index < bytes.count else { throw ParseError.invalid(offset: index) }
                if bytes[index] == UInt8(ascii: ",") { index += 1; continue }
                if bytes[index] == UInt8(ascii: "]") { index += 1; return .array(values) }
                throw ParseError.invalid(offset: index)
            }
        }

        mutating func parseNumber() throws -> String {
            let start = index
            if index < bytes.count, bytes[index] == UInt8(ascii: "-") { index += 1 }
            guard index < bytes.count else { throw ParseError.invalid(offset: index) }
            if bytes[index] == UInt8(ascii: "0") {
                index += 1
            } else if (UInt8(ascii: "1")...UInt8(ascii: "9")).contains(bytes[index]) {
                while index < bytes.count, (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(bytes[index]) { index += 1 }
            } else {
                throw ParseError.invalid(offset: index)
            }
            if index < bytes.count, bytes[index] == UInt8(ascii: ".") {
                index += 1
                let digits = index
                while index < bytes.count, (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(bytes[index]) { index += 1 }
                guard index > digits else { throw ParseError.invalid(offset: index) }
            }
            if index < bytes.count, bytes[index] == UInt8(ascii: "e") || bytes[index] == UInt8(ascii: "E") {
                index += 1
                if index < bytes.count, bytes[index] == UInt8(ascii: "+") || bytes[index] == UInt8(ascii: "-") { index += 1 }
                let digits = index
                while index < bytes.count, (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(bytes[index]) { index += 1 }
                guard index > digits else { throw ParseError.invalid(offset: index) }
            }
            return String(decoding: bytes[start..<index], as: UTF8.self)
        }

        mutating func parseString() throws -> String {
            index += 1 // opening quote
            var scalars = String.UnicodeScalarView()
            var runStart = index
            func flushRun(_ parser: Parser, upTo end: Int, into scalars: inout String.UnicodeScalarView) throws {
                guard runStart < end else { return }
                guard let text = String(validating: parser.bytes[runStart..<end], as: UTF8.self) else { throw ParseError.invalidUTF8 }
                scalars.append(contentsOf: text.unicodeScalars)
            }
            while true {
                guard index < bytes.count else { throw ParseError.invalid(offset: index) }
                let byte = bytes[index]
                if byte == UInt8(ascii: "\"") {
                    try flushRun(self, upTo: index, into: &scalars)
                    index += 1
                    return String(scalars)
                }
                if byte < 0x20 { throw ParseError.invalid(offset: index) }
                if byte != UInt8(ascii: "\\") { index += 1; continue }
                try flushRun(self, upTo: index, into: &scalars)
                index += 1
                guard index < bytes.count else { throw ParseError.invalid(offset: index) }
                let escape = bytes[index]
                index += 1
                switch escape {
                case UInt8(ascii: "\""): scalars.append("\"")
                case UInt8(ascii: "\\"): scalars.append("\\")
                case UInt8(ascii: "/"): scalars.append("/")
                case UInt8(ascii: "b"): scalars.append("\u{08}")
                case UInt8(ascii: "f"): scalars.append("\u{0C}")
                case UInt8(ascii: "n"): scalars.append("\n")
                case UInt8(ascii: "r"): scalars.append("\r")
                case UInt8(ascii: "t"): scalars.append("\t")
                case UInt8(ascii: "u"):
                    let unit = try hex4()
                    if (0xD800...0xDBFF).contains(unit) {
                        // 서로게이트 쌍만 허용한다. 짝 없는 서로게이트는 Swift 문자열로 표현할 수 없다.
                        guard index + 1 < bytes.count, bytes[index] == UInt8(ascii: "\\"), bytes[index + 1] == UInt8(ascii: "u") else {
                            throw ParseError.invalidUTF8
                        }
                        index += 2
                        let low = try hex4()
                        guard (0xDC00...0xDFFF).contains(low),
                              let scalar = Unicode.Scalar(0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00)) else { throw ParseError.invalidUTF8 }
                        scalars.append(scalar)
                    } else {
                        guard let scalar = Unicode.Scalar(unit) else { throw ParseError.invalidUTF8 }
                        scalars.append(scalar)
                    }
                default:
                    throw ParseError.invalid(offset: index - 1)
                }
                runStart = index
            }
        }

        mutating func hex4() throws -> UInt32 {
            guard index + 4 <= bytes.count else { throw ParseError.invalid(offset: index) }
            var value: UInt32 = 0
            for _ in 0..<4 {
                let byte = bytes[index]
                let digit: UInt32
                switch byte {
                case UInt8(ascii: "0")...UInt8(ascii: "9"): digit = UInt32(byte - UInt8(ascii: "0"))
                case UInt8(ascii: "a")...UInt8(ascii: "f"): digit = UInt32(byte - UInt8(ascii: "a") + 10)
                case UInt8(ascii: "A")...UInt8(ascii: "F"): digit = UInt32(byte - UInt8(ascii: "A") + 10)
                default: throw ParseError.invalid(offset: index)
                }
                value = value * 16 + digit
                index += 1
            }
            return value
        }
    }
}
