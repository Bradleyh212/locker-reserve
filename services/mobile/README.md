# LockerReserve mobile

Expo Router and TypeScript customer MVP for iOS and Android. The app starts in demo mode. Connected mode searches the customer API and offers native checkout for the configured test locker. No store registration, signing credentials, administrator login or Stripe keys are needed for the Expo Go flow.

The welcome screen’s **Log in** button temporarily opens the University of Ottawa demo explorer directly. It creates no authenticated session. Account creation is disabled. Saved lockers are local to this installation and separate from reservation previews.

## Siri on iPhone

In a signed native build say **“Siri, unlock my locker with LockerReserve.”** Authenticate locally and tap **Confirm unlock** in My Locker. For **“Siri, unlock my locker”**, save the LockerReserve **Unlock My Locker** action as a personal shortcut named **Unlock my locker**. See [setup, build verification and iOS 27.3 acceptance](../../docs/testing/siri-unlock.md).

## Run on a phone

Use Node 24 LTS (24.3 or newer) and npm. From the repository checkout containing this branch:

```sh
cd services/mobile
npm ci
npm start
```

Install **Expo Go compatible with SDK 58** on your iPhone or Android phone. Connect the phone and Mac to the same trusted Wi-Fi network. Scan the Metro QR code with Camera on iPhone or the QR scanner in Expo Go on Android. Allow local network access when prompted. Keep Metro running. If the phone cannot reach the Mac, check local network permissions and Wi-Fi client isolation. Match the Expo Go SDK before troubleshooting the API. An iOS Simulator or Android emulator is optional; use the corresponding Metro shortcut with the simulator tools already installed. [Expo development setup](https://docs.expo.dev/get-started/set-up-your-environment/)

Tap **Explore campus → Browse lockers**. Change the date, start time or duration. Choose a locker, review the illustrative CAD price and confirm the payment preview. **Saved** shows previews on this device after restart. Overlapping previews remove the same locker from demo availability. The campus diagram, sample inventory and rate are illustrative. There is no customer account or physical unlock action.

## Connected availability

Set `EXPO_PUBLIC_API_BASE_URL` before starting Metro. For example, from an already allowlisted network using the existing staging web proxy:

```sh
EXPO_PUBLIC_API_BASE_URL=https://staging.lockerreserve.com/api npm start -- --clear
```

Choose **Settings → Connected API → Discover**. Only the device network used for the API needs the existing access permission. A denial is shown explicitly. Never put a secret in an EXPO_PUBLIC variable. For local phone testing use an already-trusted HTTPS customer API reachable from the phone. Loopback HTTP is supported for same-host web development. A phone’s localhost addresses the phone itself.

| Customer contract | Mobile behavior |
|---|---|
| GET /public/lockers/discovery | iOS requests discovery v2 independently of the reservation window. The private pin requires a matching authorized locker and a positive grant lifetime. Older API responses without a lifetime cannot show the pin. Coordinates stay in memory and are cleared on background, expiry or denial. |
| GET /public/lockers/availability | Sends ISO startTime and endTime. Negotiates v2, then uses the inventory the server authorizes. Searches by building or locker code. Supports disconnected, timeout, empty and access-denied states. |
| POST /public/reservations/hold; GET /public/reservations/recovery and /:id; POST /:id/cancel | The native app writes the ownership proof and creation UUID to SecureStore before creating a hold. Recovery preserves the original expiry. |
| POST /public/payments/create-intent | The native checkout footer opens Stripe PaymentSheet on staging with a test publishable key. An authenticated reservation read establishes payment status. |
| GET /v1/customer/reservations/:id/access and customer unlock requests | My Locker verifies readiness and recovers command outcomes with GET. An acknowledged unknown outcome stays unknown. A new request requires fresh READY authorization and a new gesture or explicit confirmation. Staging submission requires an eligible paid reservation and an enabled owner policy or an explicitly supervised pilot for the enrolled physical locker. |

The app keeps live receipts in SecureStore and retrieves their server state individually. It keeps demo reservations in AsyncStorage.

## Standalone iPhone Release build

Use a fresh checkout, Node 24.22.2, npm 11.19.1, Xcode 27.2 and CocoaPods 1.17.0. Use the same Xcode and CocoaPods versions on repeat builds. The native build requires access to the CocoaPods CDN and the pinned React Native/Hermes artifacts. If Hermes builds from source, install CMake as well.

Set these values in the ignored `services/mobile/.env.local` after the dedicated HTTPS host passes operator review. Use the existing staging Stripe **test publishable** key from the matching Stripe account. Enter the enrollment credential in the app after installation.

```dotenv
EXPO_PUBLIC_API_BASE_URL=https://mobile.lockerreserve.com
EXPO_PUBLIC_TEST_LOCKER_ID=518cf2f3-c0db-46b0-8138-f579f76aac3c
EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_REPLACE_WITH_STAGING_TEST_KEY
```

```sh
cd services/mobile
npm ci
npx --no-install expo prebuild --platform ios --no-install
(cd ios && pod install --repo-update)
open ios/LockerReserve.xcworkspace
```

1. In Xcode sign in to the Apple Account. Select target **LockerReserve → Signing & Capabilities**, enable **Automatically manage signing**, and select the team authorized for `com.desmornes.lockerreserve`. Keep the same team and bundle ID across upgrades to retain Keychain access. Register and pair the iPhone, trust the computer and enable **Developer Mode** as prompted.
2. In **Product → Scheme → Edit Scheme → Run**, set **Build Configuration** to **Release**. Select the physical iPhone and run once from Xcode to install the app. For a command-line build after signing is configured, run:

   ```sh
   xcodebuild -workspace ios/LockerReserve.xcworkspace -scheme LockerReserve \
     -configuration Release -destination 'generic/platform=iOS' \
     -derivedDataPath .expo/release -allowProvisioningUpdates build
   find .expo/release/Build/Products/Release-iphoneos -name main.jsbundle
   ```

   The generated React Native bundle phase embeds the JavaScript and assets in Release. Keep the resolved `Podfile.lock`, tool versions and public build settings with the release record. On a clean reproduction, restore the saved lock after prebuild and run `pod install --deployment`.
3. Quit all Metro processes, unplug the Mac and relaunch the app. Verify trusted HTTPS on Wi-Fi and cellular, owner sign-in and restart restoration, L-001 in Map and List, Stripe PaymentSheet and pre-existing reservation recovery. Test a connection outage and a revoked owner session. Use the [physical acceptance checklist](../../docs/testing/persistent-owner-access.md#physical-acceptance-checklist) before any physical trial.
4. With a Personal Team, the personal-device provisioning profile expires after seven days. Rebuild and reinstall on the same team and bundle ID to renew it. For a paid Developer Program team, use a development or Ad Hoc profile for the registered iPhone and renew according to the installed profile's expiration, or distribute through TestFlight, where a build lasts up to 90 days. App signing expiry is independent of the durable owner enrollment.
   [Expo release build guide](https://docs.expo.dev/guides/local-app-production/) · [Apple account and Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account/) · [Ad Hoc profiles](https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile/) · [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)

Owner access restores from device-only Keychain when it can contact the server. Access tokens expire after 15 minutes and renew automatically using the saved device enrollment. After logout or remote revocation, sign in again if the account remains enabled. Reservation receipts retain the same storage namespace when moving from the old staging URL to the dedicated HTTPS host.

## Native test payments on iPhone

Set these values in `services/mobile/.env.local` and restart Metro. Use the publishable key from the same Stripe test account as the existing staging API. Use only a Stripe publishable key in the mobile environment. Request a short-lived prototype invite from the staging operator and enter it in **Settings → Staging prototype → Use invite**. It is held in memory for the app session. Existing bookings still recover from their stored receipt after the invite expires.

```dotenv
EXPO_PUBLIC_API_BASE_URL=https://staging.lockerreserve.com/api
EXPO_PUBLIC_TEST_LOCKER_ID=518cf2f3-c0db-46b0-8138-f579f76aac3c
EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_REPLACE_WITH_STAGING_TEST_KEY
```

For a fresh checkout use Node 24, Xcode 27.2 and CocoaPods 1.17.0. Install the locked npm dependencies before generating iOS. The committed Stripe plugin sets `disableSPM: true` and the `lockerreserve` URL scheme is in app.json. Run prebuild on a fresh checkout to preserve local signing changes in an existing project. The iOS directory is generated. A clean pod resolution requires access to the CocoaPods CDN and React Native/Hermes artifacts. The repository pins the npm lockfile and does not track a native Podfile.lock, so transitive pod versions can change; retain the resolved lock with the release build record.

```sh
cd services/mobile
npm ci
npx --no-install expo prebuild --platform ios --no-install
grep -Fq '$StripeDisableSPM = true' ios/Podfile
(cd ios && pod install --repo-update)
open ios/LockerReserve.xcworkspace
npx expo start --dev-client --clear
```

Select the **LockerReserve** scheme and your connected iPhone in Xcode, then press **⌘R**. This build uses `lockerreserve://stripe-redirect` as its PaymentSheet return URL. Apple Pay and Google Pay are outside this checkout configuration.

For an isolated simulator digital-key fixture, use a trusted HTTPS API at `https://localhost:3443`, set `EXPO_PUBLIC_TEST_LOCKER_ID` to the fixture locker UUID and omit the Stripe key. Use a native development build, an API with simulated hardware, and a server-verified fixture reservation. On standard staging the server keeps customer unlocking disabled. See the [supervised bench procedure](../../docs/embedded/customer-unlock.md) for pilot acceptance.

## Verify

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
npm run export
```

The browser suite starts its own loopback Expo server on port 8193, intercepts connected availability and blocks external requests. It exercises checkout, persistence, date selection, conflict filtering, API errors, and navigation guards. Export builds Metro bundles for iOS, Android and web into the ignored dist directory. A physical-device smoke test should cover safe areas, text scaling, VoiceOver/TalkBack, Wi-Fi interruption and restarting the app.

The campus photo is extracted from the existing repository Figma prototype, and the map is an illustrative schematic. Confirm distribution rights for the photo before a public release. Native Stripe test-mode acceptance, isolated simulator unlock acceptance and store signing remain pending.


In a development build, opening My Locker records first artwork load, owned receipt and completed access checks in milliseconds. Only phase names and durations are logged. Compare a cold deep link against navigation from a verified reservation card. Check stable content during routine refresh, the anchored countdown and the disabled control when access cannot be verified.
