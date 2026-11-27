// Environment-neutral exports only. Server and browser helpers are on subpaths:
//   @mattward/auth/server      createAppServerClient
//   @mattward/auth/browser     createAppBrowserClient
//   @mattward/auth/middleware  updateSession
export { getCookieOptions, type AuthCookieOptions, type CookieOptionsInput } from "./cookies.js";
export { readAuthEnv, cookieDomainForHost, type AuthEnvVars, type AuthEnvNames } from "./env.js";
export {
  OTP_LENGTH,
  OTP_EXPIRY_SECONDS,
  sendCode,
  verifyCode,
  signOutEverywhere,
  type AnySupabaseClient,
} from "./otp.js";
export { safeNextPath, DEFAULT_ALLOWED_HOSTS, type SafeNextPathOptions } from "./next-path.js";
