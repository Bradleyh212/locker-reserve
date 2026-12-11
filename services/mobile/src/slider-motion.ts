import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Animated, PanResponder } from "react-native";
import { useVisualPreferences } from "./glass";

export const clamp = (value: number) => Math.max(0, Math.min(1, value));
export function useSlide(initial: number) {
  const { reduceMotion } = useVisualPreferences();
  const [value] = useState(() => new Animated.Value(initial));
  const position = useRef(initial);
  const getPosition = useCallback(() => position.current, []);
  useEffect(() => {
    const id = value.addListener((e) => {
      position.current = e.value;
    });
    return () => {
      value.stopAnimation();
      value.removeListener(id);
    };
  }, [value]);
  const settle = useCallback(
    (to: number, done?: () => void, velocity = 0) => {
      value.stopAnimation();
      if (reduceMotion) {
        position.current = to;
        value.setValue(to);
        done?.();
        return;
      }
      Animated.spring(value, {
        toValue: to,
        velocity,
        stiffness: 330,
        damping: 34,
        mass: 0.9,
        overshootClamping: true,
        useNativeDriver: false,
      }).start(({ finished }) => {
        if (finished) done?.();
      });
    },
    [value, reduceMotion],
  );
  return { value, getPosition, settle };
}
type SlideGesture = {
  slide: ReturnType<typeof useSlide>;
  distance: number;
  onStart?: () => void;
  onRelease: (end: 0 | 1, velocity: number) => void;
  onCancel: () => void;
  canStart?: (dx: number, startX: number) => boolean;
};
// Preserve PanResponder's active touch sequence when props or selection change.
function createSlideGesture(options: SlideGesture) {
  let start = 0;
  const responder = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) =>
      Math.abs(g.dx) > 6 &&
      Math.abs(g.dx) > Math.abs(g.dy) * 1.35 &&
      (options.canStart?.(g.dx, g.moveX - g.dx) ?? true),
    onPanResponderGrant: () => {
      options.slide.value.stopAnimation();
      start = options.slide.getPosition();
      options.onStart?.();
    },
    onPanResponderMove: (_, g) =>
      options.slide.value.setValue(clamp(start + g.dx / options.distance)),
    onPanResponderRelease: (_, g) => {
      const travel = g.dx / options.distance;
      const speed = g.vx * Math.sign(options.distance);
      options.onRelease(
        (
          Math.abs(speed) > 0.45 && Math.abs(travel) > 0.04
            ? speed > 0
            : start + travel >= 0.5
        )
          ? 1
          : 0,
        Math.max(-8, Math.min(8, (1000 * g.vx) / options.distance)) || 0,
      );
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => options.onCancel(),
  });
  return {
    handlers: responder.panHandlers,
    configure(next: SlideGesture) {
      options = next;
    },
  };
}
export function useSlideGesture(options: SlideGesture) {
  const [gesture] = useState(() => createSlideGesture(options));
  useLayoutEffect(() => gesture.configure(options), [gesture, options]);
  return gesture.handlers;
}
