# LockerReserve mobile

Expo Router and TypeScript customer MVP for iOS and Android. The app starts in demo mode. Connected mode searches the customer API and offers native checkout for the configured test locker. No store registration, signing credentials, administrator login or Stripe keys are needed for the Expo Go flow.

The welcome screen’s **Log in** button temporarily opens the University of Ottawa demo explorer directly. It creates no authenticated session. Account creation is disabled. Saved lockers are local to this installation and separate from reservation previews.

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
| GET /public/lockers/availability | Sends ISO startTime and endTime. Negotiates v2, then uses the inventory the server authorizes. Searches by building or locker code. Supports disconnected, timeout, empty and access-denied states. |
| POST /public/reservations/hold; GET /public/reservations/recovery and /:id; POST /:id/cancel | The native app writes the ownership proof and creation UUID to SecureStore before creating a hold. Recovery preserves the original expiry. |
| POST /public/payments/create-intent | The native checkout footer opens Stripe PaymentSheet on staging with a test publishable key. An authenticated reservation read establishes payment status. |
| GET /v1/customer/reservations/:id/access and customer unlock requests | My Locker verifies readiness and recovers command outcomes with GET. Staging submission requires an eligible paid reservation and an explicitly supervised API pilot for the enrolled physical locker. Standard staging stays read-only. |

The app keeps live receipts in SecureStore and retrieves their server state individually. It keeps demo reservations in AsyncStorage.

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


In a development build, opening My Locker records first artwork load, owned receipt and completed access checks in milliseconds. Only phase names and durations are logged. Compare a cold deep link against navigation from a verified reservation card. Check the refresh label, anchored countdown and disabled control while a lookup is pending.
