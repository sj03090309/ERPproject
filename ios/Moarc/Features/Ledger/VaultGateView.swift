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
                SectionCard(title: "보관함 열기", subtitle: "품목·단가·연락처·원본 파일은 이 기기에만 암호화해 저장합니다. 암구문을 입력해 열어 주세요.") {
                    if vault.presence == .missing {
                        HelpDisclosure(text: "다른 기기의 자료는 자동으로 옮겨지지 않습니다. 아래의 ‘백업 파일로 복구’를 선택해 주세요.", label: "다른 기기에서 쓰던 자료가 있나요?")
                    }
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
                Text("보관함 암구문").font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcInk)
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
                    Text("처음이면 새 암구문을 정해 주세요. 잊으면 누구도 자료를 열 수 없으니 안전한 곳에 적어 두세요.")
                        .font(.footnote).foregroundStyle(Color.moarcMuted)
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
                Text("웹이나 앱에서 내려받은 ‘암호화 백업’ 파일(.json)을 선택하세요. 내용이 맞는지 확인한 뒤에만 저장합니다.")
                    .font(.footnote).foregroundStyle(Color.moarcMuted)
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
