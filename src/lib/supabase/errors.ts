const lostSessionCodes = new Set([
  "bad_jwt",
  "no_authorization",
  "user_not_found",
  "session_not_found",
  "session_expired",
  "refresh_token_not_found",
  "refresh_token_already_used",
]);

export function isLostSessionError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  return (
    ("code" in error && lostSessionCodes.has(String(error.code))) ||
    ("name" in error &&
      ["AuthSessionMissingError", "AuthInvalidJwtError"].includes(String(error.name)))
  );
}

export class BrowserSessionLostError extends Error {
  constructor() {
    super(
      "Your previous browser session is no longer available. Starting a new session will not restore access to earlier saved profiles. Your current draft is still here.",
    );
    this.name = "BrowserSessionLostError";
  }
}
