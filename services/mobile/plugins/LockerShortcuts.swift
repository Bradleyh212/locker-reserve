import AppIntents
import LocalAuthentication
internal import LockerShortcut

struct UnlockMyLockerIntent: AppIntent {
  static let title: LocalizedStringResource = "Unlock My Locker"
  static let description = IntentDescription("Review and confirm a locker unlock request in LockerReserve.")
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

  @available(iOS 26.0, *)
  static let supportedModes: IntentModes = .foreground(.immediate)
  static let openAppWhenRun = true

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    // The intent policy alone only prompts when the device is locked.
    let context = LAContext()
    defer { context.invalidate() }
    guard try await context.evaluatePolicy(.deviceOwnerAuthentication,
      localizedReason: "Review a locker unlock request in LockerReserve.") else {
      throw CancellationError()
    }
    try Task.checkCancellation()
    LockerShortcutRequest.begin()
    return .result(dialog: "Continue in LockerReserve to check access and confirm. No unlock request sent.")
  }
}

struct LockerShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: UnlockMyLockerIntent(),
      phrases: ["Unlock my locker with \(.applicationName)"],
      shortTitle: "Unlock My Locker",
      systemImageName: "lock.open"
    )
  }
}
