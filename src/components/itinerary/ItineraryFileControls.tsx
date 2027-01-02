"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Download, Upload, X, FileJson } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Itinerary } from "@/modules/itinerary/contract";
import { ItineraryDays } from "./ItineraryDays";
import styles from "./itinerary-files.module.css";

export type ItineraryExportState =
  | { kind: "available" }
  | { kind: "unavailable"; reason: string }
  | { kind: "exporting" }
  | { kind: "error" };

export type ImportPreview = {
  filename: string;
  itinerary: Itinerary;
  title: string;
  destination: string;
};
export type ItineraryImportState =
  | { kind: "closed" | "choose" }
  | { kind: "checking" | "invalid" | "unsupported" | "oversized"; filename: string }
  | ({ kind: "preview" | "saving" | "save-error" } & ImportPreview)
  | { kind: "success"; filename: string };

export type ItineraryFileActions = {
  onOpenImport?: () => void;
  onSelectFile?: (file: File) => void;
  onExport?: () => void;
  onConfirmReplace?: () => void;
  onCancelImport?: () => void;
  onRetryExport?: () => void;
  onRetryReplacement?: () => void;
};
type Props = ItineraryFileActions & {
  exportState: ItineraryExportState;
  importState: ItineraryImportState;
  demonstration?: boolean;
  previewControls?: ReactNode;
};

/** Supplied display states/callbacks only: never reads, validates or writes a file. */
export function ItineraryFileControls({
  exportState,
  importState,
  demonstration = false,
  previewControls,
  onOpenImport,
  onSelectFile,
  onExport,
  onConfirmReplace,
  onCancelImport,
  onRetryExport,
  onRetryReplacement,
}: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const open = importState.kind !== "closed";
  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) element.showModal();
    else if (!open && element?.open) {
      element.close();
      trigger.current?.focus({ preventScroll: true });
    }
  }, [open]);
  const replacement = "itinerary" in importState ? importState : null;
  const filename = "filename" in importState ? importState.filename : null;
  const progress = importState.kind === "checking" || importState.kind === "saving";
  const importError = {
    invalid: ["This file couldn’t be used.", "Choose a valid itinerary JSON file and try again."],
    unsupported: [
      "This file version isn’t supported.",
      "Choose an itinerary file in a supported format.",
    ],
    oversized: ["This file is too large.", "Choose a smaller itinerary JSON file."],
    "save-error": [
      "Your itinerary couldn’t be replaced.",
      "Your current itinerary is unchanged. You can retry the replacement or cancel.",
    ],
  }[importState.kind as "invalid" | "unsupported" | "oversized" | "save-error"];
  const exportAction = exportState.kind === "error" ? onRetryExport : onExport;

  return (
    <div className={styles.controls}>
      <div className={styles.buttons}>
        <button
          type="button"
          ref={trigger}
          className={styles.action}
          onClick={onOpenImport}
          disabled={!onOpenImport}
          aria-haspopup="dialog"
          aria-controls={`${id}-dialog`}
        >
          <Upload size={16} aria-hidden="true" />
          Import JSON
        </button>
        <button
          type="button"
          className={styles.action}
          onClick={exportAction}
          disabled={
            exportState.kind === "unavailable" || exportState.kind === "exporting" || !exportAction
          }
          aria-describedby={`${id}-export-status`}
        >
          <Download size={16} aria-hidden="true" />
          {exportState.kind === "exporting"
            ? "Exporting…"
            : exportState.kind === "error"
              ? "Retry export"
              : "Export JSON"}
        </button>
      </div>
      {!onOpenImport && <p className={styles.hint}>Import isn’t connected on this page yet.</p>}
      <p
        id={`${id}-export-status`}
        className={styles.hint}
        role={
          exportState.kind === "error"
            ? "alert"
            : exportState.kind === "exporting"
              ? "status"
              : undefined
        }
        aria-atomic="true"
      >
        {exportState.kind === "unavailable"
          ? exportState.reason
          : exportState.kind === "error"
            ? "Export failed. Your itinerary is unchanged."
            : exportState.kind === "exporting"
              ? demonstration
                ? "Sample export in progress. No download occurs."
                : "Preparing your export…"
              : !exportAction
                ? "Export isn’t connected on this page yet."
                : null}
      </p>
      <dialog
        ref={dialog}
        id={`${id}-dialog`}
        className={styles.dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
            ),
          ].filter((element) => element.getClientRects().length > 0);
          const first = controls[0],
            last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onCancel={(event) => {
          event.preventDefault();
          onCancelImport?.();
        }}
      >
        <div className={styles.dialogTop}>
          <div>
            <span className={styles.eyebrow}>IMPORT ITINERARY</span>
            <h2 id={`${id}-title`}>Review before replacing.</h2>
          </div>
          <button
            className={styles.iconButton}
            type="button"
            onClick={onCancelImport}
            disabled={!onCancelImport}
            aria-label="Close import"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p id={`${id}-description`} className={styles.description}>
          Choose a JSON file, then review its itinerary before continuing. Your current itinerary
          stays unchanged until replacement succeeds.
        </p>
        {previewControls}
        <div className={styles.chooser}>
          <FileJson size={22} aria-hidden="true" />
          <div className={styles.fileField}>
            <label htmlFor={`${id}-file`}>Choose itinerary JSON file</label>
            <input
              id={`${id}-file`}
              type="file"
              accept=".json,application/json"
              disabled={progress || !onSelectFile}
              aria-describedby={`${id}-file-hint ${id}-filename`}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) onSelectFile?.(file);
                event.currentTarget.value = "";
              }}
            />
            <p id={`${id}-filename`} className={styles.filename}>
              {filename ?? "No file selected."}
            </p>
          </div>
        </div>
        <p id={`${id}-file-hint`} className={styles.hint}>
          The JSON file filter is a selection hint. It does not confirm file validity.
        </p>
        {progress && (
          <p role="status" aria-atomic="true" className={styles.message}>
            {importState.kind === "checking"
              ? "Checking the selected file…"
              : "Replacing your itinerary…"}
            {demonstration && " Demonstration only; no file is processed or saved."}
          </p>
        )}
        {importError && (
          <div role="alert" aria-atomic="true" className={styles.error}>
            <h3>{importError[0]}</h3>
            <p>{importError[1]}</p>
          </div>
        )}
        {replacement && (
          <section className={styles.preview} aria-labelledby={`${id}-preview-title`}>
            <span className={styles.eyebrow}>
              {demonstration ? "SAMPLE FILE PREVIEW" : "FILE PREVIEW"}
            </span>
            <h3 id={`${id}-preview-title`}>{replacement.title}</h3>
            <p>
              {replacement.destination} · {replacement.itinerary.days.length} days
            </p>
            <ItineraryDays
              itinerary={replacement.itinerary}
              idPrefix={`${id}-import-`}
              ariaLabel="Imported itinerary preview"
            />
          </section>
        )}
        {importState.kind === "success" && (
          <div role="status" aria-atomic="true" className={styles.message}>
            <h3>
              {demonstration ? "Sample replacement complete." : "Your itinerary has been replaced."}
            </h3>
            <p>
              {demonstration
                ? "This demonstrates success only. Your displayed itinerary is unchanged; nothing was saved."
                : "You can close this review and return to your itinerary."}
            </p>
          </div>
        )}
        {replacement && (
          <div className={styles.warning}>
            <Icon name="info" size={18} />
            <div>
              <strong>You have one saved itinerary.</strong>
              <p>
                Replacing it overwrites your current itinerary. It does not add another saved trip.
              </p>
            </div>
          </div>
        )}
        <div className={styles.dialogActions}>
          <button
            type="button"
            className={styles.action}
            onClick={onCancelImport}
            disabled={!onCancelImport}
          >
            {importState.kind === "success" ? "Close review" : "Cancel"}
          </button>
          {(importState.kind === "preview" || importState.kind === "saving") && (
            <button
              type="button"
              className={`${styles.action} ${styles.primary}`}
              onClick={onConfirmReplace}
              disabled={importState.kind === "saving" || !onConfirmReplace}
            >
              {importState.kind === "saving" ? "Replacing…" : "Replace current itinerary"}
            </button>
          )}
          {importState.kind === "save-error" && (
            <button
              type="button"
              className={`${styles.action} ${styles.primary}`}
              onClick={onRetryReplacement}
              disabled={!onRetryReplacement}
            >
              Retry replacement
            </button>
          )}
        </div>
        {importState.kind === "saving" && (
          <p className={styles.hint}>
            Closing this review does not cancel a replacement already submitted.
          </p>
        )}
        {demonstration && (
          <p className={styles.demoNote}>
            Sample review only. No file processing, download or saved replacement.
          </p>
        )}
      </dialog>
    </div>
  );
}
