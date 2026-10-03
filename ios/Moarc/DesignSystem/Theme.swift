import SwiftUI

/// 공개 브랜드 정의 (lib/brand.ts 와 같은 값). 저장 키·내보내기 형식의 기존 식별자는 바꾸지 않는다.
enum BrandIdentity {
    static let name = "모아크"
    static let englishName = "MOARC"
    static let description = "기업 거래 플랫폼"
    static let tagline = "거래부터 증빙까지, 한 흐름으로."
}

extension Color {
    static let moarcAccent = Color("AccentColor")
    static let moarcAccentSoft = Color("AccentSoft")
    static let moarcAccentForeground = Color("AccentForeground")
    static let moarcBackground = Color("Background")
    static let moarcSurface = Color("Surface")
    static let moarcSurfaceRaised = Color("SurfaceRaised")
    static let moarcSurfaceMuted = Color("SurfaceMuted")
    static let moarcInk = Color("Ink")
    static let moarcMuted = Color("Muted")
    static let moarcLine = Color("Line")
    static let moarcLineStrong = Color("LineStrong")
    static let moarcOk = Color("Ok")
    static let moarcOkSoft = Color("OkSoft")
    static let moarcWarn = Color("Warn")
    static let moarcWarnSoft = Color("WarnSoft")
    static let moarcDanger = Color("Danger")
    static let moarcDangerSoft = Color("DangerSoft")
    static let brandInk = Color("BrandInk")
    static let brandTeal = Color("BrandTeal")
}

enum Tone: Sendable {
    case accent, ok, warn, danger, neutral

    var foreground: Color {
        switch self {
        case .accent: .moarcAccent
        case .ok: .moarcOk
        case .warn: .moarcWarn
        case .danger: .moarcDanger
        case .neutral: .moarcMuted
        }
    }

    var background: Color {
        switch self {
        case .accent: .moarcAccentSoft
        case .ok: .moarcOkSoft
        case .warn: .moarcWarnSoft
        case .danger: .moarcDangerSoft
        case .neutral: .moarcSurfaceMuted
        }
    }
}

extension Confirmation {
    var tone: Tone {
        switch self {
        case .pending: .warn
        case .confirmed: .ok
        case .disputed: .danger
        }
    }
}

// MARK: - 공통 구성요소

struct StatusBadge: View {
    let text: String
    let tone: Tone

    var body: some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(tone.foreground)
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .background(tone.background, in: Capsule())
            .accessibilityLabel(text)
    }
}

/// 안내·오류 상자
struct NoticeBox: View {
    let text: String
    var tone: Tone = .neutral
    var title: String?

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon)
                .foregroundStyle(tone.foreground)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                if let title { Text(title).font(.headline).foregroundStyle(Color.moarcInk) }
                Text(text).font(.subheadline).foregroundStyle(tone == .neutral ? Color.moarcMuted : Color.moarcInk)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(tone.background, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var icon: String {
        switch tone {
        case .danger: "exclamationmark.triangle.fill"
        case .warn: "exclamationmark.circle.fill"
        case .ok: "checkmark.circle.fill"
        case .accent, .neutral: "info.circle.fill"
        }
    }
}

/// 카드 형태의 구획. 부제(설명)는 제목 옆 ⓘ 를 눌렀을 때만 펼친다.
struct SectionCard<Content: View>: View {
    var title: String?
    var subtitle: String?
    @ViewBuilder var content: Content
    @State private var showsHelp = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if title != nil || subtitle != nil {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        if let title { Text(title).font(.title3.weight(.bold)).foregroundStyle(Color.moarcInk) }
                        if subtitle != nil {
                            Button { withAnimation(.easeOut(duration: 0.15)) { showsHelp.toggle() } } label: {
                                Image(systemName: showsHelp ? "xmark.circle" : "questionmark.circle")
                                    .font(.body)
                                    .foregroundStyle(showsHelp ? Color.moarcAccent : Color.moarcMuted)
                                    .frame(minWidth: 44, minHeight: 32)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("\(title ?? "") 설명 \(showsHelp ? "닫기" : "보기")")
                        }
                    }
                    if showsHelp, let subtitle {
                        Text(subtitle).font(.subheadline).foregroundStyle(Color.moarcMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            content
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.moarcSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.moarcLine, lineWidth: 1))
    }
}

/// 부가 설명은 미리 펼치지 않는다. '설명 보기'를 눌렀을 때만 보인다.
struct HelpDisclosure: View {
    let text: String
    var label = "설명 보기"
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                Label(open ? "설명 닫기" : label, systemImage: open ? "xmark.circle" : "questionmark.circle")
                    .font(.subheadline)
                    .frame(minHeight: 32, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(open ? Color.moarcAccent : Color.moarcMuted)
            if open {
                Text(text).font(.footnote).foregroundStyle(Color.moarcMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: 54)
            .foregroundStyle(Color.moarcAccentForeground)
            .background(Color.moarcAccent.opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.45),
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    var tone: Tone = .neutral

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(tone == .neutral ? Color.moarcInk : tone.foreground)
            .background(Color.moarcSurface.opacity(configuration.isPressed ? 0.7 : 1),
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Color.moarcLineStrong, lineWidth: 1))
    }
}

/// 금액: 고정폭 숫자
struct AmountText: View {
    let amount: String
    var font: Font = .body.weight(.semibold)

    var body: some View {
        Text(Money.format(amount))
            .font(font)
            .monospacedDigit()
            .foregroundStyle(Color.moarcInk)
    }
}

/// 브랜드 심볼 + 이름
struct BrandHeader: View {
    var size: CGFloat = 72

    var body: some View {
        VStack(spacing: 12) {
            Image("BrandMark")
                .resizable()
                .interpolation(.high)
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous).stroke(Color.moarcLine, lineWidth: 1))
                .accessibilityHidden(true)
            VStack(spacing: 4) {
                Text(BrandIdentity.name).font(.title2.weight(.bold)).foregroundStyle(Color.moarcInk)
                Text(BrandIdentity.tagline).font(.subheadline).foregroundStyle(Color.moarcMuted)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(BrandIdentity.name), \(BrandIdentity.tagline)")
    }
}

/// 로컬 시험 환경 표시 (운영 빌드에는 나타나지 않음)
struct EnvironmentRibbon: View {
    let environment: AppEnvironment?
    var mfaBypassed = false

    var body: some View {
        #if DEBUG
        if let environment, environment.kind != .production {
            Text(label(environment))
                .font(.caption.weight(.semibold))
                .foregroundStyle(Color.moarcWarn)
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .background(Color.moarcWarnSoft, in: Capsule())
        }
        #endif
    }

    private func label(_ environment: AppEnvironment) -> String {
        let base = environment.kind == .localStack ? "로컬 iOS 스택" : "로컬 테스트 서버"
        return mfaBypassed ? "\(base) · 추가 인증 생략" : base
    }
}

extension View {
    /// 화면 공통 배경
    func moarcScreen() -> some View {
        background(Color.moarcBackground.ignoresSafeArea())
    }
}
