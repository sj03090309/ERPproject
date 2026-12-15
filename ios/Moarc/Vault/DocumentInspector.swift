import Foundation

/// 원본 파일의 기본 형식 검사. lib/local/documents.ts 와 같은 규칙이다.
/// 파일을 렌더링·변환·전송하지 않는다. 형식 일치 확인일 뿐 악성코드 검사나 내용 검증이 아니다.
enum DocumentInspector {
    static let help = "PDF · CSV · 엑셀(XLS/XLSX) · 한글(HWP/HWPX) · 워드(DOC/DOCX) · PNG/JPG · XML / 파일당 10MB, 한 번에 20개·합계 40MB"

    static let mime: [String: String] = [
        "csv": "text/csv", "pdf": "application/pdf", "xls": "application/vnd.ms-excel",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "hwp": "application/x-hwp", "hwpx": "application/hwp+zip", "doc": "application/msword",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
        "xml": "application/xml",
    ]

    struct Inspected: Sendable, Equatable {
        let type: String
        let format: String
    }

    /// 원래 파일명을 그대로 쓰되 제어문자·경로 문자·앞뒤 공백이 있는 이름은 거부한다.
    static func checkName(_ name: String) throws -> String {
        let forbidden = name.unicodeScalars.contains { scalar in
            scalar.properties.generalCategory == .control || scalar.properties.generalCategory == .format
                || scalar == "\\" || scalar == "/" || scalar == ":"
        }
        if name.utf16.count > 255 || forbidden || name.trimmingCharacters(in: .whitespacesAndNewlines) != name || name.isEmpty {
            throw AppError.message("파일명에 사용할 수 없는 문자가 있습니다. 파일명을 바꾼 뒤 추가해 주세요.")
        }
        let ext = name.split(separator: ".", omittingEmptySubsequences: false).last.map { $0.lowercased() } ?? ""
        guard mime[ext] != nil, name.contains(".") else {
            throw AppError.message("지원하지 않는 파일입니다. PDF·엑셀·한글·워드·PNG/JPG 파일을 선택해 주세요.")
        }
        return ext
    }

    static func inspect(name: String, bytes: Data) throws -> Inspected {
        let ext = try checkName(name)
        guard !bytes.isEmpty else { throw AppError.message("빈 파일은 보관할 수 없습니다.") }
        guard bytes.count <= VaultLimits.maxFileBytes else { throw AppError.message("파일은 10MB까지 보관할 수 있습니다.") }
        let data = [UInt8](bytes)
        let matches: Bool
        switch ext {
        case "csv":
            matches = String(validating: data, as: UTF8.self).map { text in
                !text.unicodeScalars.contains { ($0.value <= 0x08) || $0.value == 0x0B || $0.value == 0x0C || (0x0E...0x1F).contains($0.value) }
            } ?? false
        case "pdf":
            let header = String(decoding: data.prefix(8), as: UTF8.self)
            matches = header.matches(#"^%PDF-(1\.[0-7]|2\.0).*$"#)
        case "xls", "hwp", "doc":
            // HWP 5 / 바이너리 Office 는 CFB 형식을 공유한다. 내용 자체를 검증한다고 주장하지 않는다.
            let signature: [UInt8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]
            func u16(_ offset: Int) -> UInt16 { UInt16(data[offset]) | UInt16(data[offset + 1]) << 8 }
            matches = data.count >= 512 && data.starts(with: signature) && u16(28) == 0xFFFE
                && ((u16(26) == 3 && u16(30) == 9) || (u16(26) == 4 && u16(30) == 12))
        case "xml":
            // 외부 정의가 없는 UTF-8/EUC-KR XML(전자세금계산서). 내용 해석은 웹이 한다.
            let text = String(decoding: data, as: UTF8.self)
            let start = text.drop { $0 == "\u{FEFF}" || $0.isWhitespace }
            matches = start.hasPrefix("<") && text.range(of: "<!DOCTYPE", options: .caseInsensitive) == nil
                && text.range(of: "<!ENTITY", options: .caseInsensitive) == nil
        case "png":
            matches = data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10])
        case "jpg", "jpeg":
            matches = data.starts(with: [255, 216, 255])
        default:
            if data.starts(with: [80, 75, 3, 4]), let names = try? ZipDirectory.names(data) {
                matches = ext == "hwpx"
                    ? names.contains("mimetype") && names.contains("Contents/content.hpf") && names.contains("Contents/header.xml")
                    : names.contains("[Content_Types].xml") && names.contains("_rels/.rels")
                        && names.contains(ext == "xlsx" ? "xl/workbook.xml" : "word/document.xml")
            } else {
                matches = false
            }
        }
        guard matches else {
            throw AppError.message("파일 확장자와 기본 형식이 맞지 않거나 지원 범위를 벗어났습니다. 원래 문서 프로그램에서 파일을 확인해 주세요.")
        }
        return Inspected(type: mime[ext]!, format: ext.uppercased())
    }

    static func formatSize(_ bytes: Int) -> String {
        if bytes >= 1024 * 1024 { return String(format: "%.1f MB", Double(bytes) / 1024 / 1024) }
        if bytes >= 1024 { return String(format: "%.1f KB", Double(bytes) / 1024) }
        return "\(bytes) B"
    }
}

/// ZIP 중앙 디렉터리의 항목 이름만 읽는다. 어떤 항목도 압축 해제하지 않는다.
enum ZipDirectory {
    struct Limit: Error {}

    static func names(_ data: [UInt8]) throws -> Set<String> {
        func u16(_ offset: Int) throws -> Int {
            guard offset >= 0, offset + 2 <= data.count else { throw Limit() }
            return Int(data[offset]) | Int(data[offset + 1]) << 8
        }
        func u32(_ offset: Int) throws -> Int {
            guard offset >= 0, offset + 4 <= data.count else { throw Limit() }
            return Int(data[offset]) | Int(data[offset + 1]) << 8 | Int(data[offset + 2]) << 16 | Int(data[offset + 3]) << 24
        }
        // End of central directory: 끝에서 최대 65,557바이트 안을 뒤에서부터 찾는다.
        let lowest = max(0, data.count - 65_557)
        var end = -1
        var index = data.count - 22
        while index >= lowest {
            if data[index] == 0x50, data[index + 1] == 0x4B, data[index + 2] == 0x05, data[index + 3] == 0x06 { end = index; break }
            index -= 1
        }
        guard end >= 0 else { throw Limit() }
        let count = try u16(end + 10)
        var offset = try u32(end + 16)
        guard count <= 2048 else { throw Limit() }
        var names = Set<String>()
        var expanded = 0
        for _ in 0..<count {
            guard try u32(offset) == 0x02014B50 else { throw Limit() }
            expanded += try u32(offset + 24)
            let nameLength = try u16(offset + 28)
            let extraLength = try u16(offset + 30)
            let commentLength = try u16(offset + 32)
            guard nameLength <= 1024, offset + 46 + nameLength <= data.count else { throw Limit() }
            let name = String(decoding: data[(offset + 46)..<(offset + 46 + nameLength)], as: UTF8.self)
            guard expanded <= 128 * 1024 * 1024, !names.contains(name), !name.hasPrefix("/"),
                  !name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).contains("..") else { throw Limit() }
            names.insert(name)
            offset += 46 + nameLength + extraLength + commentLength
        }
        return names
    }
}
