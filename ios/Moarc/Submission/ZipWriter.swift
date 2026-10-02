import Compression
import Foundation

/// 최소 ZIP 작성기 (PKWARE APPNOTE 6.3). DEFLATE(방식 8) 또는 저장(방식 0), UTF-8 파일명 플래그(비트 11).
/// ZIP64·암호화·분할은 지원하지 않는다. 제출 묶음은 수 MB 이하이므로 4GB 제한에 닿지 않는다.
struct ZipWriter {
    private struct Entry {
        let name: Data
        let crc: UInt32
        let method: UInt16
        let compressedSize: UInt32
        let size: UInt32
        let offset: UInt32
    }

    private var output = Data()
    private var entries: [Entry] = []
    private let dosTime: UInt16
    private let dosDate: UInt16

    init(date: Date = Date()) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone.current
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        dosTime = UInt16((parts.hour ?? 0) << 11 | (parts.minute ?? 0) << 5 | ((parts.second ?? 0) / 2))
        dosDate = UInt16(max(0, (parts.year ?? 1980) - 1980) << 9 | (parts.month ?? 1) << 5 | (parts.day ?? 1))
    }

    mutating func add(_ name: String, _ data: Data) throws {
        let nameBytes = Data(name.utf8)
        guard !name.isEmpty, nameBytes.count <= 0xFFFF, data.count < Int(UInt32.max) / 2,
              !entries.contains(where: { $0.name == nameBytes }) else { throw AppError.message("압축 파일 항목이 올바르지 않습니다.") }
        let crc = CRC32.checksum(data)
        let deflated = Self.deflate(data)
        // 압축이 이득이 없으면 저장 방식으로 둔다.
        let (method, body): (UInt16, Data) = deflated.map { $0.count < data.count ? (8, $0) : (0, data) } ?? (0, data)
        let offset = UInt32(output.count)
        let flags: UInt16 = nameBytes.allSatisfy({ $0 < 0x80 }) ? 0 : 0x0800
        output.append(le32: 0x04034B50)
        output.append(le16: 20)
        output.append(le16: flags)
        output.append(le16: method)
        output.append(le16: dosTime)
        output.append(le16: dosDate)
        output.append(le32: crc)
        output.append(le32: UInt32(body.count))
        output.append(le32: UInt32(data.count))
        output.append(le16: UInt16(nameBytes.count))
        output.append(le16: 0)
        output.append(nameBytes)
        output.append(body)
        entries.append(Entry(name: nameBytes, crc: crc, method: method, compressedSize: UInt32(body.count), size: UInt32(data.count), offset: offset))
    }

    mutating func finish() -> Data {
        let directoryOffset = UInt32(output.count)
        for entry in entries {
            output.append(le32: 0x02014B50)
            output.append(le16: 20)
            output.append(le16: 20)
            output.append(le16: entry.name.allSatisfy({ $0 < 0x80 }) ? 0 : 0x0800)
            output.append(le16: entry.method)
            output.append(le16: dosTime)
            output.append(le16: dosDate)
            output.append(le32: entry.crc)
            output.append(le32: entry.compressedSize)
            output.append(le32: entry.size)
            output.append(le16: UInt16(entry.name.count))
            output.append(le16: 0) // extra
            output.append(le16: 0) // comment
            output.append(le16: 0) // disk
            output.append(le16: 0) // internal attributes
            output.append(le32: 0) // external attributes
            output.append(le32: entry.offset)
            output.append(entry.name)
        }
        let directorySize = UInt32(output.count) - directoryOffset
        output.append(le32: 0x06054B50)
        output.append(le16: 0)
        output.append(le16: 0)
        output.append(le16: UInt16(entries.count))
        output.append(le16: UInt16(entries.count))
        output.append(le32: directorySize)
        output.append(le32: directoryOffset)
        output.append(le16: 0)
        return output
    }

    /// Apple Compression 의 COMPRESSION_ZLIB 은 헤더 없는 raw DEFLATE(RFC 1951)를 만든다. ZIP 방식 8 과 같다.
    private static func deflate(_ data: Data) -> Data? {
        guard !data.isEmpty else { return nil }
        let capacity = data.count + data.count / 10 + 1024
        var destination = Data(count: capacity)
        let written = destination.withUnsafeMutableBytes { destinationBuffer in
            data.withUnsafeBytes { sourceBuffer in
                compression_encode_buffer(destinationBuffer.bindMemory(to: UInt8.self).baseAddress!, capacity,
                                          sourceBuffer.bindMemory(to: UInt8.self).baseAddress!, data.count, nil, COMPRESSION_ZLIB)
            }
        }
        guard written > 0 else { return nil }
        return destination.prefix(written)
    }
}

enum CRC32 {
    private static let table: [UInt32] = (0..<256).map { index in
        var value = UInt32(index)
        for _ in 0..<8 { value = value & 1 == 1 ? 0xEDB88320 ^ (value >> 1) : value >> 1 }
        return value
    }

    static func checksum(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in data { crc = table[Int((crc ^ UInt32(byte)) & 0xFF)] ^ (crc >> 8) }
        return crc ^ 0xFFFF_FFFF
    }
}

private extension Data {
    mutating func append(le16 value: UInt16) { Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) } }
    mutating func append(le32 value: UInt32) { Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) } }
}
