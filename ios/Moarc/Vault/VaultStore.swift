import Foundation

/// 기기 디스크의 암호화 보관함. 평문을 쓰지 않는다. 이 타입은 네트워크를 사용하지 않는다.
///
/// 배치: Application Support/MoarcVault/<이름공간 해시>/
///   envelope.json              암호화 목록(napum-vault-v2) 또는 이전 형식(napum-vault-v1)
///   objects/<keyId>-<hash>.json 원본 파일별 암호화 객체(napum-vault-object-v1)
///
/// - 모든 파일은 기기 잠금 중 읽을 수 없는 데이터 보호(Complete)로 원자적으로 쓴다.
/// - iCloud·기기 백업에서 제외한다. 복구 사본은 사용자가 직접 내보낸 암호화 백업 파일로만 만든다.
/// - 목록 저장은 변경번호 비교(CAS) 후에만 한다. 원본 객체를 먼저 쓰고 목록을 마지막에 바꾼다.
actor VaultStore {
    enum StoredEnvelope: Sendable {
        case v1(EnvelopeV1)
        case v2(EnvelopeV2)

        var revision: Int {
            switch self {
            case .v1(let envelope): envelope.revision
            case .v2(let envelope): envelope.revision
            }
        }

        /// 백업 기준값: 같은 키·같은 변경번호면 같은 장부 상태다.
        var backupMarker: String {
            switch self {
            case .v1(let envelope): "v1:\(envelope.revision)"
            case .v2(let envelope): "\(envelope.keyId):\(envelope.revision)"
            }
        }
    }

    enum Failure: LocalizedError {
        case conflict
        case storage
        case missing

        var errorDescription: String? {
            switch self {
            case .conflict: "다른 화면에서 보관함이 변경되었습니다. 보관함을 다시 열어 주세요."
            case .storage: "기기에 저장하지 못했습니다. 저장 공간을 확인해 주세요."
            case .missing: "이 기기에서 보관함을 찾지 못했습니다."
            }
        }
    }

    let directory: URL
    private let fileManager = FileManager.default

    init(namespace: String, root: URL? = nil) {
        let base = root ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appending(path: "MoarcVault", directoryHint: .isDirectory)
        directory = base.appending(path: VaultCrypto.sha256Hex("napum-vault-namespace:\(namespace)"), directoryHint: .isDirectory)
    }

    private var envelopeURL: URL { directory.appending(path: "envelope.json") }
    private var objectsURL: URL { directory.appending(path: "objects", directoryHint: .isDirectory) }

    private func objectURL(keyId: String, hash: String) -> URL { objectsURL.appending(path: "\(keyId)-\(hash).json") }

    // MARK: 읽기

    func loadEnvelope() throws -> StoredEnvelope? {
        guard fileManager.fileExists(atPath: envelopeURL.path) else { return nil }
        let data: Data
        do { data = try Data(contentsOf: envelopeURL) } catch { throw Failure.storage }
        let json = try JSONValue.parse(data)
        switch json["format"]?.stringValue {
        case "napum-vault-v2": return .v2(try EnvelopeV2(json: json))
        case "napum-vault-v1": return .v1(try EnvelopeV1(json: json))
        default: throw VaultFormatError(field: "envelope.format")
        }
    }

    func readObject(keyId: String, hash: String) throws -> EncryptedObject? {
        let url = objectURL(keyId: keyId, hash: hash)
        guard fileManager.fileExists(atPath: url.path) else { return nil }
        let object = try EncryptedObject(json: JSONValue.parse(Data(contentsOf: url)))
        guard object.keyId == keyId, object.hash == hash else { throw VaultFormatError(field: "object") }
        return object
    }

    func hasObject(keyId: String, hash: String) -> Bool {
        fileManager.fileExists(atPath: objectURL(keyId: keyId, hash: hash).path)
    }

    // MARK: 쓰기

    /// 새 객체 → 목록 순서로 저장하고, 목록이 더 이상 참조하지 않는 객체를 지운다.
    func commit(envelope: EnvelopeV2, newObjects: [EncryptedObject], keep: Set<String>, expectedRevision: Int?) throws {
        let current = try loadEnvelope()?.revision
        guard current == expectedRevision else { throw Failure.conflict }
        guard envelope.revision > (current ?? -1) else { throw Failure.conflict }
        try prepareDirectories()
        do {
            for object in newObjects where !fileManager.fileExists(atPath: objectURL(keyId: object.keyId, hash: object.hash).path) {
                try object.json.serialized.write(to: objectURL(keyId: object.keyId, hash: object.hash), options: [.atomic, .completeFileProtection])
            }
            // 목록을 쓰기 직전에 참조 객체가 모두 있는지 확인한다.
            guard keep.allSatisfy({ hasObject(keyId: envelope.keyId, hash: $0) }) else { throw Failure.storage }
            try envelope.json.serialized.write(to: envelopeURL, options: [.atomic, .completeFileProtection])
        } catch let error as Failure {
            throw error
        } catch {
            throw Failure.storage
        }
        collectGarbage(keyId: envelope.keyId, keep: keep)
    }

    /// 암구문 변경: 새 키로 봉인한 원본을 목록보다 먼저 하나씩 기록한다(모든 원본을 메모리에 올리지 않는다).
    /// 목록 commit 전에 중단되면 다음 commit 의 collectGarbage 가 쓰이지 않는 새 키 사본을 지운다.
    func writeObject(_ object: EncryptedObject) throws {
        try prepareDirectories()
        do {
            try object.json.serialized.write(to: objectURL(keyId: object.keyId, hash: object.hash), options: [.atomic, .completeFileProtection])
        } catch {
            throw Failure.storage
        }
    }

    /// 백업 내보내기: 웹과 같은 napum-vault-backup-v2 단일 JSON 을 임시 파일로 만든다.
    func exportBackup(to url: URL) throws {
        guard case .v2(let envelope)? = try loadEnvelope() else { throw Failure.missing }
        fileManager.createFile(atPath: url.path, contents: nil, attributes: [.protectionKey: FileProtectionType.complete])
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.write(contentsOf: Data("{\"format\":\"napum-vault-backup-v2\",\"envelope\":".utf8))
        try handle.write(contentsOf: envelope.json.serialized)
        try handle.write(contentsOf: Data(",\"objects\":[".utf8))
        let files = try objectFiles(keyId: envelope.keyId)
        guard files.count == envelope.objectCount else { throw Failure.storage }
        for (index, file) in files.enumerated() {
            if index > 0 { try handle.write(contentsOf: Data(",".utf8)) }
            // 저장된 객체를 다시 검사한 뒤 그대로 쓴다.
            let object = try EncryptedObject(json: JSONValue.parse(Data(contentsOf: file)))
            try handle.write(contentsOf: object.json.serialized)
        }
        try handle.write(contentsOf: Data("]}".utf8))
    }

    /// 이 기기의 보관함을 지운다(사용자가 명시적으로 확인한 경우에만 호출).
    func removeAll() throws {
        guard fileManager.fileExists(atPath: directory.path) else { return }
        do { try fileManager.removeItem(at: directory) } catch { throw Failure.storage }
    }

    // MARK: 내부

    private func prepareDirectories() throws {
        do {
            try fileManager.createDirectory(at: objectsURL, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
            var root = directory.deletingLastPathComponent()
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try root.setResourceValues(values)
        } catch {
            throw Failure.storage
        }
    }

    private func objectFiles(keyId: String) throws -> [URL] {
        guard fileManager.fileExists(atPath: objectsURL.path) else { return [] }
        return try fileManager.contentsOfDirectory(at: objectsURL, includingPropertiesForKeys: nil)
            .filter { $0.lastPathComponent.hasPrefix("\(keyId)-") && $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private func collectGarbage(keyId: String, keep: Set<String>) {
        guard let files = try? fileManager.contentsOfDirectory(at: objectsURL, includingPropertiesForKeys: nil) else { return }
        for file in files {
            let name = file.deletingPathExtension().lastPathComponent
            let parts = name.split(separator: "-")
            guard parts.count == 2 else { try? fileManager.removeItem(at: file); continue }
            if String(parts[0]) != keyId || !keep.contains(String(parts[1])) {
                try? fileManager.removeItem(at: file)
            }
        }
    }
}
