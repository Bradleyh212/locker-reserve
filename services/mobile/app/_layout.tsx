import { useLockerShortcut } from "../src/locker-shortcut";
import { useRestoreOwnerSession } from "../src/owner-session";
import { useStripeReturn } from "../src/payment-sheet";
import { Stack } from "expo-router";
import { Provider } from "../src/session";
import { SavedProvider } from "../src/saved";
import { DrawerHost } from "../src/explorer-menu";
import { VisualPreferences, useVisualPreferences } from "../src/glass";

function NavigationStack() {
  const { reduceMotion } = useVisualPreferences();
  return (
    <DrawerHost>
      <Stack
        screenOptions={{
          headerShown: false,
          orientation: "portrait_up",
          gestureEnabled: true,
          fullScreenGestureEnabled: false,
          animation: reduceMotion ? "none" : "fade",
          animationDuration: 160,
        }}
      >
      </Stack>
    </DrawerHost>
  );
}
export default function Layout() {
  useStripeReturn();
  useRestoreOwnerSession();
  useLockerShortcut();
  return (
    <Provider>
      <SavedProvider>
        <VisualPreferences>
          <NavigationStack />
        </VisualPreferences>
      </SavedProvider>
    </Provider>
  );
}
