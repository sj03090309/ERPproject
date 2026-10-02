import SwiftUI
import UniformTypeIdentifiers

/// 잠긴 보관함: 열기 · 새로 만들기 · 백업 복구
struct VaultGateView: View {
    @Environment(VaultSession.self) private var vault
    @State private var mode: Mode = .open
    @State private var passphrase = ""
    @State private var confirmation = ""
    @State private var backup: (name: String, data: Data)?
    @State private var acknowledge = false
    @State private var importing = false
    @State private var pending = false
    @State private var error: String?
    @FocusState private var focused: Bool

    enum Mode: Hashable { case open, restore }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                SectionCard(title: "이 기기의 암호화 보관함", subtitle: "품목·단가·수량·연락처·계약 조건·원본 파일은 암호화해 이 기기에만 저장합니다. 서버로 보내지 않습니다.") {
                    NoticeBox(text: "기기를 바꿔도 서버의 거래 요약은 남지만, 품목·단가·원본은 자동으로 옮겨지지 않습니다. 새 기기라면 먼저 백업을 복구해 주세요.", tone: .warn)
                }

                switch vault.presence {
                case .unknown, .checking:
                    ProgressView("이 기기의 보관함을 확인하는 중").frame(maxWidth: .infinity)
                case .error:
                    NoticeBox(text: "기기 저장소를 읽을 수 없습니다. 새 보관함을 만들거나 복구하기 전에 기기 저장 공간을 확인해 주세요.", tone: .danger)
                    Button("다시 확인") { Task { await vault.refreshPresence() } }.buttonStyle(SecondaryButtonStyle())
                default:
                    form
                }
            }
            .padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json], allowsMultipleSelection: false) { result in
            loadBackup(result)
        }
    }

    @ViewBuilder private var form: some View {
        let exists = vault.presence == .present || vault.presence == .presentLegacy
        Picker("자료 열기 방법", selection: $mode) {
            Text(exists ? "보관함 열기" : "새 보관함").tag(Mode.open)
            Text("백업 파일로 복구").tag(Mode.restore)
        }
        .pickerStyle(.segmented)

        if mode == .open, exists, vault.biometricsEnabled, let label = VaultSession.biometryLabel {
            Button {
                run { try await vault.unlockWithBiometrics() }
            } label: {
                Label("\(label)로 열기", systemImage: label == "Face ID" ? "faceid" : "touchid")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(pending)
        }

        SectionCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("보관함 암구문").font(.footnote.weight(.semibold)).foregroundStyle(Color.moarcMuted)
                SecureField("16자 이상", text: $passphrase)
                    .textContentType(exists || mode == .restore ? .password : .newPassword)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focused)
                    .fieldStyle()
                    .accessibilityIdentifier("vault.passphrase")
                if mode == .open && !exists {
                    SecureField("암구문 다시 입력", text: $confirmation)
                        .textContentType(.newPassword)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .fieldStyle()
                        .accessibilityIdentifier("vault.passphrase.confirm")
                    Text("암구문을 잃으면 플랫폼도 복구할 수 없습니다. 회사의 비밀번호 관리 절차에 따라 보관해 주세요.")
                        .font(.caption).foregroundStyle(Color.moarcMuted)
                }
            }

            if mode == .restore {
                Button {
                    importing = true
                } label: {
                    Label(backup?.name ?? "암호화 백업 파일 선택", systemImage: "doc.badge.arrow.up")
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(SecondaryButtonStyle())
                Text("웹 또는 앱에서 만든 ‘암호화 백업’ 단일 JSON 파일을 선택하세요. 복호화·원본 해시·기업 일치를 모두 확인한 뒤에만 저장합니다.")
                    .font(.caption).foregroundStyle(Color.moarcMuted)
                if exists {
                    Toggle("현재 기기 자료를 별도 백업했으며, 복구한 자료로 교체합니다.", isOn: $acknowledge)
                        .font(.footnote)
                        .tint(.moarcAccent)
                }
            }

            if let error { NoticeBox(text: error, tone: .danger) }

            Button(action: submit) {
                if pending {
                    HStack(spacing: 8) { ProgressView().tint(.moarcAccentForeground); Text("확인 중…") }
                } else {
                    Text(submitTitle(exists: exists))
                }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(pending || passphrase.isEmpty || (mode == .restore && backup == nil))
            .accessibilityIdentifier("vault.submit")
        }
    }

    private func submitTitle(exists: Bool) -> String {
        switch mode {
        case .open: exists ? "보관함 열기" : "새 빈 보관함 만들기"
        case .restore: "백업 검증 후 복구"
        }
    }

    private func submit() {
        let exists = vault.presence == .present || vault.presence == .presentLegacy
        let secret = passphrase
        guard VaultCrypto.isAcceptable(passphrase: secret) else { error = VaultCrypto.Failure.weakPassphrase.errorDescription; return }
        switch mode {
        case .open where exists:
            run { try await vault.unlock(passphrase: secret) }
        case .open:
            guard secret == confirmation else { error = "두 암구문이 일치하지 않습니다."; return }
            run { try await vault.create(passphrase: secret) }
        case .restore:
            guard let backup else { return }
            if exists && !acknowledge { error = "기존 기기 자료를 별도 백업한 뒤 교체 확인을 선택해 주세요."; return }
            run { try await vault.restore(backup: backup.data, passphrase: secret, replaceExisting: acknowledge) }
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        pending = true
        error = nil
        focused = false
        Task {
            defer { pending = false }
            do {
                try await work()
                passphrase = ""
                confirmation = ""
                backup = nil
                acknowledge = false
            } catch {
                self.error = AppError.describe(error)
            }
        }
    }

    private func loadBackup(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result, let url = urls.first else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let size = (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            guard size <= VaultEngine.maxBackupBytes else { error = "백업 파일이 너무 큽니다."; return }
            backup = (url.lastPathComponent, try Data(contentsOf: url))
            error = nil
        } catch {
            self.error = "백업 파일을 읽지 못했습니다."
        }
    }
}
