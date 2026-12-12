import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { ownerSessionConfigured, ownerSignIn, ownerSignOut, restoreOwnerSession, useOwnerSession } from "../src/owner-session";
import { useSession } from "../src/session";
import { canEnterPrototypeInvite, setPrototypeInvite, usePrototypeInvite } from "../src/prototype-invite";
import { Button, Chip, Copy, Heading, Page, s } from "../src/ui";
export default function Settings() {
  const { mode, changeMode } = useSession();
  const invite = usePrototypeInvite();
  const owner = useOwnerSession();
  const [credential, setCredential] = useState("");
  const [ownerMessage, setOwnerMessage] = useState("");
  const [ownerBusy, setOwnerBusy] = useState(false);

  async function ownerAction(action: () => Promise<void>, failure: string) {
    setOwnerBusy(true);
    setOwnerMessage("");
    setCredential("");
    try { await action(); } catch { setOwnerMessage(failure); }
    finally { setOwnerBusy(false); }
  }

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
      {ownerSessionConfigured() && <View style={s.card}>
        <Text style={s.heading}>Owner access</Text>
        {owner.status === "signed-out" ? <>
          <TextInput accessibilityLabel="Owner credential" value={credential} onChangeText={setCredential}
            secureTextEntry autoComplete="off" textContentType="none" autoCapitalize="none" autoCorrect={false}
            placeholder="Operator-issued credential" />
          <Button label="Sign in as owner" disabled={ownerBusy || !credential.trim()} onPress={() => void ownerAction(async () => {
            await ownerSignIn(credential.trim());
            changeMode("live");
          }, "Sign-in failed. Check the credential and connection.")} />
        </> : <>
          <Copy>{owner.status === "signed-in" ? "Owner session active" :
            owner.status === "logout-pending" ? "Server sign-out pending" :
            owner.status === "restoring" ? "Restoring owner session…" : "Owner session could not be verified"}</Copy>
          {owner.status === "offline" && <Button secondary label="Verify session" disabled={ownerBusy}
            onPress={() => void ownerAction(() => restoreOwnerSession(true), "Session verification unavailable.")} />}
          <Button secondary label={owner.status === "logout-pending" ? "Retry sign-out" : "Sign out"}
            disabled={ownerBusy} onPress={() => void ownerAction(ownerSignOut, "Sign-out has not been confirmed. Reconnect and retry.")} />
        </>}
        {!!ownerMessage && <Copy>{ownerMessage}</Copy>}
      </View>}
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
