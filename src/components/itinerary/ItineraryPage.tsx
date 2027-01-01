import type { ReactNode } from "react";
import type { Itinerary, ItineraryOutcome } from "@/modules/itinerary/contract";
import { Icon } from "@/components/ui/Icon";
import { ItineraryView } from "./ItineraryView";
import styles from "./itinerary-states.module.css";

/** Display state only. The caller owns requests, retained content and transitions. */
export type ItineraryPageState =
  | { kind: "empty" }
  | { kind: "loading" | "generating" | "unavailable"; itinerary: Itinerary | null }
  | { kind: "completed"; itinerary: Itinerary }
  | {
      kind: "error";
      operation: "retrieval" | "generation";
      retryable: boolean;
      itinerary: Itinerary | null;
    }
  | {
      kind: "quota";
      resetAt: Extract<ItineraryOutcome, { kind: "allowance-exhausted" }>["resetAt"];
      itinerary: Itinerary | null;
    };

export type ItineraryPageActions = {
  onGenerate?: () => void;
  onRetryRetrieval?: () => void;
  onRetryGeneration?: () => void;
};

type ItineraryPageProps = ItineraryPageActions & {
  state: ItineraryPageState;
  title: string;
  destination: string;
  preview?: boolean;
  previewControls?: ReactNode;
};

function ResetTime({ value }: { value: string | null }) {
  if (value === null) return <>A reset time isn’t available. Please try again later.</>;
  return (
    <>
      Available again on{" "}
      <time dateTime={value}>
        {new Intl.DateTimeFormat("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "UTC",
        }).format(new Date(value))}{" "}
        UTC
      </time>
      .
    </>
  );
}

function StatePanel({
  state,
  onGenerate,
  onRetryRetrieval,
  onRetryGeneration,
}: {
  state: ItineraryPageState;
} & ItineraryPageActions) {
  const retained = "itinerary" in state && state.itinerary !== null;
  let title: string;
  let description: ReactNode;
  let icon = "info";
  let tone = "neutral";
  let action: { label: string; callback?: () => void } | undefined;
  const progress = state.kind === "loading" || state.kind === "generating";
  const error = state.kind === "error" || state.kind === "unavailable" || state.kind === "quota";

  switch (state.kind) {
    case "empty":
      title = "Your next adventure starts here.";
      description =
        "Create a day-by-day plan from your confirmed places. Your itinerary will appear here when it’s ready.";
      icon = "route";
      action = { label: "Create itinerary", callback: onGenerate };
      break;
    case "loading":
      title = retained ? "Refreshing your itinerary…" : "Loading your itinerary…";
      description = "We’re looking for your itinerary. There’s nothing you need to do just yet.";
      icon = "loader";
      break;
    case "generating":
      title = retained ? "Updating your itinerary…" : "Creating your itinerary…";
      description =
        "Bringing your chosen places into a day-by-day plan. This may take a little time.";
      icon = "sparkles";
      break;
    case "completed":
      title = "Your itinerary is ready to explore.";
      description = "Take a look through each day, with room to make the journey your own.";
      icon = "check";
      break;
    case "unavailable":
      title = "This itinerary isn’t available.";
      description =
        "We couldn’t open the requested itinerary. Try loading it again, or return to Discover places.";
      action = { label: "Retry loading itinerary", callback: onRetryRetrieval };
      break;
    case "error":
      tone = "error";
      title =
        state.operation === "retrieval"
          ? "We couldn’t load your itinerary."
          : "We couldn’t finish your itinerary.";
      description = state.retryable
        ? state.operation === "retrieval"
          ? "Something interrupted loading. You can try loading the itinerary again."
          : "Something interrupted generation. You can retry the same itinerary request."
        : "This request can’t be retried here. Return to Discover places to review your trip.";
      if (state.retryable)
        action =
          state.operation === "retrieval"
            ? { label: "Retry loading itinerary", callback: onRetryRetrieval }
            : { label: "Retry generation", callback: onRetryGeneration };
      break;
    case "quota":
      title = "Your itinerary allowance is used up.";
      description = <ResetTime value={state.resetAt} />;
      icon = "calendar";
      break;
  }

  return (
    <section
      id="itinerary-state"
      className={styles.statePanel}
      data-tone={tone}
      aria-labelledby="itinerary-state-title"
      tabIndex={-1}
    >
      <span className={styles.stateIcon}>
        <Icon name={icon} size={24} />
      </span>
      <div className={styles.stateBody}>
        <div role={error ? "alert" : "status"} aria-atomic="true" className={styles.announcement}>
          <h2 id="itinerary-state-title">{title}</h2>
          <p>{description}</p>
          {retained && state.kind !== "completed" && (
            <p className={styles.retained}>Your current itinerary is still available below.</p>
          )}
        </div>
        {action && (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.actionButton}
              disabled={!action.callback}
              onClick={action.callback}
            >
              {action.label}
              <Icon name="arrowRight" size={15} />
            </button>
            {!action.callback && (
              <p className={styles.actionHint}>This action isn’t connected yet.</p>
            )}
          </div>
        )}
        {progress && !retained && (
          <div
            className={styles.skeleton}
            role="region"
            aria-label="Itinerary content loading"
            aria-busy="true"
          >
            <div aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** Import from a client controller to supply callbacks. No operation runs here. */
export function ItineraryPage({
  state,
  title,
  destination,
  preview,
  previewControls,
  ...actions
}: ItineraryPageProps) {
  const itinerary = "itinerary" in state ? state.itinerary : null;
  return (
    <ItineraryView
      itinerary={itinerary}
      title={title}
      destination={destination}
      preview={preview}
      previewControls={previewControls}
      previewMessage="You’re viewing a sample page state. Demo actions send no requests and don’t load, generate or save an itinerary."
    >
      <StatePanel state={state} {...actions} />
    </ItineraryView>
  );
}
