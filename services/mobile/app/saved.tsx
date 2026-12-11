import { lockerDisplayCode } from "../src/model";
import { router } from "expo-router";
import { ArrowRight, Bookmark } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { useSaved } from "../src/saved";
import { useSession } from "../src/session";
import { LockerLogo } from "../src/locker-logo";
import { Button, Copy, Heading, Page, c, s } from "../src/ui";

export default function SavedLockers() {
  const { items, ready, error, busy, retry, toggle } = useSaved();
  const { mode, openDiscovery, liveAvailability } = useSession();
  const visible = items.filter((item) => item.mode === mode).map(({ locker }) =>
    mode === "live" ? liveAvailability.rows.find((current) => current.id === locker.id) ?? locker : locker
  );

  return (
    <Page>
      <View style={{ gap: 6 }}>
        <Heading>Saved lockers</Heading>
        <Copy>Your favourite lockers, all in one place.</Copy>
      </View>

      {!!error && <Copy>{error}</Copy>}

      {!ready ? (
        error ? (
          <Button label="Retry" onPress={retry} />
        ) : (
          <Copy>Loading saved lockers…</Copy>
        )
      ) : visible.length ? (
        <>
          <Text style={s.label}>
            {visible.length} SAVED{" "}
            {visible.length === 1 ? "LOCKER" : "LOCKERS"}
          </Text>

          {visible.map((locker) => (
            <View key={locker.id} style={s.card}>
              <View style={s.row}>
                <LockerLogo size={64} />

                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.heading}>{lockerDisplayCode(locker)}</Text>
                  <Text style={{ color: c.sub, fontSize: 14 }}>
                    {locker.location}
                  </Text>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    "Remove " + lockerDisplayCode(locker) + " from saved lockers"
                  }
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => void toggle(locker, mode)}
                  style={{
                    width: 44,
                    height: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: busy ? 0.5 : 1,
                  }}
                >
                  <Bookmark
                    size={25}
                    color={c.red}
                    fill={c.red}
                  />
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  "Check availability for " + lockerDisplayCode(locker)
                }
                onPress={() => {
                  openDiscovery(true, locker);
                  router.dismissTo("/discover");
                }}
                style={{
                  backgroundColor: c.red,
                  borderRadius: 26,
                  minHeight: 48,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                }}
              >
                <Text style={{
                  color: "white",
                  fontSize: 15,
                  fontWeight: "600",
                }}>
                  Check availability
                </Text>
                <ArrowRight size={18} color="white" />
              </Pressable>
            </View>
          ))}
        </>
      ) : (
        <View style={[
          s.card,
          { alignItems: "center", paddingVertical: 32 },
        ]}>
          <Bookmark size={38} color={c.red} />
          <Text style={s.heading}>No saved lockers yet</Text>
          <Copy style={{ textAlign: "center" }}>
            Save your favourite lockers for quick access.
          </Copy>
          <Button
            label="Discover lockers"
            onPress={() => {
              openDiscovery(true);
              router.dismissTo("/discover");
            }}
          />
        </View>
      )}
    </Page>
  );
}
