"use client";

import { createBrowserClient } from "@supabase/ssr";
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

async function establishSession(startFresh: boolean) {
  // Capture evidence before SDK initialization/refresh can remove expired cookies.
  const previouslyUsed =
    hasPreviousIdentity() || /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/.test(document.cookie);
  const supabase = browserClient();
  if (startFresh) {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error && !isLostSessionError(error))
      throw new Error("We couldn’t reset your session. Please try again.");
  }
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    if (isLostSessionError(error)) throw new BrowserSessionLostError();
    throw new Error(
      "We couldn’t check your browser session. Your draft is still here. Please try again.",
    );
  }
  if (data.session) {
    rememberIdentity();
    return;
  }
  if (previouslyUsed && !startFresh) throw new BrowserSessionLostError();
  const signedIn = await supabase.auth.signInAnonymously();
  if (signedIn.error || !signedIn.data.session)
    throw new Error(
      "We couldn’t start your browser session. Your draft is still here. Please try again.",
    );
  rememberIdentity();
}

// One initialization per tab, plus a browser lock to serialize first saves across tabs.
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
