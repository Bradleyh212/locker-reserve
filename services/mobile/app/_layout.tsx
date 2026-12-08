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
          animation: reduceMotion ? "none" : "fade",
          animationDuration: 160,
        }}
      />
    </DrawerHost>
  );
}
export default function Layout() {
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
