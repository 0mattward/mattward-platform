// Environment-neutral exports only. Server and browser helpers are on subpaths:
//   @mattward/auth/server      createAppServerClient
//   @mattward/auth/browser     createAppBrowserClient
//   @mattward/auth/middleware  updateSession
export { getCookieOptions } from "./cookies.js";
export { readAuthEnv, cookieDomainForHost } from "./env.js";
export { OTP_LENGTH, OTP_EXPIRY_SECONDS, sendCode, verifyCode, signOutEverywhere, } from "./otp.js";
export { safeNextPath, DEFAULT_ALLOWED_HOSTS } from "./next-path.js";
