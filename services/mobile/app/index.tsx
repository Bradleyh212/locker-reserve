import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useSession } from "../src/session";

const charcoal = "#2D2D2C";
export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { changeMode } = useSession();
  function enterExplorer() {
    // Temporary UI preview. This only selects local fixtures and navigates.
    changeMode("demo");
    router.replace("/discover");
  }
  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFill}
      >
        <Image
          accessible={false}
          source={require("../assets/campus.jpg")}
          style={styles.photo}
          resizeMode="cover"
        />
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="welcomeShade" x1="0%" y1="0%" x2="0%" y2="100%">
              <Stop offset="0%" stopColor={charcoal} />
              <Stop offset="40%" stopColor={charcoal} />
              <Stop offset="64%" stopColor={charcoal} stopOpacity={0.2} />
              <Stop offset="86%" stopColor="#211D1D" stopOpacity={0.88} />
              <Stop offset="100%" stopColor="#211D1D" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#welcomeShade)" />
        </Svg>
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 12, Math.min(74, height * 0.085)),
            paddingBottom: Math.max(insets.bottom, 18) + 8,
            paddingLeft: Math.max(24, insets.left),
            paddingRight: Math.max(24, insets.right),
          },
        ]}
      >
        <View style={styles.brand}>
          <Image
            accessible={false}
            source={require("../assets/welcome-lock.png")}
            style={styles.icon}
          />
          <Text style={styles.wordmark}>LockerReserve</Text>
        </View>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={styles.title}>
            Your campus.{"\n"}Your space.
          </Text>
          <Text style={styles.subtitle}>
            Find a locker, reserve it,{"\n"}and unlock it from your phone.
          </Text>
        </View>
        <View style={styles.reveal} />
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: true }}
            disabled
            style={[styles.button, styles.create]}
          >
            <Text style={[styles.buttonText, styles.createText]}>
              Create an account
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={enterExplorer}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor: pressed ? "#E5E1DD" : "#FFF" },
            ]}
          >
            <Text style={styles.buttonText}>Log in</Text>
          </Pressable>
          <Text style={styles.footer}>
            A little more space for campus life.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: charcoal },
  photo: {
    position: "absolute",
    top: "37%",
    left: 0,
    width: "100%",
    height: "63%",
  },
  content: { flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center" },
  brand: { alignItems: "center", gap: 8 },
  icon: { height: 56, width: 56 },
  wordmark: { color: "white", fontWeight: "600", fontSize: 20, lineHeight: 25 },
  copy: { marginTop: 42, gap: 16 },
  title: { color: "white", fontSize: 34, lineHeight: 42.5, fontWeight: "700" },
  subtitle: { color: "white", fontSize: 17, lineHeight: 22 },
  reveal: { flexGrow: 1, minHeight: 32 },
  actions: { gap: 12 },
  button: {
    minHeight: 54,
    borderRadius: 28,
    padding: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  create: { backgroundColor: "#8F001A" },
  createText: { color: "#F2DADE" },
  buttonText: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "600",
    color: "#252423",
    textAlign: "center",
  },
  footer: {
    fontSize: 13,
    lineHeight: 17,
    textAlign: "center",
    color: "#C4C0BA",
  },
});
