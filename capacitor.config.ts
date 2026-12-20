import type { CapacitorConfig } from "@capacitor/cli";
import { configuredTarget } from "./scripts/ios-verify-target.cjs";

const target = configuredTarget();

const config: CapacitorConfig = {
  appId: "com.summonworld.app",
  appName: "Summon World",
  webDir: "ios-shell",
  loggingBehavior: "debug",
  ios: {
    scheme: "SummonWorld",
    contentInset: "always",
    limitsNavigationsToAppBoundDomains: true,
  },
  server: {
    url: target.url,
    allowNavigation: [target.hostname],
    errorPath: "index.html",
    cleartext: false,
    iosScheme: "summonworld",
  },
  // The app and /api share an origin. Keep cookies, streamed responses and
  // evidence uploads on WKWebView's fetch path, without a native HTTP proxy.
  plugins: { CapacitorHttp: { enabled: false } },
};

export default config;
