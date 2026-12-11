# Mobile dependency audit follow-up

The December 10 mobile `npm audit fix` run used the default, non-forced resolution. It reported seven moderate dependency findings and zero critical findings. Expo remains on 58.1.2 and the pinned Stripe React Native SDK is 0.81.0. The npm debug log's second advisory response and the current installed dependency tree identify the following underlying advisories. The audit count includes affected dependency relationships and can differ from the number of advisory IDs.

| Installed affected path | Moderate advisories |
| --- | --- |
| `expo@58.1.2 → @expo/fingerprint@0.22.0 → minimatch@10.2.6` | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) |
| `react-native-svg@15.16.0 → css-select@5.2.2 → css-what@6.2.2` | [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4), [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942) and [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) |

Review the fingerprint/build tooling and SVG selector call sites in the security audit, and evaluate Expo-compatible upstream fixes against the lockfile. A fresh `npm audit --json` could not reach the registry from the implementation sandbox.
