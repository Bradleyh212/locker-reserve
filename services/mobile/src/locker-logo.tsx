import { Image } from "react-native";

export function LockerLogo({ size = 56 }: { size?: number }) {
  return (
    <Image
      accessible={false}
      source={require("../assets/logo-locker-small.png")}
      resizeMode="contain"
      style={{
        width: size,
        height: size,
        borderRadius: 12,
      }}
    />
  );
}
