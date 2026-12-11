import { useEffect, useMemo, useState } from "react";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  Animated,
  Easing,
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

const charcoal = "#2D2D2C";
const ICON_SIZE = 74;
const SHACKLE_CUT = 0.348485;
const SHACKLE_LIFT = 0.099681;
const startupImages = { shackle: 1, body: 2, closed: 4, background: 8 } as const;
const allImages = Object.values(startupImages).reduce((mask, image) => mask | image, 0);

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const [shackleY] = useState(() => new Animated.Value(-ICON_SIZE * SHACKLE_LIFT));
  const [logoClosed] = useState(() => new Animated.Value(0));

  const [logoTravel] = useState(() => new Animated.Value(0));
  const [logoScale] = useState(() => new Animated.Value(1.22));
  const [brandOpacity] = useState(() => new Animated.Value(0));
  const [heroOpacity] = useState(() => new Animated.Value(0));
  const [heroTranslateY] = useState(() => new Animated.Value(18));
  const [actionsOpacity] = useState(() => new Animated.Value(0));
  const [actionsTranslateY] = useState(() => new Animated.Value(24));

  const [laidOut, setLaidOut] = useState(false);
  const [images, setImages] = useState({ settled: 0, logoFailed: false });
  const [revealed, setRevealed] = useState(false);
  const ready = laidOut && images.settled === allImages;
  const play = ready && !images.logoFailed;
  const showStatic = ready && images.logoFailed;
  const canEnter = revealed || showStatic;

  function settleImage(image: number, failed = false) {
    setImages((previous) => ({
      settled: previous.settled | image,
      logoFailed: previous.logoFailed || failed,
    }));
  }

  const contentPaddingTop = Math.max(insets.top + 12, Math.min(74, height * 0.085));
  const contentPaddingBottom = Math.max(insets.bottom, 18) + 8;
  const contentPaddingHorizontal = Math.max(24, insets.left);

  const finalTop = contentPaddingTop + 6;
  const startTop = Math.max(height * 0.34, finalTop + 185);
  const travelY = finalTop - startTop;

  // Keep progress independent of safe-area and window measurements so layout
  // changes can move the endpoints without stopping and replaying the sequence.
  const logoTranslateY = useMemo(() => logoTravel.interpolate({
    inputRange: [0, 1],
    outputRange: [0, travelY],
  }), [logoTravel, travelY]);

  useEffect(() => {
    if (!play) return;
    const animation = Animated.sequence([
      Animated.parallel([
        Animated.timing(shackleY, {
          toValue: 0,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(logoScale, {
          toValue: 1.08,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(logoClosed, {
        toValue: 1,
        duration: 0,
        useNativeDriver: true,
      }),
      Animated.parallel([
        Animated.timing(logoTravel, {
          toValue: 1,
          duration: 430,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(logoScale, {
          toValue: 0.78,
          duration: 430,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(180),
          Animated.timing(brandOpacity, {
            toValue: 1,
            duration: 180,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ]),
      ]),
      Animated.parallel([
        Animated.timing(heroOpacity, {
          toValue: 1,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(heroTranslateY, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(80),
          Animated.parallel([
            Animated.timing(actionsOpacity, {
              toValue: 1,
              duration: 260,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(actionsTranslateY, {
              toValue: 0,
              duration: 260,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
        ]),
      ]),
    ]);

    animation.start(({ finished }) => {
      if (finished) setRevealed(true);
    });
    return () => animation.stop();
  }, [
    actionsOpacity,
    actionsTranslateY,
    brandOpacity,
    heroOpacity,
    heroTranslateY,
    logoScale,
    logoTravel,
    shackleY,
    logoClosed,
    play,
  ]);

  function enterExplorer() {
    router.replace("/discover");
  }

  return (
    <View
      style={styles.screen}
      onLayout={({ nativeEvent: { layout } }) => {
        if (layout.width > 0 && layout.height > 0) setLaidOut(true);
      }}
    >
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
          onLoad={() => settleImage(startupImages.background)}
          onError={() => settleImage(startupImages.background)}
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

      <Animated.View
        testID="welcome-logo"
        pointerEvents="none"
        style={[
          styles.floatingLogo,
          {
            opacity: ready ? 1 : 0,
            top: showStatic ? finalTop : startTop,
            transform: showStatic
              ? [{ scale: 0.78 }]
              : [{ translateY: logoTranslateY }, { scale: logoScale }],
          },
        ]}
      >
        <View style={{ width: ICON_SIZE, height: ICON_SIZE }}>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: showStatic ? 0 : logoClosed.interpolate({
                  inputRange: [0, 1],
                  outputRange: [1, 0],
                }),
              },
            ]}
          >
            <View
              style={{
                position: "absolute",
                top: -ICON_SIZE * SHACKLE_LIFT,
                left: 0,
                width: ICON_SIZE,
                height: ICON_SIZE * (SHACKLE_CUT + SHACKLE_LIFT),
                overflow: "hidden",
              }}
            >
              <Animated.Image
                accessible={false}
                source={require("../assets/logo-shackle-startup.png")}
                fadeDuration={0}
                onLoad={() => settleImage(startupImages.shackle)}
                onError={() => settleImage(startupImages.shackle, true)}
                style={[
                  styles.icon,
                  {
                    position: "absolute",
                    top: ICON_SIZE * SHACKLE_LIFT,
                    transform: [{ translateY: shackleY }],
                  },
                ]}
              />
            </View>
            <Image
              accessible={false}
              source={require("../assets/logo-body-startup.png")}
              fadeDuration={0}
              onLoad={() => settleImage(startupImages.body)}
              onError={() => settleImage(startupImages.body, true)}
              style={[styles.icon, { position: "absolute" }]}
            />
          </Animated.View>
          <Animated.Image
            accessible={false}
            source={require("../assets/logo-welcome-startup.png")}
            fadeDuration={0}
            onLoad={() => settleImage(startupImages.closed)}
            onError={() => settleImage(startupImages.closed, true)}
            style={[
              styles.icon,
              {
                position: "absolute",
                opacity: showStatic ? 1 : logoClosed,
              },
            ]}
          />
        </View>
      </Animated.View>

      <ScrollView
        bounces={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          width: "100%",
          maxWidth: 560,
          alignSelf: "center",
          paddingTop: contentPaddingTop,
          paddingBottom: contentPaddingBottom,
          paddingLeft: contentPaddingHorizontal,
          paddingRight: Math.max(24, insets.right),
        }}
      >
        <View style={styles.brand}>
          <View style={styles.iconPlaceholder} />
          <Animated.Text style={[styles.wordmark, { opacity: showStatic ? 1 : brandOpacity }]}>
            LockerReserve
          </Animated.Text>
        </View>

        <Animated.View
          style={{
            opacity: showStatic ? 1 : heroOpacity,
            transform: [{ translateY: showStatic ? 0 : heroTranslateY }],
          }}
        >
          <View style={styles.copy}>
            <Text accessibilityRole="header" style={styles.title}>
              Your campus.{"\n"}Your space.
            </Text>
            <Text style={styles.subtitle}>
              Find a locker, reserve it,{"\n"}and unlock it from your phone.
            </Text>
          </View>
        </Animated.View>

        <View style={styles.reveal} />

        <Animated.View
          style={{
            opacity: showStatic ? 1 : actionsOpacity,
            transform: [{ translateY: showStatic ? 0 : actionsTranslateY }],
          }}
        >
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
              disabled={!canEnter}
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
        </Animated.View>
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
  floatingLogo: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 5,
  },
  brand: {
    alignItems: "center",
    gap: 8,
  },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    resizeMode: "contain",
  },
  iconPlaceholder: {
    width: ICON_SIZE,
    height: ICON_SIZE,
  },
  wordmark: {
    color: "white",
    fontWeight: "600",
    fontSize: 20,
    lineHeight: 25,
  },
  copy: {
    marginTop: 42,
    gap: 16,
  },
  title: {
    color: "white",
    fontSize: 34,
    lineHeight: 42.5,
    fontWeight: "700",
  },
  subtitle: {
    color: "white",
    fontSize: 17,
    lineHeight: 22,
  },
  reveal: {
    flexGrow: 1,
    minHeight: 32,
  },
  actions: {
    gap: 12,
  },
  button: {
    minHeight: 54,
    borderRadius: 28,
    padding: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  create: {
    backgroundColor: "#8F001A",
  },
  createText: {
    color: "#F2DADE",
  },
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
