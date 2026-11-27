// Post-build smoke test: loads the compiled entry points with plain Node (no bundler, no
// vitest), so bare-specifier and ESM problems show up before a release is tagged.
// Exits non-zero on the first failure.
import { fileURLToPath } from "node:url";

const dist = new URL("../dist/", import.meta.url);

const entries = [
  { file: "index.js", names: ["getCookieOptions", "readAuthEnv", "cookieDomainForHost", "sendCode", "verifyCode", "signOutEverywhere", "safeNextPath", "OTP_LENGTH", "OTP_EXPIRY_SECONDS"] },
  { file: "server.js", names: ["createAppServerClient"] },
  { file: "browser.js", names: ["createAppBrowserClient"] },
  { file: "middleware.js", names: ["updateSession"] },
];

let failures = 0;
for (const { file, names } of entries) {
  const path = fileURLToPath(new URL(file, dist));
  try {
    const mod = await import(new URL(file, dist).href);
    const missing = names.filter((name) => !(name in mod));
    if (missing.length > 0) {
      throw new Error(`missing exports: ${missing.join(", ")}`);
    }
    console.log(`ok   ${file}`);
  } catch (err) {
    failures += 1;
    console.error(`FAIL ${file} (${path}): ${err instanceof Error ? err.message : String(err)}`);
  }
}

if (failures > 0) {
  console.error(`${failures} smoke check(s) failed`);
  process.exit(1);
}
console.log("smoke: all dist entry points load");
