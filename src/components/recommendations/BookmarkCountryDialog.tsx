import { useEffect, useRef } from "react";
import { countries } from "@/modules/travel-profile/contract";
import { useRecommendationCollections } from "./RecommendationCollectionProvider";
import styles from "./recommendations.module.css";

export function BookmarkCountryDialog() {
  const { draft, busy, history, setCountry, cancelSave, confirmSave } =
    useRecommendationCollections();
  const dialog = useRef<HTMLDialogElement>(null);
  const country = useRef<HTMLSelectElement>(null);
  const draftId = draft?.place.id;
  useEffect(() => {
    if (draftId) {
      dialog.current?.showModal();
      country.current?.focus();
    }
  }, [draftId]); // Country/error changes keep the same open confirmation.
  if (!draft) return null;
  const suggestions =
    history.find(({ id }) => id === draft.place.source?.generationId)?.destinations ?? [];
  return (
    <dialog
      ref={dialog}
      className={styles.bookmarkDialog}
      aria-labelledby="bookmark-country-title"
      aria-describedby="bookmark-country-description"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else cancelSave();
      }}
    >
      <h2 id="bookmark-country-title">Save {draft.place.name}?</h2>
      <p id="bookmark-country-description">Confirm the country for this saved place.</p>
      {suggestions.length > 0 && <p>Trip destinations: {suggestions.join(", ")}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          confirmSave();
        }}
      >
        <label htmlFor="bookmark-country">Country</label>
        <select
          ref={country}
          id="bookmark-country"
          value={draft.country}
          required
          disabled={Boolean(busy) || draft.unavailable}
          onChange={(event) => setCountry(event.target.value)}
        >
          <option value="">Choose a country</option>
          {countries.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {draft.error && <p role="alert">{draft.error}</p>}
        <div className={styles.dialogActions}>
          <button
            type="button"
            className={styles.textButton}
            disabled={Boolean(busy)}
            onClick={cancelSave}
          >
            {draft.unavailable ? "Choose another collection" : "Cancel"}
          </button>
          <button
            type="submit"
            className={styles.bookmarkPrimaryButton}
            disabled={Boolean(busy) || draft.unavailable || !countries.includes(draft.country)}
          >
            {busy === "save" ? "Saving…" : draft.error ? "Retry saving bookmark" : "Save bookmark"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
