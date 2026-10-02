import SwiftUI

struct LoginView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var email = ""
    @State private var password = ""
    @State private var remember = false
    @State private var showPassword = false
    @State private var pending = false
    @State private var error: String?
    @State private var showReset = false
    @FocusState private var focus: Field?

    private enum Field { case email, password }

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                BrandHeader(size: 84)
                    .padding(.top, 40)
                EnvironmentRibbon(environment: model.environment)

                VStack(alignment: .leading, spacing: 16) {
                    if let notice = model.signInNotice {
                        NoticeBox(text: notice, tone: .warn)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("이메일").font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcInk)
                        TextField("name@company.com", text: $email)
                            .textContentType(.username)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.next)
                            .focused($focus, equals: .email)
                            .onSubmit { focus = .password }
                            .fieldStyle()
                            .accessibilityIdentifier("login.email")
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("비밀번호").font(.subheadline.weight(.semibold)).foregroundStyle(Color.moarcInk)
                        HStack {
                            Group {
                                if showPassword {
                                    TextField("비밀번호", text: $password)
                                } else {
                                    SecureField("비밀번호", text: $password)
                                }
                            }
                            .textContentType(.password)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.go)
                            .focused($focus, equals: .password)
                            .onSubmit(submit)
                            .accessibilityIdentifier("login.password")
                            Button { showPassword.toggle() } label: {
                                Image(systemName: showPassword ? "eye.slash" : "eye").foregroundStyle(Color.moarcMuted)
                            }
                            .accessibilityLabel(showPassword ? "비밀번호 숨기기" : "비밀번호 보기")
                        }
                        .fieldStyle()
                    }
                    Toggle(isOn: $remember) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("로그인 상태 유지").font(.body)
                            Text("여러 사람이 쓰는 기기에서는 켜지 마세요. 30분 동안 쓰지 않거나 8시간이 지나면 다시 로그인합니다.")
                                .font(.footnote).foregroundStyle(Color.moarcMuted)
                        }
                    }
                    .tint(.moarcAccent)

                    if let error { NoticeBox(text: error, tone: .danger) }

                    Button(action: submit) {
                        if pending { ProgressView().tint(.moarcAccentForeground) } else { Text("로그인") }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(pending || email.isEmpty || password.isEmpty)
                    .accessibilityIdentifier("login.submit")

                    HStack {
                        Button("비밀번호를 잊으셨나요?") { showReset = true }
                        Spacer()
                        Button("계정 만들기") { openWeb("/login") }
                    }
                    .font(.subheadline.weight(.semibold))
                    .padding(.top, 2)
                }
                .padding(20)
                .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Color.moarcLine))

                Text("처음이라면 웹에서 계정을 만들고 회사 정보를 등록해 주세요. 원본 파일과 품목·단가는 이 기기에만 암호화해 보관합니다.")
                    .font(.footnote)
                    .foregroundStyle(Color.moarcMuted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 8)

                #if DEBUG
                TestAccountsPanel(environment: model.environment) { account in
                    email = account.email
                    password = account.password
                    focus = .password
                }
                #endif
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .moarcScreen()
        .sheet(isPresented: $showReset) { PasswordResetSheet(initialEmail: email) }
    }

    private func submit() {
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !pending, !address.isEmpty, !password.isEmpty else { return }
        guard address.matches(#"^[^\s@]+@[^\s@]+\.[^\s@]+$"#) else { error = "이메일 형식을 확인해 주세요."; return }
        pending = true
        error = nil
        Task {
            defer { pending = false }
            do {
                try await model.signIn(email: address, password: password, remember: remember)
                password = ""
            } catch {
                self.error = AppError.describe(error)
            }
        }
    }

    private func openWeb(_ path: String) {
        guard let base = model.environment?.siteURL else { return }
        openURL(base.appending(path: path))
    }
}

struct PasswordResetSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var initialEmail: String
    @State private var pending = false
    @State private var result: (String, Tone)?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("이메일", text: $initialEmail)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } footer: {
                    Text("가입한 이메일로 재설정 링크를 보냅니다. 링크는 웹 화면에서 새 비밀번호를 지정합니다.")
                }
                if let result {
                    Section { NoticeBox(text: result.0, tone: result.1) }
                }
                Section {
                    Button {
                        send()
                    } label: {
                        if pending { ProgressView() } else { Text("재설정 링크 보내기") }
                    }
                    .disabled(pending || initialEmail.isEmpty)
                }
            }
            .navigationTitle("비밀번호 재설정")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } } }
        }
        .presentationDetents([.medium])
    }

    private func send() {
        let address = initialEmail.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard address.matches(#"^[^\s@]+@[^\s@]+\.[^\s@]+$"#), let auth = model.auth else {
            result = ("이메일 형식을 확인해 주세요.", .danger); return
        }
        pending = true
        Task {
            defer { pending = false }
            do {
                try await auth.requestPasswordReset(email: address)
                result = ("메일을 보냈습니다. 받은편지함을 확인해 주세요.", .ok)
            } catch AppError.rateLimited {
                result = ("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", .danger)
            } catch {
                // 계정 존재 여부를 추측할 수 없도록 발송 한도 외의 오류는 같은 안내를 보여준다(웹과 같음).
                result = ("메일을 보냈습니다. 받은편지함을 확인해 주세요.", .ok)
            }
        }
    }
}

extension View {
    func fieldStyle() -> some View {
        padding(.horizontal, 14)
            .frame(minHeight: 54)
            .background(Color.moarcSurfaceRaised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.moarcLineStrong, lineWidth: 1))
    }
}
