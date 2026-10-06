import Foundation
import SwiftUI

/// 운영자가 올린 서비스 공지(웹 components/service-notice.tsx 와 같은 값). DB 의 platform_notice() 가 돌려주는 한 줄뿐이다.
struct ServiceNotice: Equatable, Sendable {
    enum Kind: String, Sendable { case info, warning }

    let id: Int
    let message: String
    let kind: Kind

    var label: String { kind == .warning ? "점검·장애 안내" : "서비스 공지" }

    /// 서버 응답(JSON 객체 또는 null)을 검사한다. 모양이 다르면 공지가 없는 것으로 본다(웹 readNotice 와 같은 규칙).
    static func parse(_ data: Data) -> ServiceNotice? {
        guard let object = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as? [String: Any],
              let id = object["id"] as? Int, id > 0,
              let message = object["message"] as? String,
              (1...200).contains(message.count),
              message.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }),
              let kind = (object["tone"] as? String).flatMap(Kind.init(rawValue:)) else { return nil }
        return ServiceNotice(id: id, message: message, kind: kind)
    }

    /// 닫은 공지는 앱을 다시 켤 때까지 다시 띄우지 않는다. 새 공지(다른 id)는 다시 보인다.
    static func visible(_ notice: ServiceNotice?, dismissedID: Int?) -> ServiceNotice? {
        guard let notice, notice.id != dismissedID else { return nil }
        return notice
    }
}

/// 화면 맨 위 한 줄 띠. 점검·장애 안내는 노란색, 일반 공지는 초록색. 글자는 Text 로만 그린다.
struct ServiceNoticeBanner: View {
    let notice: ServiceNotice
    let onClose: () -> Void

    private var tone: Tone { notice.kind == .warning ? .warn : .accent }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(notice.label)
                .font(.caption.weight(.bold))
                .foregroundStyle(tone.foreground)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Color.moarcSurface, in: Capsule())
            Text(notice.message)
                .font(.subheadline)
                .foregroundStyle(Color.moarcInk)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.moarcMuted)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("공지 닫기")
            .padding(.vertical, -12)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(tone.background)
        .overlay(alignment: .bottom) { Rectangle().fill(tone.foreground.opacity(0.25)).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("service-notice")
    }
}
