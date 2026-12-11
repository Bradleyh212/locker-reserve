import { useState } from "react";
import {
  Animated,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Glass, webTouch } from "./glass";
import { useSlide, useSlideGesture } from "./slider-motion";

export function MapListSwitch({
  list,
  onChange,
  neutral = false,
}: {
  list: boolean;
  neutral?: boolean;
  onChange: (list: boolean) => void;
}) {
  const [width, setWidth] = useState(0);
  const slide = useSlide(Number(list));
  const half = Math.max(1, (width - 12) / 2);
  function choose(end: 0 | 1) {
    if (!neutral) slide.settle(end);
    onChange(!!end);
  }
  const pan = useSlideGesture({
    slide,
    distance: half,
    onRelease: choose,
    onCancel: () => slide.settle(Number(list)),
  });
  return (
    <View
      testID={neutral ? "discovery-shortcuts" : "mode-switch"}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={styles.track}
      {...(neutral ? {} : pan)}
    >
      <Glass radius={30} />
      {!neutral && width > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.bubble,
            {
              width: half,
              transform: [
                {
                  translateX: slide.value.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, half],
                  }),
                },
              ],
            },
          ]}
        >
          <Glass radius={24} bubble />
        </Animated.View>
      )}
      {["Map", "List"].map((label, i) => {
        const selected = !neutral && Number(list) === i;
        const color = selected ? "#8F001A" : "#5C5653";
        return (
          <Pressable
            key={label}
            accessibilityRole="button"
            aria-pressed={selected}
            accessibilityState={{ selected }}
            onPress={() => choose(i === 1 ? 1 : 0)}
            style={styles.segment}
          >
            <Image
              accessible={false}
              style={{ width: 20, height: 20, tintColor: color }}
              source={
                i === 0
                  ? require("../assets/map-icon.png")
                  : require("../assets/list-icon.png")
              }
            />
            <Text
              style={{
                fontSize: 16,
                fontWeight: selected ? "600" : "500",
                color,
              }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    padding: 6,
    borderRadius: 30,
    minHeight: 56,
    ...webTouch("pan-y"),
  },
  bubble: { position: "absolute", left: 6, top: 6, bottom: 6 },
  segment: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 44,
  },
});
