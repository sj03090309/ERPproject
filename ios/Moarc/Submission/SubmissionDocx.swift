import Foundation

/// `매출채권 검토요약.docx` (lib/security/financing-submission.ts createDocx 와 같은 문서 구조)
enum SubmissionDocx {
    static func make(packets: [SubmissionPacket], summary: JSONValue, supplierNumber: String, generatedAt: String, packageId: String) throws -> Data {
        var zip = ZipWriter()
        try zip.add("[Content_Types].xml", Data(contentTypes.utf8))
        try zip.add("_rels/.rels", Data(rootRelationships.utf8))
        try zip.add("docProps/core.xml", Data(core(generatedAt: generatedAt).utf8))
        try zip.add("docProps/app.xml", Data(app.utf8))
        try zip.add("word/document.xml", Data(document(packets: packets, summary: summary, supplierNumber: supplierNumber, generatedAt: generatedAt, packageId: packageId).utf8))
        try zip.add("word/styles.xml", Data(styles.utf8))
        try zip.add("word/settings.xml", Data(settings.utf8))
        try zip.add("word/_rels/document.xml.rels", Data(documentRelationships.utf8))
        return zip.finish()
    }

    static func escapeXML(_ value: String) -> String {
        value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;").replacingOccurrences(of: "'", with: "&apos;")
    }

    /// "1,234,567.5 KRW"
    static func formatAmount(_ value: String) -> String {
        let parts = value.split(separator: ".", omittingEmptySubsequences: false)
        var fraction = parts.count > 1 ? String(parts[1]) : ""
        while fraction.hasSuffix("0") { fraction.removeLast() }
        let whole = Money.grouped(String(Int128(String(parts[0])) ?? 0))
        return fraction.isEmpty ? "\(whole) KRW" : "\(whole).\(fraction) KRW"
    }

    private static func paragraph(_ text: String, bold: Bool = false, color: String? = nil, size: Int? = nil, style: String? = nil, after: Int = 100) -> String {
        let styleXML = style.map { "<w:pStyle w:val=\"\($0)\"/>" } ?? ""
        let properties = "<w:pPr>\(styleXML)<w:spacing w:after=\"\(after)\"/></w:pPr>"
        let run = "<w:rPr><w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:eastAsia=\"Nanum Gothic\" w:cs=\"Arial\"/>\(bold ? "<w:b/>" : "")\(color.map { "<w:color w:val=\"\($0)\"/>" } ?? "")\(size.map { "<w:sz w:val=\"\($0)\"/><w:szCs w:val=\"\($0)\"/>" } ?? "")<w:lang w:val=\"ko-KR\" w:eastAsia=\"ko-KR\"/></w:rPr>"
        return "<w:p>\(properties)<w:r>\(run)<w:t xml:space=\"preserve\">\(escapeXML(text))</w:t></w:r></w:p>"
    }

    private static func cell(_ text: String, width: Int, header: Bool) -> String {
        let shade = header ? "<w:shd w:fill=\"18324A\"/>" : ""
        return "<w:tc><w:tcPr><w:tcW w:w=\"\(width)\" w:type=\"dxa\"/>\(shade)<w:tcMar><w:top w:w=\"55\" w:type=\"dxa\"/><w:left w:w=\"100\" w:type=\"dxa\"/><w:bottom w:w=\"55\" w:type=\"dxa\"/><w:right w:w=\"100\" w:type=\"dxa\"/></w:tcMar></w:tcPr>\(paragraph(text, bold: header, color: header ? "FFFFFF" : "243444", size: header ? 16 : 18, after: 0))</w:tc>"
    }

    private static func row(_ values: [String], widths: [Int], header: Bool = false, index: Int = 0) -> String {
        let shade = !header && index % 2 == 1 ? "<w:shd w:fill=\"F2F6F8\"/>" : ""
        let cells = values.enumerated().map { cell($0.element, width: widths[$0.offset], header: header) }.joined()
        return "<w:tr><w:trPr>\(header ? "<w:tblHeader/>" : "")<w:cantSplit/>\(shade)</w:trPr>\(cells)</w:tr>"
    }

    private static func summaryTable(_ rows: [(String, String)]) -> String {
        let body = rows.enumerated().map { row([$0.element.0, $0.element.1], widths: [2600, 12500], index: $0.offset) }.joined()
        return "<w:tbl><w:tblPr><w:tblW w:w=\"15100\" w:type=\"dxa\"/><w:tblBorders><w:top w:val=\"single\" w:sz=\"4\" w:color=\"CDD7DF\"/><w:left w:val=\"single\" w:sz=\"4\" w:color=\"CDD7DF\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:color=\"CDD7DF\"/><w:right w:val=\"single\" w:sz=\"4\" w:color=\"CDD7DF\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:color=\"CDD7DF\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:color=\"CDD7DF\"/></w:tblBorders></w:tblPr>\(body)</w:tbl>\(paragraph("", after: 80))"
    }

    private static func document(packets: [SubmissionPacket], summary: JSONValue, supplierNumber: String, generatedAt: String, packageId: String) -> String {
        let widths = [550, 2100, 2100, 1700, 1250, 1250, 1900, 2050]
        let headers = ["번호 / No.", "공급기업 / Supplier", "구매기업 / Buyer", "금액 / Amount", "납품일 / Delivery", "만기일 / Due", "확인일 / Confirmed", "증빙 / Hashes"]
        let rows = packets.enumerated().map { index, packet in
            row([String(index + 1), packet.event.supplierNumber, packet.event.buyerNumber, formatAmount(packet.event.amount),
                 packet.event.deliveredOn, packet.event.dueOn, String(packet.confirmation.decidedAt.prefix(10)),
                 "\(packet.event.evidenceHashes.count) · \(packet.event.eventHash.prefix(8))…"], widths: widths, index: index)
        }.joined()
        let table = "<w:tbl><w:tblPr><w:tblW w:w=\"12900\" w:type=\"dxa\"/><w:tblLayout w:type=\"fixed\"/><w:tblBorders><w:top w:val=\"single\" w:sz=\"4\" w:color=\"B9C6CF\"/><w:left w:val=\"single\" w:sz=\"4\" w:color=\"B9C6CF\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:color=\"B9C6CF\"/><w:right w:val=\"single\" w:sz=\"4\" w:color=\"B9C6CF\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:color=\"D8E0E6\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:color=\"D8E0E6\"/></w:tblBorders></w:tblPr>\(row(headers, widths: widths, header: true))\(rows)</w:tbl>"
        func text(_ key: String) -> String { summary[key]?.stringValue ?? summary[key]?.intValue.map(String.init) ?? "" }
        let summaryRows: [(String, String)] = [
            ("제출 기업 / Supplier", supplierNumber),
            ("생성 시각 / Generated", generatedAt),
            ("거래 및 합계 / Total", "\(text("transactionCount"))건 / transactions · \(formatAmount(text("totalAmount")))"),
            ("거래 당사자 / Parties", "공급기업 / suppliers \(text("supplierCount")) · 구매기업 / buyers \(text("buyerCount"))"),
            ("납품일 범위 / Delivery", "\(text("deliveredFrom")) ~ \(text("deliveredTo"))"),
            ("만기일 범위 / Due", "\(text("dueFrom")) ~ \(text("dueTo"))"),
        ]
        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
        \(paragraph("매출채권 검토 자료 / RECEIVABLES REVIEW", style: "Title", after: 80))
        \(paragraph("자료 묶음 / Package \(packageId)", bold: true, color: "527083", size: 19, after: 220))
        \(paragraph("거래 당사자의 확인과 증빙 해시를 은행 내부 검토에 쓸 수 있도록 정리한 자료입니다. 이 파일은 기업이 직접 제출하며 플랫폼은 은행에 자동 전송하지 않습니다. 은행은 잔액·지급·양도 제한을 별도로 확인해야 합니다. / Prepared for direct submission by the company. No automatic bank transmission. The reviewing institution must separately verify balance, payment and assignment restrictions.", color: "3A4D5C", size: 19, after: 220))
        \(paragraph("자료 개요 / PACKAGE SUMMARY", style: "Heading1", after: 100))
        \(summaryTable(summaryRows))
        \(paragraph("거래 목록 / TRANSACTIONS", style: "Heading1", after: 100))
        \(table)
        <w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="650" w:right="720" w:bottom="650" w:left="720" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr>
        </w:body></w:document>
        """
    }

    private static let contentTypes = #"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>"#

    private static let rootRelationships = #"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>"#

    private static func core(generatedAt: String) -> String {
        #"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>매출채권 검토 자료</dc:title><dc:creator>납품</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">"# + generatedAt + #"</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">"# + generatedAt + #"</dcterms:modified></cp:coreProperties>"#
    }

    private static let app = #"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>납품</Application><AppVersion>2.0</AppVersion></Properties>"#

    private static let styles = """
    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Nanum Gothic" w:cs="Arial"/><w:sz w:val="18"/><w:szCs w:val="18"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="260" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
    <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="18324A"/><w:sz w:val="34"/><w:szCs w:val="34"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:color w:val="18324A"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
    </w:styles>
    """

    private static let settings = #"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:compat/></w:settings>"#

    private static let documentRelationships = #"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>"#
}
