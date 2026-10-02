import SwiftUI
import UIKit

/// 창 전체의 터치를 관찰만 하는 제스처 인식기. 다른 제스처나 버튼 동작을 막지 않는다.
/// 웹 SessionGuard 의 pointerdown·keydown·scroll 활동 신호에 해당한다.
struct ActivityMonitor: UIViewRepresentable {
    let onActivity: @MainActor () -> Void

    func makeUIView(context: Context) -> InstallerView {
        InstallerView(onActivity: onActivity)
    }

    func updateUIView(_ uiView: InstallerView, context: Context) {}

    final class InstallerView: UIView {
        private let onActivity: @MainActor () -> Void
        private weak var installedWindow: UIWindow?
        private var recognizer: ObservingRecognizer?

        init(onActivity: @escaping @MainActor () -> Void) {
            self.onActivity = onActivity
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            // 화면에서 빠지면 창에 붙인 인식기도 떼어 낸다(로그인·로그아웃 반복 시 누적 방지).
            guard let window else {
                if let recognizer { installedWindow?.removeGestureRecognizer(recognizer) }
                recognizer = nil
                installedWindow = nil
                return
            }
            guard window !== installedWindow else { return }
            if let recognizer { installedWindow?.removeGestureRecognizer(recognizer) }
            let recognizer = ObservingRecognizer(onActivity: onActivity)
            window.addGestureRecognizer(recognizer)
            self.recognizer = recognizer
            installedWindow = window
        }
    }

    final class ObservingRecognizer: UIGestureRecognizer, UIGestureRecognizerDelegate {
        private let onActivity: @MainActor () -> Void

        init(onActivity: @escaping @MainActor () -> Void) {
            self.onActivity = onActivity
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
            delegate = self
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            onActivity()
            // 인식 실패로 끝내 다른 제스처에 영향을 주지 않는다.
            state = .failed
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool { true }
    }
}
