import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(VaultSession.self) private var vault
    @Environment(\.openURL) private var openURL
    let profile: SessionProfile
    @State private var exportURL: URL?
    @State private var pending = false
    @State private var notice: (String, Tone)?
    @State private var confirmSignOut = false
    @State private var confirmDelete = false
    @State private var resettingPassword = false

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(profile.name).font(.headline)
                    Text(profile.email).font(.footnote).foregroundStyle(Color.moarcMuted)
                }
                LabeledContent("회사", value: profile.company.name)
                LabeledContent("사업자등록번호", value: Analytics.formatBusinessNumber(profile.company.businessRegistrationNumber))
                LabeledContent("구분", value: profile.isBuyer ? "구매기업" : "협력사")
                LabeledContent("권한", value: profile.isAdmin ? "관리자" : "담당자")
                // 지금 비밀번호로 다시 로그인시키면 추가 인증을 마친 세션이 바뀌므로, 웹과 같이 재설정 메일을 쓴다.
                Button("비밀번호 바꾸기 메일 받기") { resettingPassword = true }
                    .accessibilityIdentifier("settings.passwordReset")
            } header: {
                Text("계정")
            }

            if let notice { Section { NoticeBox(text: notice.0, tone: notice.1) }.listRowBackground(Color.clear) }

            Section {
                LabeledContent("상태", value: vaultStatus)
                if vault.isOpen {
                    if let label = VaultSession.biometryLabel {
                        Toggle("\(label)로 열기", isOn: Binding(get: { vault.biometricsEnabled }, set: toggleBiometrics))
                    }
                    Button {
                        export()
                    } label: {
                        HStack { Text("암호화 백업 파일 만들기"); Spacer(); if pending { ProgressView() } }
                    }
                    .disabled(pending)
                    if let exportURL {
                        ShareLink(item: exportURL) { Label("백업 파일 저장·공유", systemImage: "square.and.arrow.up") }
                    }
                    NavigationLink { PassphraseChangeView() } label: { Label("암구문 바꾸기", systemImage: "key") }
                        .accessibilityIdentifier("settings.passphrase")
                    Button("보관함 잠그기") { vault.lock() }
                } else {
                    Text("장부 탭에서 보관함을 열면 백업과 생체 인증 설정을 바꿀 수 있습니다.").font(.footnote).foregroundStyle(Color.moarcMuted)
                }
            } header: {
                Text("기기 보관함")
            } footer: {
                HelpDisclosure(text: "백업 파일은 암구문 없이 열 수 없는 암호문입니다. 회사 NAS·별도 저장장치 등 이 기기 밖에 보관하고, 정기적으로 다시 열어 확인해 주세요. 앱은 보관함을 iCloud·기기 백업에 포함하지 않습니다.")
            }

            Section("업무") {
                NavigationLink { AuditLogView() } label: { Label("이용 기록", systemImage: "list.bullet.rectangle") }
                if profile.isAdmin {
                    NavigationLink { MembersView(profile: profile) } label: { Label("구성원 관리", systemImage: "person.2") }
                }
                if !profile.isBuyer {
                    NavigationLink { SubmissionView(profile: profile) } label: { Label("제출 서류", systemImage: "doc.zipper") }
                }
                Button { openWeb("/trust") } label: { Label("데이터 보호 방식", systemImage: "lock.shield") }
            }

            // App Store 심사 기준(5.1.1)과 개인정보 보호법 제30조: 앱 안에서도 처리방침을 쉽게 열 수 있어야 한다.
            Section("약관과 정책") {
                Button { openWeb("/privacy") } label: { Label("개인정보 처리방침", systemImage: "hand.raised") }
                Button { openWeb("/terms") } label: { Label("이용약관", systemImage: "doc.text") }
            }

            Section {
                LabeledContent("로그인 유지 시간", value: "비활동 30분 · 최대 8시간")
                Button("로그아웃", role: .destructive) { confirmSignOut = true }
                    .accessibilityIdentifier("settings.signout")
            } header: {
                Text("보안")
            } footer: {
                HelpDisclosure(text: "접근 차단은 서버(DB)가 판정합니다. 앱은 만료 2분 전에 안내합니다.")
            }

            if vault.presence == .present || vault.presence == .presentLegacy {
                Section {
                    Button("이 기기의 보관함 삭제", role: .destructive) { confirmDelete = true }
                } footer: {
                    HelpDisclosure(text: "기기를 반납·초기화하기 전에 사용하세요. 암호화 백업이 없으면 플랫폼도 되돌릴 수 없습니다. 서버의 거래 기록은 지워지지 않습니다.")
                }
            }

            Section {
                LabeledContent("버전", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "-")
                #if DEBUG
                LabeledContent("환경", value: model.environment?.kind.rawValue ?? "-")
                #endif
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .navigationTitle("설정")
        .sheet(isPresented: $resettingPassword) { PasswordResetSheet(initialEmail: profile.email) }
        .confirmationDialog("로그아웃할까요?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("로그아웃", role: .destructive) { Task { await model.signOut() } }
        } message: {
            Text("기기 보관함 자료는 이 기기에 그대로 남습니다.")
        }
        .confirmationDialog("이 기기의 보관함을 삭제할까요?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("삭제", role: .destructive) { deleteVault() }
        } message: {
            Text("품목·단가·원본 파일이 이 기기에서 영구 삭제됩니다. 암호화 백업 파일을 먼저 보관했는지 확인해 주세요.")
        }
    }

    private var vaultStatus: String {
        switch vault.presence {
        case .present, .presentLegacy: vault.isOpen ? "열림" : "잠김"
        case .missing: "아직 없음"
        case .error: "확인 불가"
        case .unknown, .checking: "확인 중"
        }
    }

    private func toggleBiometrics(_ enabled: Bool) {
        Task {
            do {
                if enabled { try await vault.enableBiometrics() } else { vault.disableBiometrics() }
            } catch {
                notice = (AppError.describe(error), .danger)
            }
        }
    }

    private func export() {
        pending = true
        notice = nil
        Task {
            defer { pending = false }
            do {
                exportURL = try await vault.exportBackup()
                notice = ("백업 파일을 만들었습니다. ‘백업 파일 저장·공유’로 안전한 위치에 저장해 주세요. 암구문을 잃으면 복구할 수 없습니다.", .ok)
            } catch {
                notice = (AppError.describe(error), .danger)
            }
        }
    }

    private func deleteVault() {
        Task {
            do {
                try await vault.removeLocalVault()
                notice = ("이 기기의 보관함을 삭제했습니다.", .ok)
            } catch {
                notice = (AppError.describe(error), .danger)
            }
        }
    }

    private func openWeb(_ path: String) {
        guard let base = model.environment?.siteURL else { return }
        openURL(base.appending(path: path))
    }
}

/// 감사 기록 (서버 검증 행위와 기기 보고 행위)
struct AuditLogView: View {
    @Environment(AppModel.self) private var model
    @State private var logs: [SecurityEvent] = []
    @State private var loading = true
    @State private var error: String?
    @State private var hasMore = false

    var body: some View {
        List {
            if let error { Section { NoticeBox(text: error, tone: .danger) } }
            Section {
                ForEach(logs) { log in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(Self.label(log.action)).font(.subheadline.weight(.semibold))
                            Spacer()
                            Text(Timestamp.display(log.occurredAt)).font(.footnote).foregroundStyle(Color.moarcMuted)
                        }
                        Text(log.action).font(.footnote.monospaced()).foregroundStyle(Color.moarcMuted)
                        Text("기록 해시 \(log.eventHash.prefix(16))…").font(.caption.monospaced()).foregroundStyle(Color.moarcMuted)
                    }
                }
                if loading { ProgressView().frame(maxWidth: .infinity) }
                if hasMore && !loading {
                    Button("이전 이력 더 보기") { Task { await load(before: logs.last?.id) } }
                }
            } footer: {
                HelpDisclosure(text: "서버가 검증한 행위와 기기가 보고한 행위를 구분해 기록합니다. 기기 보관함 열람은 기기 보고이며 독립적으로 증명한 사실이 아닙니다.")
            }
        }
        .navigationTitle("이용 기록")
        .task { if logs.isEmpty { await load(before: nil) } }
        .refreshable { logs = []; await load(before: nil) }
    }

    private func load(before id: Int64?) async {
        guard let workspace = model.workspace else { return }
        loading = true
        defer { loading = false }
        do {
            let rows = try await workspace.audit(before: id)
            logs += rows
            hasMore = rows.count >= 200
            error = nil
        } catch {
            self.error = "자료를 불러오지 못했습니다. 추가 인증과 보안 게이트웨이 상태를 확인해 주세요."
        }
    }

    static func label(_ action: String) -> String {
        switch action {
        case "vault.unlocked": "보관함 열기 (기기 보고)"
        case "vault.backup": "암호화 백업 생성 (기기 보고)"
        case "vault.restored": "백업 복구 (기기 보고)"
        case "vault.download": "원본 열람 (기기 보고)"
        case "session.started": "앱 로그인 (기기 보고)"
        case "session.ended": "앱 로그아웃 (기기 보고)"
        default:
            if action.hasPrefix("ledger.") || action.hasPrefix("record") { "거래 기록" }
            else if action.contains("decision") || action.contains("decide") { "상대방 확인" }
            else if action.contains("member") { "구성원 권한 변경" }
            else { "보안 기록" }
        }
    }
}

/// 구성원 권한 (관리자 전용)
struct MembersView: View {
    @Environment(AppModel.self) private var model
    let profile: SessionProfile
    @State private var members: [Member] = []
    @State private var loading = true
    @State private var notice: (String, Tone)?
    @State private var updating: String?
    @State private var suspending: Member?

    var body: some View {
        List {
            if let notice { Section { NoticeBox(text: notice.0, tone: notice.1) } }
            Section {
                if loading && members.isEmpty { ProgressView().frame(maxWidth: .infinity) }
                ForEach(members) { member in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(member.name).font(.subheadline.weight(.semibold))
                            if member.id == profile.id { StatusBadge(text: "나", tone: .accent) }
                            Spacer()
                            StatusBadge(text: member.isActive ? (member.role == .admin ? "관리자" : "담당자") : "중지", tone: member.isActive ? .neutral : .danger)
                        }
                        Text(member.email).font(.footnote).foregroundStyle(Color.moarcMuted)
                    }
                    .swipeActions {
                        if member.id != profile.id {
                            Button(member.isActive ? "접근 중지" : "접근 복구") {
                                // 중지는 즉시 로그아웃되므로 누르는 순간 확인받는다(웹과 같은 문구).
                                if member.isActive { suspending = member } else { update(member, role: member.role, active: true) }
                            }
                            .tint(member.isActive ? .moarcDanger : .moarcOk)
                            Button(member.role == .admin ? "담당자로" : "관리자로") {
                                update(member, role: member.role == .admin ? .staff : .admin, active: member.isActive)
                            }
                            .tint(.moarcAccent)
                        }
                    }
                }
            } footer: {
                // 밀어서 바꾸는 조작은 화면에 보이지 않으므로 이 한 줄은 접지 않는다.
                VStack(alignment: .leading, spacing: 4) {
                    Text("왼쪽으로 밀어 권한을 바꿉니다.")
                    HelpDisclosure(text: "새 구성원 초대는 웹의 기업 관리 화면에서 진행합니다. 접근을 중지해도 그 사람의 기기에 이미 저장된 자료는 회사의 기기 관리 절차로 회수해야 합니다.")
                }
            }
        }
        .confirmationDialog(
            "\(suspending?.name ?? "")님의 접근을 중지할까요?",
            isPresented: Binding(get: { suspending != nil }, set: { if !$0 { suspending = nil } }),
            titleVisibility: .visible,
            presenting: suspending
        ) { member in
            Button("접근 중지", role: .destructive) { update(member, role: member.role, active: false) }
            Button("취소", role: .cancel) {}
        } message: { _ in
            Text("지금 로그인된 화면에서도 바로 로그아웃됩니다. 그 기기에 저장된 자료는 회사 기기 관리 절차로 회수해 주세요.")
        }
        .navigationTitle("구성원 관리")
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        guard let workspace = model.workspace else { return }
        loading = true
        defer { loading = false }
        do { members = try await workspace.members() } catch { notice = (AppError.describe(error), .danger) }
    }

    private func update(_ member: Member, role: Member.Role, active: Bool) {
        guard let workspace = model.workspace else { return }
        updating = member.id
        Task {
            defer { updating = nil }
            do {
                try await workspace.setMemberAccess(userId: member.id, role: role, active: active)
                notice = ("\(member.name)님의 권한을 변경했습니다.", .ok)
                await load()
            } catch {
                notice = (AppError.describe(error), .danger)
            }
        }
    }
}

/// 기기 보관함 암구문 바꾸기 (웹 장부의 '비밀번호 바꾸기'와 같은 동작). 퇴사자처럼 예전 암구문을 아는 사람이 있을 때 쓴다.
struct PassphraseChangeView: View {
    @Environment(VaultSession.self) private var vault
    @State private var current = ""
    @State private var next = ""
    @State private var confirmation = ""
    @State private var pending = false
    @State private var error: String?
    @State private var done = false

    var body: some View {
        Form {
            Section {
                SecureField("지금 암구문", text: $current).accessibilityIdentifier("passphrase.current")
                SecureField("새 암구문 (16자 이상)", text: $next).accessibilityIdentifier("passphrase.next")
                SecureField("새 암구문 다시 입력", text: $confirmation).accessibilityIdentifier("passphrase.confirm")
            } footer: {
                Text("이 기기의 보관함을 새 암구문으로 다시 잠그고, 예전 암구문으로 열리던 사본은 지웁니다. 이미 만든 백업 파일과 다른 기기의 보관함은 바뀌지 않습니다. Face ID 열기는 다시 켜야 합니다.")
            }
            if let error { Section { NoticeBox(text: error, tone: .danger) }.listRowBackground(Color.clear) }
            if done {
                Section {
                    NoticeBox(text: "암구문을 바꿨습니다. 설정에서 새 암호화 백업 파일을 만들고, 예전 백업 파일은 지워 주세요.", tone: .ok)
                        .accessibilityIdentifier("passphrase.done")
                }.listRowBackground(Color.clear)
            }
            Section {
                Button(action: submit) {
                    if pending { ProgressView() } else { Text("새 암구문으로 바꾸기") }
                }
                .disabled(pending || current.isEmpty || next.isEmpty || confirmation.isEmpty)
                .accessibilityIdentifier("passphrase.submit")
            }
        }
        .scrollContentBackground(.hidden)
        .moarcScreen()
        .navigationTitle("암구문 바꾸기")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func submit() {
        guard next == confirmation else { error = "새 암구문 두 개가 일치하지 않습니다."; return }
        let (old, new) = (current, next)
        current = ""; next = ""; confirmation = ""
        pending = true
        error = nil
        done = false
        Task {
            defer { pending = false }
            do {
                try await vault.changePassphrase(current: old, next: new)
                done = true
            } catch {
                self.error = AppError.describe(error)
            }
        }
    }
}
