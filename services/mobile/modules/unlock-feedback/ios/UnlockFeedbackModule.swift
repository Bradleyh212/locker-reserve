import ExpoModulesCore
import UIKit

public class UnlockFeedbackModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LockerUnlockFeedback")
    AsyncFunction("completed") {
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }.runOnQueue(.main)
  }
}
