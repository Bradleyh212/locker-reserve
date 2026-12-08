import { router } from "expo-router";
import { Text, View } from "react-native";
import { useSaved } from "../src/saved";
import { useSession } from "../src/session";
import { Button, Copy, Heading, Page, s } from "../src/ui";

export default function SavedLockers() {
  const { items, ready, error, busy, retry, toggle } = useSaved();
  const { mode } = useSession();
  const visible = items.filter((i) => i.mode === mode);
  return (
    <Page>
      <Heading>Saved lockers</Heading>
      {error && <Copy>{error}</Copy>}
      {!ready ? (
        error ? (
          <Button label="Retry" onPress={retry} />
        ) : (
          <Copy>Loading saved lockers…</Copy>
        )
      ) : visible.length ? (
        visible.map(({ locker }) => (
          <View key={locker.id} style={s.card}>
            <Text style={s.strong}>{locker.code}</Text>
            <Copy>{locker.location}</Copy>
            <Button
              label="Check availability"
              onPress={() =>
                router.navigate({
                  pathname: "/availability",
                  params: { q: locker.code },
                })
              }
            />
            <Button
              secondary
              label="Remove from saved lockers"
              disabled={busy}
              onPress={() => void toggle(locker, mode)}
            />
          </View>
        ))
      ) : (
        <Copy>Save a locker from its details to find it here.</Copy>
      )}
    </Page>
  );
}
