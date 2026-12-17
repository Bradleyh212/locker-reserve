# Siri unlock review on iPhone

## Setup

Use a signed [standalone iPhone Release build](../../services/mobile/README.md#standalone-iphone-release-build) with Siri enabled in English, a device passcode and a trusted mobile API. Launch LockerReserve once. Restore the normal customer reservation on this iPhone. For persistent owner access, complete [owner enrollment](../security/persistent-owner-access.md) first.

Say **“Siri, unlock my locker with LockerReserve.”** Authenticate on the iPhone, check the locker and reservation window in **My Locker**, then tap **Confirm unlock**. Cancel to leave without sending. The review lasts at most 60 seconds after authentication. The phone must remain in the foreground. Siri only starts the review. Check the app for the actual command status.

For **“Siri, unlock my locker”**, create a personal shortcut on the iPhone.

1. Open **Shortcuts**, tap **+**, search actions for **LockerReserve**, then choose **Unlock My Locker**.
2. Keep that single action. Rename the shortcut **Unlock my locker** and save it. Resolve any duplicate shortcut name.
3. Say **“Siri, unlock my locker.”** Both phrases use the same device authentication and confirmation. Avoid URL actions, saved credentials and retry loops.

## Implementation and build checks

The Expo plugin copies the tracked Swift source into the app target and sets the Face ID purpose. The iOS-only Expo module holds one expiring, in-process notification for cold or warm launch. No intent parameter, credential, URL, background command, app group or shared Keychain is needed. Regenerate iOS from a fresh checkout after native changes. Expo Go cannot install the action.

The foreground flow restores the normal owner session, recovers current and archived receipts and requires one verified active paid reservation. It ignores route-supplied locker and reservation IDs. The existing digital key checks the receipt, fresh server READY, payment, owner session continuity, command history, door, output and cooldown. Its single POST path persists the request UUID and checks validity again before sending. Server enforcement is unchanged. A later READY never triggers a POST. A timeout after dispatch leaves the saved request for read-only recovery.

Run the mobile checks and the unsigned build on a Mac with Xcode 27.3, Node 24 and CocoaPods in a disposable checkout.

```sh
cd services/mobile
npm ci
npm run typecheck
npm run lint
npm test
npx --no-install expo export --platform android
npx --no-install expo prebuild --platform ios --no-install
(cd ios && pod install)
xcodebuild -workspace ios/LockerReserve.xcworkspace -scheme LockerReserve \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath .expo/siri CODE_SIGNING_ALLOWED=NO build
app=.expo/siri/Build/Products/Release-iphoneos/LockerReserve.app
test -s "$app/main.jsbundle"
grep -F 'UnlockMyLockerIntent' "$app/Metadata.appintents/extract.actionsdata"
grep -F 'Unlock my locker with' "$app/Metadata.appintents/root.ssu.yaml"
plutil -extract NSFaceIDUsageDescription raw "$app/Info.plist"
```

## Physical iPhone acceptance checklist · iOS 27.3

Record the build SHA, iOS version, network, observed UI and sanitized request counts. Leave hardware disconnected. Use an isolated, authorized test environment with a simulated controller for command cases. Never send an unlock to a live locker during this checklist. Keep the 12 V solenoid supply disconnected for any separate firmware bench work.

- [ ] Install the signed Release build, quit Metro and open Shortcuts. Confirm exactly one LockerReserve **Unlock My Locker** action. Verify the full phrase and personal shortcut from terminated, background and foreground states.
- [ ] Try locked and already-unlocked phones. Confirm local authentication is required even when unlocked. Test failed biometrics, passcode fallback, cancellation and unavailable authentication. Failure must produce zero unlock POSTs.
- [ ] On Wi-Fi and cellular, verify owner restoration after a cold start, renewal, and an active archived reservation alongside an upcoming booking. Confirm the correct locker and time. Allow no automatic submission.
- [ ] Test offline, missing or damaged receipts, multiple active reservations, unpaid, expired and future reservations, revoked owner access and logout with the normal pilot disabled. No unlock may be sent without fresh server authorization.
- [ ] Try a fabricated review link, dismiss with Back or Cancel, lock or background the phone, wait 60 seconds and reopen. Old reviews must never send. A second invocation requires another authentication and confirmation.
- [ ] Simulate open or stale door, active or stale output, expired authorization, pending delivery, unreviewed unknown outcome and cooldown. Check that confirmation stays blocked. Verify the cooldown ending alone sends nothing.
- [ ] With simulated READY, use VoiceOver and double-tap confirmation. Verify exactly one unlock POST. Revoke or expire access during the durable key write and verify no dispatch. Never infer door opening from acceptance or pulse completion.
- [ ] Drop the POST response, relaunch the app and verify GET-only recovery using the same saved request. Check unconfirmed, unknown, rejected, failed and expired states. Review of an unknown command must leave its outcome unknown. No automatic retries or success announcement.
- [ ] Check ordinary My Locker slider and accessible confirmation, Stripe return navigation, Android and web. Verify no Siri action or native-module requirement on non-iOS platforms.
