import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { useSession } from "../src/session";
import { canEnterPrototypeInvite, setPrototypeInvite, usePrototypeInvite } from "../src/prototype-invite";
import { Button, Chip, Copy, Heading, Page, s } from "../src/ui";
export default function Settings() {
  const { mode, changeMode } = useSession();
  const invite = usePrototypeInvite();
  const [entry, setEntry] = useState("");
  const [message, setMessage] = useState("");
  return (
    <Page>
      <Heading>Settings</Heading>
      <View style={s.card}>
        <Text style={s.heading}>Availability source</Text>
        <View style={s.wrap}>
          <Chip
            label="Demo catalog"
            selected={mode === "demo"}
            onPress={() => changeMode("demo")}
          />
          <Chip
            label="Connected API"
            selected={mode === "live"}
            onPress={() => changeMode("live")}
          />
        </View>
        <Copy>
          {mode === "demo"
            ? "Sample campus locations and local reservation previews."
            : "Inventory depends on your connected API and session access."}
        </Copy>
      </View>
      {canEnterPrototypeInvite() && <View style={s.card}>
        <Text style={s.strong}>Staging prototype</Text>
        <TextInput accessibilityLabel="Prototype invite" value={entry} onChangeText={setEntry}
          secureTextEntry autoComplete="off" textContentType="none" autoCapitalize="none" autoCorrect={false} placeholder="Operator-provided invite" />
        <Button label="Use invite" onPress={() => {
          if (!entry.trim() || !setPrototypeInvite(entry.trim())) {
            setMessage("Enter a valid invite from the staging operator.");
            return;
          }
          setEntry("");
          setMessage("Invite added for this session.");
          changeMode("live");
        }} />
        {!!invite && <Button label="Clear invite" onPress={() => { setPrototypeInvite(""); setMessage(""); }} />}
        {!!message && <Copy>{message}</Copy>}
      </View>}
      <View style={s.card}>
        <Text style={s.strong}>Privacy on this device</Text>
        <Copy>
          Reservation receipts use secure device storage. Prototype invites are held until you clear
          them or close the app.
        </Copy>
      </View>
    </Page>
  );
}
