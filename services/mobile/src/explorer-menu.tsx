import { BlurTargetView } from "expo-blur";
import { router, usePathname } from "expo-router";
import {
  ArrowLeft,
  Bookmark,
  CalendarDays,
  Check,
  Compass,
  GraduationCap,
  Menu,
  LogOut,
  Settings2,
  UserRound,
} from "lucide-react-native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type PropsWithChildren,
} from "react";
import {
  Animated,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DrawerBackdrop, DrawerSurface, Glass, webTouch } from "./glass";
import { useSlide, useSlideGesture } from "./slider-motion";
import { useSession } from "./session";

type Section = "menu" | "account" | "universities";
const Navigation = createContext<(section: Section) => void>(() => {});
export function ExplorerMenu({ account = false }: { account?: boolean }) {
  const open = useContext(Navigation);
  const Icon = account ? UserRound : Menu;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={account ? "Account" : "Open navigation drawer"}
      onPress={() => open(account ? "account" : "menu")}
      style={styles.toggle}
    >
      <Glass radius={24} />
      <View pointerEvents="none" style={{ zIndex: 1 }}>
        <Icon size={21} color="#302B2C" strokeWidth={1.8} />
      </View>
    </Pressable>
  );
}
const destinations = [
  { title: "Explore campus", path: "/discover", Icon: Compass },
  { title: "My reservations", path: "/reservations", Icon: CalendarDays },
  { title: "Saved lockers", path: "/saved", Icon: Bookmark },
] as const;
export function DrawerHost({ children }: PropsWithChildren) {
  const path = usePathname();
  const { changeMode, discovery } = useSession();
  const edgeWidth =
    Platform.OS === "ios" && path === "/discover" && !discovery.list
      ? 48
      : 28;
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const extent = Math.min(width * 0.84, 360);
  const [mounted, setMounted] = useState(false);
  const [section, setSection] = useState<Section>("menu");
  const content = useRef<ComponentRef<typeof View>>(null);
  const targetOpen = useRef(false);
  const dragged = useRef(false);
  const dismiss = useRef<ComponentRef<typeof View>>(null);
  const panel = useRef<ComponentRef<typeof View>>(null);
  const slide = useSlide(0);
  const { settle } = slide;
  const finish = useCallback(
    (end: 0 | 1, velocity = 0) => {
      targetOpen.current = end === 1;
      settle(end, end === 0 ? () => setMounted(false) : undefined, velocity);
    },
    [settle],
  );
  const close = useCallback(() => finish(0), [finish]);
  function open(next: Section) {
    setSection(next);
    setMounted(true);
    finish(1);
  }
  function visit(dest: "/discover" | "/saved" | "/reservations" | "/settings") {
    close();
    if (path === dest) return;
    if (dest === "/discover") router.dismissTo(dest);
    else router.navigate(dest);
  }
  const gestures = useSlideGesture({
    slide,
    distance: extent,
    canStart: (dx, x) => mounted || (path === "/discover" && dx > 0 && x <= edgeWidth),
    onStart: () => {
      dragged.current = true;
      if (!mounted) {
        setSection("menu");
        setMounted(true);
      }
    },
    onRelease: finish,
    onCancel: () => finish(targetOpen.current ? 1 : 0),
  });
  useEffect(() => {
    if (!mounted) return;
    if (Platform.OS === "android") {
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        close();
        return true;
      });
      return () => back.remove();
    }
    if (Platform.OS !== "web") return;
    const background = content.current as unknown as HTMLElement;
    const dialog = panel.current as unknown as HTMLElement;
    const trigger = document.activeElement;
    background.inert = true;
    const dismissButton = dismiss.current as unknown as HTMLElement;
    const buttonSelector = 'button, [role="button"]';
    (dialog.querySelector<HTMLElement>(buttonSelector) ?? dialog).focus({
      preventScroll: true,
    });
    // Browsers can dispatch a click on the same row after a horizontal drag.
    const overlay = dialog.parentElement!;
    const beginPointer = () => {
      dragged.current = false;
    };
    const filterDragClick = (e: MouseEvent) => {
      if (dragged.current && e.detail > 0) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    overlay.addEventListener("pointerdown", beginPointer, true);
    overlay.addEventListener("click", filterDragClick, true);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      if (e.key !== "Tab") return;
      const first =
        dialog.querySelector<HTMLElement>(buttonSelector) ?? dismissButton;
      const last = dismissButton;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      }
      if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      overlay.removeEventListener("pointerdown", beginPointer, true);
      overlay.removeEventListener("click", filterDragClick, true);
      background.inert = false;
      window.removeEventListener("keydown", key);
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [mounted, close]);
  return (
    <Navigation.Provider value={open}>
      <View style={styles.viewport} {...gestures}>
        <BlurTargetView
          ref={content}
          testID="explorer-content"
          style={styles.root}
          pointerEvents={mounted ? "none" : "auto"}
          aria-hidden={mounted}
          accessibilityElementsHidden={mounted}
          importantForAccessibility={mounted ? "no-hide-descendants" : "auto"}
        >
          {children}
        </BlurTargetView>
        {mounted && (
          <View
            style={StyleSheet.absoluteFill}
            accessibilityViewIsModal
            onAccessibilityEscape={close}
          >
            <DrawerBackdrop progress={slide.value} blurTarget={content} />
            <Animated.View
              ref={panel}
              testID="navigation-sidebar"
              tabIndex={-1}
              onAccessibilityEscape={close}
              style={[
                styles.panel,
                {
                  width: extent,
                  transform: [
                    {
                      translateX: slide.value.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-extent, 0],
                        extrapolate: "clamp",
                      }),
                    },
                  ],
                  paddingLeft: 18 + insets.left,
                  paddingTop: 12 + insets.top,
                  paddingBottom: 8 + insets.bottom,
                },
              ]}
            >
              <DrawerSurface />
              <View style={styles.heading}>
                <Text accessibilityRole="header" style={styles.title}>
                  {section === "account"
                    ? "Account"
                    : section === "universities"
                      ? "Change university"
                      : "LockerReserve"}
                </Text>
              </View>
              {section === "menu" ? (
                <>
                  <ScrollView
                    style={styles.root}
                    contentContainerStyle={styles.links}
                  >
                    {destinations.map(({ title, path: to, Icon }) => (
                      <Pressable
                        key={to}
                        accessibilityRole="button"
                        accessibilityState={{ selected: to === path }}
                        onPress={() => visit(to)}
                        style={styles.link}
                      >
                        <Icon size={21} color="#8F001A" />
                        <Text style={styles.label}>{title}</Text>
                      </Pressable>
                    ))}
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setSection("universities")}
                      style={styles.link}
                    >
                      <GraduationCap size={21} color="#8F001A" />
                      <Text style={styles.label}>Change university</Text>
                    </Pressable>
                  </ScrollView>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => visit("/settings")}
                    style={[styles.link, styles.settings]}
                  >
                    <Settings2 size={21} color="#8F001A" />
                    <Text style={styles.label}>Settings</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSection("account")}
                    style={styles.link}
                  >
                    <UserRound size={21} color="#8F001A" />
                    <Text style={styles.label}>Account</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      close();
                      changeMode("demo");
                      if (router.canDismiss()) router.dismissAll();
                      router.replace("/");
                    }}
                    style={styles.link}
                  >
                    <LogOut size={21} color="#8F001A" />
                    <Text style={[styles.label, { color: "#8F001A" }]}>
                      Sign out
                    </Text>
                  </Pressable>
                </>
              ) : section === "account" ? (
                <>
                  <Text style={styles.copy}>
                    You’re browsing as a guest.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSection("menu")}
                    style={styles.link}
                  >
                    <ArrowLeft size={18} />
                    <Text>Back to menu</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: true }}
                    onPress={() => visit("/discover")}
                    style={styles.link}
                  >
                    <Check size={20} color="#8F001A" />
                    <Text style={styles.label}>University of Ottawa</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSection("menu")}
                    style={styles.link}
                  >
                    <ArrowLeft size={18} />
                    <Text>Back to menu</Text>
                  </Pressable>
                </>
              )}
            </Animated.View>
            <Pressable
              ref={dismiss}
              accessibilityRole="button"
              accessibilityLabel="Dismiss navigation"
              onPress={close}
              onAccessibilityEscape={close}
              style={StyleSheet.absoluteFill}
            />
          </View>
        )}
      </View>
    </Navigation.Provider>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  viewport: {
    flex: 1,
    overflow: "hidden",
    backgroundColor: "#F8F6F1",
    ...webTouch("pan-y"),
  },
  toggle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  panel: {
    zIndex: 1,
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    paddingRight: 18,
    overflow: "hidden",
    ...webTouch("pan-y"),
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 46,
    marginBottom: 12,
  },
  title: { fontSize: 21, fontWeight: "600", color: "#282223" },
  links: { gap: 2 },
  link: {
    minHeight: 54,
    paddingHorizontal: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  label: { fontSize: 17, color: "#282223", fontWeight: "500" },
  settings: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#CDC5BF",
  },
  copy: { fontSize: 16, lineHeight: 24, color: "#5A5251" },
});
