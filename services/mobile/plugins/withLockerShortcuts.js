const fs = require("node:fs");
const path = require("node:path");
const { IOSConfig, withInfoPlist } = require("expo/config-plugins");

module.exports = function withLockerShortcuts(config) {
  config = withInfoPlist(config, mod => {
    mod.modResults.NSFaceIDUsageDescription ??=
      "Authenticate to review a locker unlock request from Siri or Shortcuts.";
    return mod;
  });
  // App Intents metadata is extracted from the application target at build time.
  const filePath = "LockerShortcuts.swift";
  return IOSConfig.XcodeProjectFile.withBuildSourceFile(config, {
    filePath,
    contents: fs.readFileSync(path.join(__dirname, filePath), "utf8"),
    overwrite: true,
  });
};
