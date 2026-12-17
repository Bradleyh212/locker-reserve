import ExpoModulesCore
import UIKit

// A wake-up can arrive before React mounts. Keep at most one short-lived
// request in the app process. Never persist auth, receipts or a command.
private let reviewNotification = Notification.Name("LockerReserveReviewRequested")

@MainActor
public enum LockerShortcutRequest {
  private static var deadline: ContinuousClock.Instant?

  public static func begin() {
    deadline = .now + .seconds(60)
    NotificationCenter.default.post(name: reviewNotification, object: nil)
  }

  static func take() -> Double {
    guard let deadline, UIApplication.shared.applicationState == .active else { return 0 }
    self.deadline = nil
    let remaining = ContinuousClock.now.duration(to: deadline).components
    return max(0, Double(remaining.seconds) * 1000 + Double(remaining.attoseconds) / 1e15)
  }

  static func cancel() { deadline = nil }
}

public final class LockerShortcutModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("LockerShortcut")
    Events("onReview")
    OnCreate { [weak self] in
      self?.observer = NotificationCenter.default.addObserver(
        forName: reviewNotification, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onReview")
      }
    }
    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
    }
    OnAppEntersBackground {
      Task { @MainActor in LockerShortcutRequest.cancel() }
    }
    AsyncFunction("take") { () -> Double in
      MainActor.assumeIsolated { LockerShortcutRequest.take() }
    }.runOnQueue(.main)
  }
}
