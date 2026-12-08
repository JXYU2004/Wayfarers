"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { recommendationResponseSchema } from "@/modules/recommendations/contract";
import type { RecommendationResponse } from "@/modules/recommendations/contract";
import { quotaSchema } from "@/modules/recommendations/quota-contract";
import type { TokenQuota } from "@/modules/recommendations/quota-contract";
import styles from "./recommendations.module.css";

const generatedSchema = z.object({ recommendations: recommendationResponseSchema });
const errorSchema = z.object({ message: z.string() });

async function readQuota(signal?: AbortSignal): Promise<TokenQuota | null> {
  try {
    const timeout = AbortSignal.timeout(10_000);
    const response = await fetch("/api/recommendations", {
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return null;
    const parsed = z.object({ quota: quotaSchema }).safeParse(await response.json());
    return parsed.success ? parsed.data.quota : null;
  } catch {
    return null;
  }
}

export function GenerationControls({
  onGenerated,
}: {
  onGenerated: (result: RecommendationResponse) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [quota, setQuota] = useState<TokenQuota | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readQuota(controller.signal).then((result) => {
      if (!controller.signal.aborted) setQuota(result);
    });
    return () => controller.abort();
  }, []);

  async function generate() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/recommendations", {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.timeout(110_000),
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        const parsed = errorSchema.safeParse(data);
        setMessage(
          parsed.success ? parsed.data.message : "We couldn’t generate places. Please try again.",
        );
        return;
      }
      onGenerated(generatedSchema.parse(data).recommendations);
      setMessage("Your recommendations are ready.");
    } catch {
      setMessage("We couldn’t confirm the result. Check your allowance before trying again.");
    } finally {
      const updated = await readQuota();
      if (updated) setQuota(updated);
      setBusy(false);
    }
  }

  return (
    <div className={`${styles.previewNote} ${styles.profileNotice}`}>
      <div>
        <p>Generate places for your saved trip using your seven-day token allowance.</p>
        {quota && (
          <p>
            {quota.tokensLeft.toLocaleString()} of {quota.weeklyLimit.toLocaleString()} tokens
            available.
            {quota.resetAt && ` Resets ${new Date(quota.resetAt).toLocaleString()}.`}
          </p>
        )}
        <div className={styles.noticeActions}>
          <button type="button" disabled={busy} onClick={generate}>
            {busy ? "Generating places…" : "Generate recommendations"}
          </button>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </div>
  );
}
