import CoreImage.CIFilterBuiltins
import SwiftUI

/// 인증 앱(TOTP) 등록·확인. app/mfa/mfa-form.tsx 와 같은 흐름이다.
struct MfaView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var factorId: String?
    @State private var enrollment: TOTPEnrollment?
    @State private var code = ""
    @State private var pending = false
    @State private var notice: String?
    @State private var copied = false
    @FocusState private var codeFocused: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("추가 인증").font(.largeTitle.weight(.bold)).foregroundStyle(Color.moarcInk)
                    HelpDisclosure(text: "모든 계정은 인증 앱의 일회용 번호로 본인 확인을 완료해야 합니다.")
                        .font(.subheadline).foregroundStyle(Color.moarcMuted)
                }
                .padding(.top, 24)

                if factorId == nil {
                    Button(action: prepare) {
                        if pending { ProgressView().tint(.moarcAccentForeground) } else { Text("인증 시작") }
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(pending)
                    .accessibilityIdentifier("mfa.start")
                } else {
                    if let enrollment { enrollmentCard(enrollment) }
                    SectionCard(title: "6자리 인증번호") {
                        TextField("6자리 숫자", text: $code)
                            .textContentType(.oneTimeCode)
                            .keyboardType(.numberPad)
                            .font(.title2.monospacedDigit())
                            .focused($codeFocused)
                            .onChange(of: code) { _, value in
                                let digits = String(value.filter(\.isASCIIDigit).prefix(6))
                                if digits != value { code = digits }
                            }
                            .fieldStyle()
                            .accessibilityIdentifier("mfa.code")
                        Button(action: verify) {
                            if pending { ProgressView().tint(.moarcAccentForeground) } else { Text("확인") }
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(pending || code.count != 6)
                        .accessibilityIdentifier("mfa.verify")
                    }
                }

                if let notice { NoticeBox(text: notice, tone: .danger) }

                HelpDisclosure(text: "인증 수단을 잃어버렸다면 운영자에게 계정 복구를 요청하세요. 기존 인증을 우회하는 자동 복구는 제공하지 않습니다.")
                    .font(.footnote).foregroundStyle(Color.moarcMuted)

                Button("로그아웃") { Task { await model.signOut() } }
                    .buttonStyle(SecondaryButtonStyle())
            }
            .padding(20)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .moarcScreen()
    }

    @ViewBuilder private func enrollmentCard(_ enrollment: TOTPEnrollment) -> some View {
        SectionCard(title: "인증 앱에 계정 추가", subtitle: "다른 기기의 인증 앱으로 QR 코드를 스캔하거나 설정 키를 입력하세요.") {
            if let image = QRCode.image(for: enrollment.uri) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 184, height: 184)
                    .padding(8)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
                    .frame(maxWidth: .infinity)
                    .accessibilityLabel("인증 앱 등록용 QR 코드")
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("인증 설정 키").font(.footnote).foregroundStyle(Color.moarcMuted)
                Text(enrollment.secret)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
                    .foregroundStyle(Color.moarcInk)
                HStack {
                    Button(copied ? "복사됨" : "설정 키 복사") {
                        // 설정 키는 1분 뒤 클립보드에서 사라지게 하고 다른 기기로 동기화하지 않는다.
                        UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: enrollment.secret]],
                                                      options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)])
                        copied = true
                    }
                    Spacer()
                    if let url = URL(string: enrollment.uri) {
                        Button("이 기기의 암호 앱에 추가") { openURL(url) }
                    }
                }
                .font(.footnote.weight(.semibold))
            }
            .padding(12)
            .background(Color.moarcSurfaceRaised, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private func prepare() {
        guard let auth = model.auth, let sessions = model.sessions else { return }
        pending = true
        notice = nil
        Task {
            defer { pending = false }
            do {
                let session = try await sessions.validSession()
                let user = try await auth.user(accessToken: session.accessToken)
                if let verified = user.factors?.first(where: \.isVerifiedTOTP) {
                    factorId = verified.id
                    codeFocused = true
                    return
                }
                // 이 세션의 미완료 등록만 정리한다. 검증된 인증 수단은 지우지 않는다.
                for factor in user.factors ?? [] where factor.factorType == "totp" && factor.status == "unverified" {
                    try await auth.unenroll(factorId: factor.id, accessToken: session.accessToken)
                }
                let enrolled = try await auth.enrollTOTP(accessToken: session.accessToken, friendlyName: "\(BrandIdentity.name) 인증 앱")
                enrollment = enrolled
                factorId = enrolled.factorId
            } catch {
                notice = "인증 수단을 준비하지 못했습니다. 다시 시도해 주세요."
            }
        }
    }

    private func verify() {
        guard let factorId, code.count == 6, let auth = model.auth, let sessions = model.sessions else { return }
        pending = true
        notice = nil
        Task {
            defer { pending = false }
            do {
                let session = try await sessions.validSession()
                let upgraded = try await auth.challengeAndVerify(factorId: factorId, code: code, accessToken: session.accessToken)
                enrollment = nil
                code = ""
                await model.completeMfa(with: upgraded)
            } catch {
                notice = "인증번호가 올바르지 않거나 만료되었습니다."
                code = ""
            }
        }
    }
}

enum QRCode {
    static func image(for text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)),
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: image)
    }
}

extension Character {
    var isASCIIDigit: Bool { ("0"..."9").contains(self) }
}
