import CryptoKit
import Foundation
import LocalAuthentication
import Observation

/// 새로 추가할 원본 파일 (아직 보관함에 저장 전)
struct PendingFile: Identifiable, Sendable, Equatable {
    let id: String
    let name: String
    let bytes: Data
    let hash: String
    let type: String
    let format: String

    init(name: String, bytes: Data) throws {
        guard bytes.count <= VaultLimits.maxFileBytes else { throw AppError.message("파일은 10MB까지 보관할 수 있습니다.") }
        let inspected = try DocumentInspector.inspect(name: name, bytes: bytes)
        id = VaultCrypto.uuid()
        self.name = name
        self.bytes = bytes
        hash = VaultCrypto.sha256Hex(bytes)
        type = inspected.type
        format = inspected.format
    }

    var reference: AttachmentRef {
        AttachmentRef(id: id, name: name, type: type, hash: hash, format: format, registeredAt: Timestamp.iso(), size: bytes.count)
    }

    static func validateBatch(_ files: [PendingFile]) throws {
        guard !files.isEmpty, files.count <= VaultLimits.maxBatchFiles else { throw AppError.message("파일을 1개 이상, 최대 20개 선택해 주세요.") }
        guard files.reduce(0, { $0 + $1.bytes.count }) <= VaultLimits.maxBatchBytes else {
            throw AppError.message("한 번에 추가할 파일의 합계는 40MB까지입니다.")
        }
    }
}

/// 입출고 기록 작성값
struct TransactionDraft: Sendable {
    var previousId: String?
    var kind: LocalTransaction.Kind = .outbound
    var cancel = false
    var itemId = ""
    var partnerId: String?
    var quantity = ""
    var unitPrice = ""
    var date = CalendarDay.today()
    var dueDate = CalendarDay.offset(CalendarDay.today(), days: 30)
    var memo = ""
    var reason = ""
    var documentIds: [String] = []
    var newFiles: [PendingFile] = []
}

/// 이 기기의 암호화 보관함 상태. 원본·품목·단가·암구문·키는 이 객체 밖(서버)으로 나가지 않는다.
///
/// 웹 vault-panel 과 같은 규칙:
/// - 열기·저장 전에 서버에 `vault.unlocked` 를 보고해 현재 기업 소속을 다시 확인한다.
/// - 5분 동안 활동이 없거나 앱이 백그라운드로 가면 잠근다(메모리의 키 제거).
/// - 잠금 이후 끝난 작업의 결과는 반영하지 않는다(세대 번호 비교).
@MainActor
@Observable
final class VaultSession {
    enum Presence: Equatable { case unknown, checking, present, presentLegacy, missing, error }

    static let idleLimit: TimeInterval = 5 * 60
    nonisolated private static let biometricService = "com.moarc.erp.vault-key"

    private(set) var namespace: String?
    private(set) var companyId: String?
    private(set) var presence: Presence = .unknown
    private(set) var opened: OpenedVault?
    private(set) var biometricsEnabled = false
    /// 마지막 저장이 이 기기에만 있다는 안내 등
    var notice: String?
    /// 백업 파일을 한 번도 만들지 않았거나 만든 뒤 장부가 바뀌었는가. 홈에서 백업을 권한다(웹 BackupReminder).
    /// 공유 시트는 파일을 실제로 저장했는지 알려 주지 않으므로 '백업 파일을 만든 때'의 키·변경번호를 기준으로 한다.
    private(set) var backupOutdated = false

    @ObservationIgnored private var store: VaultStore?
    @ObservationIgnored private var workspace: WorkspaceClient?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var lastActivity = Date()
    @ObservationIgnored private var idleTask: Task<Void, Never>?

    var isOpen: Bool { opened != nil }
    var manifest: VaultManifest? { opened?.manifest }

    // MARK: 구성

    func configure(profile: SessionProfile, workspace: WorkspaceClient) {
        let namespace = profile.vaultNamespace
        self.workspace = workspace
        guard self.namespace != namespace else { return }
        lock()
        self.namespace = namespace
        companyId = profile.company.id
        store = VaultStore(namespace: namespace)
        presence = .unknown
        Task { await refreshPresence() }
    }

    func refreshPresence() async {
        guard let store else { return }
        presence = .checking
        do {
            let stored = try await store.loadEnvelope()
            updateBackupState(stored)
            switch stored {
            case .v2(let envelope)?:
                presence = .present
                biometricsEnabled = Keychain.exists(service: Self.biometricService, account: biometricAccount(keyId: envelope.keyId))
            case .v1?:
                presence = .presentLegacy
                biometricsEnabled = false
            case nil:
                presence = .missing
                biometricsEnabled = false
            }
        } catch {
            presence = .error
        }
    }

    private var backupMarkerKey: String? {
        namespace.map { "moarc.vault.backup." + VaultCrypto.sha256Hex("napum-vault-namespace:\($0)") }
    }

    private func updateBackupState(_ stored: VaultStore.StoredEnvelope?) {
        guard let stored, let key = backupMarkerKey else { backupOutdated = false; return }
        backupOutdated = UserDefaults.standard.string(forKey: key) != stored.backupMarker
    }

    private func recordBackup(_ stored: VaultStore.StoredEnvelope?) {
        guard let stored, let key = backupMarkerKey else { return }
        UserDefaults.standard.set(stored.backupMarker, forKey: key)
        backupOutdated = false
    }

    // MARK: 잠금 · 활동

    func lock() {
        generation += 1
        opened = nil
        idleTask?.cancel()
        idleTask = nil
    }

    func activity() {
        lastActivity = Date()
    }

    private func activate(_ vault: OpenedVault) {
        opened = vault
        lastActivity = Date()
        idleTask?.cancel()
        idleTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                guard let self else { return }
                if Date().timeIntervalSince(self.lastActivity) >= Self.idleLimit { self.lock(); return }
            }
        }
    }

    // MARK: 열기 · 만들기 · 복구

    func create(passphrase: String) async throws {
        let (store, companyId, workspace) = try context()
        guard VaultCrypto.isAcceptable(passphrase: passphrase) else { throw VaultCrypto.Failure.weakPassphrase }
        let gen = generation
        try await workspace.report(.vaultUnlocked)
        guard try await store.loadEnvelope() == nil else { throw AppError.message("이 기기에 이미 보관함이 있습니다. 기존 보관함을 열어 주세요.") }
        let vault = try await Task.detached(priority: .userInitiated) {
            let salt = try VaultCrypto.randomBytes(16).base64EncodedString()
            let key = try VaultCrypto.deriveKey(passphrase: passphrase, saltBase64: salt)
            let manifest = VaultManifest(companyId: companyId)
            return OpenedVault(manifest: manifest, key: key, envelope: try VaultEngine.sealManifest(manifest, key: key, salt: salt, revision: 0))
        }.value
        try await store.commit(envelope: vault.envelope, newObjects: [], keep: [], expectedRevision: nil)
        updateBackupState(.v2(vault.envelope))
        presence = .present
        notice = "새 보관함은 이 기기에만 저장됐습니다. 설정에서 암호화 백업 파일을 만들어 별도 위치에 보관해 주세요."
        guard gen == generation else { return }
        activate(vault)
    }

    func unlock(passphrase: String) async throws {
        let (store, companyId, workspace) = try context()
        let gen = generation
        // 현재 기업 소속을 서버에서 다시 확인한 뒤에만 연다.
        try await workspace.report(.vaultUnlocked)
        switch try await store.loadEnvelope() {
        case nil:
            throw VaultStore.Failure.missing
        case .v2(let envelope)?:
            let vault = try await Task.detached(priority: .userInitiated) {
                let key = try VaultCrypto.deriveKey(passphrase: passphrase, saltBase64: envelope.salt)
                return OpenedVault(manifest: try VaultEngine.openManifest(envelope, companyId: companyId, key: key), key: key, envelope: envelope)
            }.value
            try await verifyObjectsPresent(vault, store: store)
            guard gen == generation else { return }
            activate(vault)
        case .v1(let envelope)?:
            // 이전 형식은 원본 분리 저장(v2)으로 전환해 저장한다. 같은 salt 를 유지한다.
            let migrated = try await Task.detached(priority: .userInitiated) {
                let opened = try VaultEngine.openV1(envelope, companyId: companyId, passphrase: passphrase)
                let keyId = VaultCrypto.keyId(salt: envelope.salt)
                let objects = try opened.bytes.map { hash, bytes in
                    try VaultEngine.sealObject(bytes: bytes, hash: hash, companyId: companyId, keyId: keyId, key: opened.key)
                }
                let sealed = try VaultEngine.sealManifest(opened.manifest, key: opened.key, salt: envelope.salt, revision: envelope.revision + 1)
                return (OpenedVault(manifest: opened.manifest, key: opened.key, envelope: sealed), objects)
            }.value
            try await store.commit(envelope: migrated.0.envelope, newObjects: migrated.1, keep: migrated.0.manifest.referencedHashes,
                                   expectedRevision: envelope.revision)
            updateBackupState(.v2(migrated.0.envelope))
            presence = .present
            notice = "기존 보관함을 원본 분리 저장 방식으로 안전하게 전환했습니다."
            guard gen == generation else { return }
            activate(migrated.0)
        }
    }

    /// 백업 파일로 이 기기의 보관함을 만들거나 교체한다. 복호화·원본 해시·기업 일치를 모두 통과해야 저장한다.
    func restore(backup data: Data, passphrase: String, replaceExisting: Bool) async throws {
        let (store, companyId, workspace) = try context()
        let gen = generation
        try await workspace.report(.vaultUnlocked)
        let stored = try await store.loadEnvelope()
        if stored != nil && !replaceExisting {
            throw AppError.message("기존 기기 자료를 별도 백업한 뒤 교체 확인을 선택해 주세요.")
        }
        let minimum = stored.map { $0.revision + 1 } ?? 0
        let restored = try await Task.detached(priority: .userInitiated) { () -> (OpenedVault, [EncryptedObject]) in
            switch try VaultEngine.parseBackup(data) {
            case .v2(let envelope, let objects):
                let verified = try VaultEngine.verifyBackupV2(envelope: envelope, objects: objects, companyId: companyId, passphrase: passphrase)
                let sealed = try VaultEngine.sealManifest(verified.manifest, key: verified.key, salt: envelope.salt,
                                                          revision: max(minimum, envelope.revision + 1))
                return (OpenedVault(manifest: verified.manifest, key: verified.key, envelope: sealed), objects)
            case .v1(let envelope):
                let opened = try VaultEngine.openV1(envelope, companyId: companyId, passphrase: passphrase)
                let keyId = VaultCrypto.keyId(salt: envelope.salt)
                let objects = try opened.bytes.map { hash, bytes in
                    try VaultEngine.sealObject(bytes: bytes, hash: hash, companyId: companyId, keyId: keyId, key: opened.key)
                }
                let sealed = try VaultEngine.sealManifest(opened.manifest, key: opened.key, salt: envelope.salt,
                                                          revision: max(minimum, envelope.revision + 1))
                return (OpenedVault(manifest: opened.manifest, key: opened.key, envelope: sealed), objects)
            }
        }.value
        try await store.commit(envelope: restored.0.envelope, newObjects: restored.1, keep: restored.0.manifest.referencedHashes,
                               expectedRevision: stored?.revision)
        // 방금 복구에 쓴 백업 파일이 같은 내용을 담고 있으므로 백업된 상태로 본다.
        recordBackup(.v2(restored.0.envelope))
        // 키가 바뀌었을 수 있으므로 이전 Face ID 잠금 해제 항목을 지운다.
        Keychain.delete(service: Self.biometricService)
        biometricsEnabled = false
        presence = .present
        try? await workspace.report(.vaultRestored)
        notice = "백업을 검증해 이 기기에 저장했습니다. 원본 \(restored.0.manifest.referencedHashes.count)개의 해시가 일치합니다."
        guard gen == generation else { return }
        activate(restored.0)
    }

    /// 암구문을 바꾼다(웹 changeVaultPassphrase 와 같은 결과). 현재 소속을 확인한 뒤 rekey 로 다시 봉인하고,
    /// 예전 키를 담은 Face ID 항목을 지운다. 이미 내보낸 백업 파일은 예전 암구문으로 열린다.
    func changePassphrase(current: String, next: String) async throws {
        let (store, companyId, workspace) = try context()
        guard let start = opened else { throw AppError.message("보관함을 먼저 열어 주세요.") }
        let gen = generation
        try await workspace.report(.vaultUnlocked)
        guard gen == generation, let latest = opened, latest.envelope.revision == start.envelope.revision else {
            throw AppError.message("보관함이 잠겼거나 변경되었습니다. 다시 열어 주세요.")
        }
        let rekeyed = try await Self.rekey(store: store, companyId: companyId, vault: latest, current: current, next: next)
        updateBackupState(.v2(rekeyed.envelope)) // 예전 백업은 예전 암구문으로만 열린다.
        // Face ID 항목은 예전 키를 담고 있으므로 지운다. 다시 켜면 새 키로 저장한다.
        Keychain.delete(service: Self.biometricService)
        biometricsEnabled = false
        guard gen == generation else { return }
        opened = rekeyed
        lastActivity = Date()
    }

    /// 새 salt 로 키를 다시 만들고 목록과 모든 원본을 새 키로 다시 봉인한다. 원본은 하나씩 읽고 써서 메모리에 모두 올리지 않으며,
    /// 마지막 commit 이 예전 키로 봉인한 파일을 지운다. 세션 상태와 분리해 단위 시험에서 임시 저장소로 확인한다.
    static func rekey(store: VaultStore, companyId: String, vault latest: OpenedVault, current: String, next: String) async throws -> OpenedVault {
        guard VaultCrypto.isAcceptable(passphrase: next) else { throw VaultCrypto.Failure.weakPassphrase }
        guard next != current else { throw AppError.message("지금과 다른 암구문을 정해 주세요.") }
        guard case .v2(let stored)? = try await store.loadEnvelope(), stored.revision == latest.envelope.revision else {
            throw AppError.message("보관함이 변경되었습니다. 다시 열어 주세요.")
        }
        // 열린 화면을 잠깐 비운 사이 다른 사람이 바꾸지 못하도록 지금 암구문을 다시 확인한다.
        let rekey = try await Task.detached(priority: .userInitiated) { () -> (salt: String, keyId: String, key: SymmetricKey) in
            let currentKey = try VaultCrypto.deriveKey(passphrase: current, saltBase64: stored.salt)
            do { _ = try VaultEngine.openManifest(stored, companyId: companyId, key: currentKey) } catch { throw AppError.message("지금 암구문이 맞지 않습니다.") }
            let salt = try VaultCrypto.randomBytes(16).base64EncodedString()
            return (salt, VaultCrypto.keyId(salt: salt), try VaultCrypto.deriveKey(passphrase: next, saltBase64: salt))
        }.value
        let oldKey = latest.key, oldKeyId = stored.keyId
        for hash in latest.manifest.referencedHashes.sorted() {
            guard let object = try await store.readObject(keyId: oldKeyId, hash: hash) else {
                throw AppError.message("기기 보관함의 원본 일부가 없습니다. 검증된 백업에서 복구해 주세요.")
            }
            let resealed = try await Task.detached(priority: .userInitiated) {
                let bytes = try VaultEngine.openObject(object, companyId: companyId, keyId: oldKeyId, key: oldKey)
                return try VaultEngine.sealObject(bytes: bytes, hash: hash, companyId: companyId, keyId: rekey.keyId, key: rekey.key)
            }.value
            try await store.writeObject(resealed)
        }
        var manifest = latest.manifest
        manifest.activity.append(ActivityEntry(at: Timestamp.iso(), action: "vault.passphrase_changed", id: nil))
        if manifest.activity.count > VaultLimits.maxActivity {
            manifest.activity.removeFirst(manifest.activity.count - VaultLimits.maxActivity)
        }
        let finalManifest = manifest
        let envelope = try await Task.detached(priority: .userInitiated) {
            try VaultEngine.sealManifest(finalManifest, key: rekey.key, salt: rekey.salt, revision: stored.revision + 1)
        }.value
        try await store.commit(envelope: envelope, newObjects: [], keep: finalManifest.referencedHashes, expectedRevision: stored.revision)
        return OpenedVault(manifest: finalManifest, key: rekey.key, envelope: envelope)
    }

    // MARK: Face ID

    static var biometryLabel: String? {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return nil }
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return nil
        }
    }

    func enableBiometrics() async throws {
        guard let opened, namespace != nil else { throw AppError.message("보관함을 먼저 열어 주세요.") }
        let context = LAContext()
        do {
            try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "보관함을 생체 인증으로 열도록 설정합니다.")
        } catch {
            throw Keychain.Failure.canceled
        }
        Keychain.delete(service: Self.biometricService)
        try Keychain.save(opened.key.rawData, service: Self.biometricService, account: biometricAccount(keyId: opened.envelope.keyId),
                          protection: .biometryCurrentSet)
        biometricsEnabled = true
    }

    func disableBiometrics() {
        Keychain.delete(service: Self.biometricService)
        biometricsEnabled = false
    }

    func unlockWithBiometrics() async throws {
        let (store, companyId, workspace) = try context()
        let gen = generation
        try await workspace.report(.vaultUnlocked)
        guard case .v2(let envelope)? = try await store.loadEnvelope() else { throw VaultStore.Failure.missing }
        let account = biometricAccount(keyId: envelope.keyId)
        let vault: OpenedVault
        do {
            vault = try await Task.detached(priority: .userInitiated) {
                let context = LAContext()
                context.localizedReason = "기기 보관함 열기"
                guard let raw = try Keychain.read(service: Self.biometricService, account: account, context: context), raw.count == 32 else {
                    throw Keychain.Failure.biometryChanged
                }
                let key = SymmetricKey(data: raw)
                return OpenedVault(manifest: try VaultEngine.openManifest(envelope, companyId: companyId, key: key), key: key, envelope: envelope)
            }.value
        } catch Keychain.Failure.biometryChanged {
            disableBiometrics()
            throw Keychain.Failure.biometryChanged
        }
        try await verifyObjectsPresent(vault, store: store)
        guard gen == generation else { return }
        activate(vault)
    }

    // MARK: 기록

    func addItem(name: String, code: String, unit: String, spec: String) async throws {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw AppError.message("품목명을 입력해 주세요.") }
        try Self.checkText([trimmed, code, unit, spec])
        let id = VaultCrypto.uuid()
        try await mutate(action: "item.created", id: id, verifyMembership: true) { manifest in
            manifest.items.append(LocalItem(id: id, name: trimmed, code: code, unit: unit, spec: spec))
        }
    }

    func addPartner(name: String, businessNumber: String, contact: String, terms: String) async throws {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let number = businessNumber.filter(\.isASCIIDigit)
        guard !trimmed.isEmpty else { throw AppError.message("거래처명을 입력해 주세요.") }
        guard number.isEmpty || number.count == 10 else { throw AppError.message("사업자등록번호는 숫자 10자리입니다.") }
        guard number.isEmpty || Analytics.isValidBusinessNumber(number) else {
            throw AppError.message("사업자등록번호 10자리를 확인해 주세요. 검증번호가 맞지 않습니다.")
        }
        if !number.isEmpty, let duplicate = opened?.manifest.partners.first(where: { $0.businessNumber == number }) {
            throw AppError.message("이미 ‘\(duplicate.name)’ 거래처로 등록된 사업자등록번호입니다.")
        }
        try Self.checkText([trimmed, contact, terms])
        let id = VaultCrypto.uuid()
        try await mutate(action: "partner.created", id: id, verifyMembership: true) { manifest in
            manifest.partners.append(LocalPartner(id: id, name: trimmed, businessNumber: number, contact: contact, terms: terms))
        }
    }

    /// 품목 고치기. 보낸 거래가 쓰는 품목은 막는다(MasterUsage). 저장 직전의 최신 목록으로 다시 검사한다.
    func updateItem(id: String, name: String, code: String, unit: String, spec: String) async throws {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw AppError.message("품목명을 입력해 주세요.") }
        try Self.checkText([trimmed, code, unit, spec])
        try await mutate(action: "item.updated", id: id, verifyMembership: true) { manifest in
            guard let index = manifest.items.firstIndex(where: { $0.id == id }) else { throw AppError.message("품목을 찾지 못했습니다.") }
            let usage = manifest.usage(itemId: id)
            guard usage.editable else { throw AppError.message(usage.lockedReason ?? "고칠 수 없습니다.") }
            manifest.items[index] = LocalItem(id: id, name: trimmed, code: code.trimmingCharacters(in: .whitespacesAndNewlines),
                                              unit: unit.trimmingCharacters(in: .whitespacesAndNewlines), spec: spec.trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }

    /// 거래처 고치기. 번호 검증·중복 확인은 추가할 때와 같다.
    func updatePartner(id: String, name: String, businessNumber: String, contact: String, terms: String) async throws {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let number = businessNumber.filter(\.isASCIIDigit)
        guard !trimmed.isEmpty else { throw AppError.message("거래처명을 입력해 주세요.") }
        guard number.isEmpty || number.count == 10 else { throw AppError.message("사업자등록번호는 숫자 10자리입니다.") }
        guard number.isEmpty || Analytics.isValidBusinessNumber(number) else {
            throw AppError.message("사업자등록번호 10자리를 확인해 주세요. 검증번호가 맞지 않습니다.")
        }
        try Self.checkText([trimmed, contact, terms])
        try await mutate(action: "partner.updated", id: id, verifyMembership: true) { manifest in
            guard let index = manifest.partners.firstIndex(where: { $0.id == id }) else { throw AppError.message("거래처를 찾지 못했습니다.") }
            let usage = manifest.usage(partnerId: id)
            guard usage.editable else { throw AppError.message(usage.lockedReason ?? "고칠 수 없습니다.") }
            if !number.isEmpty, let duplicate = manifest.partners.first(where: { $0.id != id && $0.businessNumber == number }) {
                throw AppError.message("이미 ‘\(duplicate.name)’ 거래처로 등록된 사업자등록번호입니다.")
            }
            manifest.partners[index] = LocalPartner(id: id, name: trimmed, businessNumber: number,
                                                    contact: contact.trimmingCharacters(in: .whitespacesAndNewlines), terms: terms.trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }

    /// 어떤 거래도 쓰지 않는 품목만 지운다.
    func removeItem(id: String) async throws {
        try await mutate(action: "item.removed", id: id, verifyMembership: true) { manifest in
            let usage = manifest.usage(itemId: id)
            guard usage.removable else { throw AppError.message(usage.lockedReason ?? "지울 수 없습니다.") }
            guard manifest.items.contains(where: { $0.id == id }) else { throw AppError.message("품목을 찾지 못했습니다.") }
            manifest.items.removeAll { $0.id == id }
        }
    }

    /// 어떤 거래도 쓰지 않는 거래처만 지운다.
    func removePartner(id: String) async throws {
        try await mutate(action: "partner.removed", id: id, verifyMembership: true) { manifest in
            let usage = manifest.usage(partnerId: id)
            guard usage.removable else { throw AppError.message(usage.lockedReason ?? "지울 수 없습니다.") }
            guard manifest.partners.contains(where: { $0.id == id }) else { throw AppError.message("거래처를 찾지 못했습니다.") }
            manifest.partners.removeAll { $0.id == id }
        }
    }

    /// 원본 보관함에 파일 추가. 같은 내용은 한 번만 보관한다.
    @discardableResult
    func addDocuments(_ files: [PendingFile]) async throws -> (added: Int, duplicates: Int) {
        try PendingFile.validateBatch(files)
        var added = 0
        try await mutate(action: "documents.created", id: nil, verifyMembership: true, newFiles: files) { manifest in
            var hashes = Set(manifest.documents.map(\.hash))
            for file in files where hashes.insert(file.hash).inserted {
                manifest.documents.append(file.reference)
                added += 1
            }
        }
        return (added, files.count - added)
    }

    /// 입출고 기록. 출고는 기기 저장 후 서버에 최소정보를 등록한다(웹 addRecord 와 같은 검사).
    /// - Returns: 서버 등록 실패 시 안내 문구 (기기 저장은 완료)
    @discardableResult
    func recordTransaction(_ draft: TransactionDraft) async throws -> String? {
        guard let manifest = opened?.manifest else { throw AppError.message("보관함을 다시 열어 주세요.") }
        let prior = draft.previousId.flatMap(manifest.transaction)
        if draft.previousId != nil && prior == nil { throw AppError.message("정정할 거래를 찾지 못했습니다.") }
        let kind = prior?.kind ?? draft.kind
        let reasonCode: LedgerEvent.ReasonCode = prior == nil ? .initial : (draft.cancel ? .cancellation : .correction)
        let quantity = Money.normalizeInput(draft.quantity)
        let unitPrice = Money.normalizeInput(draft.unitPrice)
        _ = try Money.multiply(quantity: quantity, price: unitPrice)
        guard try Money.scaledQuantity(quantity) > 0 else { throw AppError.message("수량은 0보다 커야 합니다.") }
        let reason = draft.reason.trimmingCharacters(in: .whitespacesAndNewlines)
        if prior != nil && reason.isEmpty { throw AppError.message("정정 사유를 입력해 주세요. 사유 원문은 기기에만 저장됩니다.") }
        try Self.checkText([draft.memo, reason])
        guard CalendarDay.isValid(draft.date), CalendarDay.isValid(draft.dueDate) else { throw AppError.message("날짜를 확인해 주세요.") }
        guard draft.dueDate >= draft.date else { throw AppError.message("지급예정일은 거래일 이후여야 합니다.") }
        let itemId = prior?.itemId ?? draft.itemId
        let partnerId = prior?.partnerId ?? draft.partnerId
        guard manifest.item(itemId) != nil else { throw AppError.message("품목을 선택해 주세요.") }
        if kind == .outbound {
            // 서버 등록에는 구매기업 사업자등록번호가 필요하다. 등록할 수 없는 출고를 만들지 않는다.
            guard let partner = manifest.partner(partnerId) else { throw AppError.message("출고할 거래처를 선택해 주세요.") }
            guard partner.businessNumber.count == 10 else { throw AppError.message("거래처의 사업자등록번호(10자리)를 먼저 입력해 주세요.") }
        }
        if let prior, !prior.published, prior.kind == .outbound { throw AppError.message("이전 거래의 최소정보를 먼저 등록해 주세요.") }

        var attachments = prior?.attachments ?? []
        var seen = Set(attachments.map(\.hash))
        let selected = manifest.documents.filter { draft.documentIds.contains($0.id) }
        for reference in selected + draft.newFiles.map(\.reference) where seen.insert(reference.hash).inserted {
            attachments.append(reference)
        }
        guard attachments.count <= VaultLimits.maxAttachmentsPerTransaction else {
            throw AppError.message("거래 1건에는 원본을 최대 20개 연결할 수 있습니다.")
        }
        if !draft.newFiles.isEmpty { try PendingFile.validateBatch(draft.newFiles) }

        let transaction = LocalTransaction(
            id: VaultCrypto.uuid(), itemId: itemId, partnerId: partnerId, kind: kind, quantity: quantity, unitPrice: unitPrice,
            date: draft.date, dueDate: draft.dueDate, memo: draft.memo, reason: reason, previousId: prior?.id,
            reasonCode: reasonCode, nonce: try VaultCrypto.nonce(), attachments: attachments, createdAt: Timestamp.iso(), published: false)
        guard try manifest.balance(for: itemId, including: transaction) >= 0 else {
            throw AppError.message("기기에 기록된 재고가 부족합니다. 입고·이관 자료를 확인해 주세요.")
        }
        try await mutate(action: "transaction.created", id: transaction.id, verifyMembership: true, newFiles: draft.newFiles) { manifest in
            manifest.transactions.append(transaction)
        }
        guard kind == .outbound else { return nil }
        do {
            try await publish(transactionId: transaction.id)
            return nil
        } catch {
            return "기기에 저장했습니다. 서버 등록은 완료되지 않았습니다. 목록의 ‘등록 재시도’를 눌러 주세요. (\(AppError.describe(error)))"
        }
    }

    /// 서버에 거래 최소정보를 등록하고 기기 기록에 등록 완료를 표시한다. 재시도는 같은 ID·같은 내용을 보낸다.
    func publish(transactionId: String) async throws {
        guard let workspace, let manifest = opened?.manifest, let transaction = manifest.transaction(transactionId) else {
            throw AppError.message("보관함이 잠겼습니다.")
        }
        let record = try VaultEngine.publicRecord(manifest: manifest, transaction: transaction)
        try await workspace.record(record)
        try await mutate(action: "transaction.published", id: transactionId, verifyMembership: false) { manifest in
            if let index = manifest.transactions.firstIndex(where: { $0.id == transactionId }) {
                manifest.transactions[index].published = true
            }
        }
    }

    // MARK: 원본 열람 · 백업

    /// 원본 파일을 복호화하고 해시를 확인한다. 화면 밖으로 나가는 열람은 감사 기록에 기기 보고로 남긴다.
    func attachmentData(_ reference: AttachmentRef) async throws -> Data {
        let (store, companyId, workspace) = try context()
        guard let opened else { throw AppError.message("보관함이 잠겼습니다.") }
        try await workspace.report(.vaultDownload)
        guard let object = try await store.readObject(keyId: opened.envelope.keyId, hash: reference.hash) else {
            throw AppError.message("저장한 원본을 찾지 못했습니다. 검증된 백업에서 복구해 주세요.")
        }
        let key = opened.key, keyId = opened.envelope.keyId
        return try await Task.detached(priority: .userInitiated) {
            try VaultEngine.openObject(object, companyId: companyId, keyId: keyId, key: key)
        }.value
    }

    /// 웹과 같은 napum-vault-backup-v2 단일 파일. 저장된 암호문 그대로이므로 암구문 없이 열 수 없다.
    func exportBackup() async throws -> URL {
        let (store, _, workspace) = try context()
        guard opened != nil else { throw AppError.message("보관함을 먼저 열어 주세요.") }
        try await workspace.report(.vaultBackup)
        let directory = FileManager.default.temporaryDirectory.appending(path: "vault-export", directoryHint: .isDirectory)
        try? FileManager.default.removeItem(at: directory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let url = directory.appending(path: "납품장부-암호화백업-\(CalendarDay.today()).json")
        try await store.exportBackup(to: url)
        recordBackup(try await store.loadEnvelope())
        return url
    }

    /// 앱이 만든 임시 파일(암호화 백업 사본·제출 ZIP·거래 목록 CSV·복호화한 미리보기)을 모두 지운다. 로그인 시작·로그아웃 때 호출한다.
    static func clearExports() {
        for name in ["vault-export", "vault-preview", "submission-export", "list-export"] {
            try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appending(path: name))
        }
    }

    /// 복호화한 원본 미리보기 파일만 지운다. 앱이 화면을 떠날 때 호출한다.
    static func clearDecryptedPreviews() {
        try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appending(path: "vault-preview"))
    }

    /// 이 기기의 보관함을 삭제한다. 백업이 없으면 되돌릴 수 없다(화면에서 별도 확인).
    func removeLocalVault() async throws {
        let (store, _, _) = try context()
        lock()
        try await store.removeAll()
        if let key = backupMarkerKey { UserDefaults.standard.removeObject(forKey: key) }
        backupOutdated = false
        Keychain.delete(service: Self.biometricService)
        biometricsEnabled = false
        presence = .missing
    }

    // MARK: 내부

    private func context() throws -> (VaultStore, String, WorkspaceClient) {
        guard let store, let companyId, let workspace else { throw AppError.message("보관함을 사용할 수 없습니다. 다시 로그인해 주세요.") }
        return (store, companyId, workspace)
    }

    private func biometricAccount(keyId: String) -> String {
        VaultCrypto.sha256Hex("napum-vault-namespace:\(namespace ?? "")") + ":" + keyId
    }

    private func verifyObjectsPresent(_ vault: OpenedVault, store: VaultStore) async throws {
        for hash in vault.manifest.referencedHashes where !(await store.hasObject(keyId: vault.envelope.keyId, hash: hash)) {
            throw AppError.message("기기 보관함의 원본 일부가 없습니다. 검증된 백업에서 복구해 주세요.")
        }
    }

    private static func checkText(_ values: [String]) throws {
        guard values.allSatisfy({ $0.utf16.count <= 1000 }) else { throw AppError.message("입력은 1,000자까지 가능합니다.") }
    }

    /// 목록을 바꾸고 새 변경번호로 저장한다. 실패하면 메모리 상태도 바꾸지 않는다.
    private func mutate(action: String, id: String?, verifyMembership: Bool, newFiles: [PendingFile] = [],
                        _ change: (inout VaultManifest) throws -> Void) async throws {
        let (store, companyId, workspace) = try context()
        guard let current = opened else { throw AppError.message("보관함을 다시 열어 주세요.") }
        let gen = generation
        if verifyMembership { try await workspace.report(.vaultUnlocked) }
        guard gen == generation, let latest = opened, latest.envelope.revision == current.envelope.revision else {
            throw AppError.message("보관함이 잠겼거나 변경되었습니다. 다시 열어 주세요.")
        }
        var next = latest.manifest
        try change(&next)
        next.activity.append(ActivityEntry(at: Timestamp.iso(), action: action, id: id))
        if next.activity.count > VaultLimits.maxActivity {
            next.activity.removeFirst(next.activity.count - VaultLimits.maxActivity)
        }
        let manifest = next
        let key = latest.key, salt = latest.envelope.salt, keyId = latest.envelope.keyId, revision = latest.envelope.revision + 1
        var pending: [PendingFile] = []
        for file in newFiles where manifest.referencedHashes.contains(file.hash) && !pending.contains(where: { $0.hash == file.hash }) {
            if !(await store.hasObject(keyId: keyId, hash: file.hash)) { pending.append(file) }
        }
        let toSeal = pending
        let sealed = try await Task.detached(priority: .userInitiated) { () -> (EnvelopeV2, [EncryptedObject]) in
            let objects = try toSeal.map { try VaultEngine.sealObject(bytes: $0.bytes, hash: $0.hash, companyId: companyId, keyId: keyId, key: key) }
            return (try VaultEngine.sealManifest(manifest, key: key, salt: salt, revision: revision), objects)
        }.value
        try await store.commit(envelope: sealed.0, newObjects: sealed.1, keep: manifest.referencedHashes, expectedRevision: latest.envelope.revision)
        updateBackupState(.v2(sealed.0))
        guard gen == generation else { throw AppError.message("보관함이 잠겼습니다. 저장은 완료되었습니다. 다시 열어 확인해 주세요.") }
        opened = OpenedVault(manifest: manifest, key: key, envelope: sealed.0)
        lastActivity = Date()
    }
}
