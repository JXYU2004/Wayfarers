"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./config";
import { BrowserSessionLostError, isLostSessionError } from "./errors";

const SEEN_KEY = "wayfarers:auth-used";
const SEEN_COOKIE = "wayfarers-auth-used";
let client: ReturnType<typeof createBrowserClient> | undefined;
let pending: Promise<void> | undefined;
let seenInMemory = false;

function hasPreviousIdentity() {
  if (
    seenInMemory ||
    document.cookie.split(";").some((cookie) => cookie.trim().startsWith(`${SEEN_COOKIE}=`))
  )
    return true;
  try {
    return window.localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberIdentity() {
  seenInMemory = true;
  document.cookie = `${SEEN_COOKIE}=1; Path=/; Max-Age=34560000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  try {
    window.localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* Cookies still preserve the session. */
  }
}

function browserClient() {
  const config = getSupabaseConfig();
  if (!config) throw new Error("Saving is not configured. Your draft is still here.");
  client ??= createBrowserClient(config.url, config.key);
  return client;
}

export type BrowserIdentityState = "available" | "absent" | "lost";

function hasSessionCookie() {
  return /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(document.cookie);
}

/** Hints invalidate active state; only server-verified lookups establish an owner. */
export function watchBrowserIdentity(listener: (ownerId: string | null) => void) {
  if (!getSupabaseConfig()) return () => {};
  // Preserve evidence before SDK initialization can remove expired cookies.
  if (hasPreviousIdentity() || hasSessionCookie()) rememberIdentity();
  const { data } = browserClient().auth.onAuthStateChange(
    (_event: AuthChangeEvent, session: Session | null) => listener(session?.user.id ?? null),
  );
  return () => data.subscription.unsubscribe();
}

// getSession is only a browser hint. Auth verifies this user before local drafts
// are associated with an owner; profile API requests still verify independently.
export async function getVerifiedOwnerId(): Promise<string> {
  const { data, error } = await browserClient().auth.getUser();
  if (error && isLostSessionError(error)) throw new BrowserSessionLostError();
  if (error || !data.user?.id)
    throw new Error("We couldn’t verify your browser identity. Please try again.");
  return data.user.id;
}

// Inspect only. A local draft/session UUID is not an authenticated identity.
export async function inspectAnonymousSession(): Promise<BrowserIdentityState> {
  // Capture evidence before SDK initialization/refresh can remove expired cookies.
  const previouslyUsed = hasPreviousIdentity() || hasSessionCookie();
  const { data, error } = await browserClient().auth.getSession();
  if (error) {
    if (isLostSessionError(error)) return "lost";
    throw new Error(
      "We couldn’t check your browser session. Your draft is still here. Please try again.",
    );
  }
  if (data.session) {
    rememberIdentity();
    return "available";
  }
  return previouslyUsed ? "lost" : "absent";
}

async function establishSession(startFresh: boolean) {
  if (startFresh) {
    const { error } = await browserClient().auth.signOut({ scope: "local" });
    if (error && !isLostSessionError(error))
      throw new Error("We couldn’t reset your session. Please try again.");
  }
  // Recheck under the browser lock: another tab may have signed in since the
  // page recorded absence. Reuse that session instead of creating another user.
  const identity = await inspectAnonymousSession();
  if (identity === "available") return;
  if (identity === "lost" && !startFresh) throw new BrowserSessionLostError();
  const signedIn = await browserClient().auth.signInAnonymously();
  if (signedIn.error || !signedIn.data.session)
    throw new Error(
      "We couldn’t start your browser session. Your draft is still here. Please try again.",
    );
  rememberIdentity();
}

// Used on Save after recorded absence, or explicit recovery. Share in-flight
// initialization within a tab and serialize creation across tabs with Web Locks.
export function ensureAnonymousSession(startFresh = false): Promise<void> {
  if (!pending) {
    const initialize = () => establishSession(startFresh);
    pending = (
      navigator.locks
        ? navigator.locks.request("wayfarers:anonymous-auth", initialize)
        : initialize()
    ).finally(() => {
      pending = undefined;
    });
  }
  return pending;
}
