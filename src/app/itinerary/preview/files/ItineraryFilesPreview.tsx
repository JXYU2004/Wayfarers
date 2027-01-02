"use client";

import { useState } from "react";
import type { Itinerary } from "@/modules/itinerary/contract";
import { ItineraryView } from "@/components/itinerary/ItineraryView";
import {
  ItineraryFileControls,
  type ItineraryExportState,
  type ItineraryImportState,
} from "@/components/itinerary/ItineraryFileControls";
import styles from "@/components/itinerary/itinerary-states.module.css";

const importCases = [
  ["closed", "Closed"],
  ["choose", "Choose a file"],
  ["checking", "Checking file"],
  ["invalid", "Invalid file"],
  ["unsupported", "Unsupported version"],
  ["oversized", "Oversized file"],
  ["preview", "Review before replacing"],
  ["saving", "Saving replacement"],
  ["save-error", "Recoverable save failure"],
  ["success", "Sample replacement complete"],
] as const;
type ImportKind = ItineraryImportState["kind"];

/** Explicit sample states only. Even selected files are never read or processed. */
export function ItineraryFilesPreview({ itinerary }: { itinerary: Itinerary }) {
  const [importKind, setImportKind] = useState<ImportKind>("closed");
  const [exportKind, setExportKind] = useState<ItineraryExportState["kind"]>("available");
  const [filename, setFilename] = useState("kyoto-itinerary.json");
  const [feedback, setFeedback] = useState({ count: 0, label: "" });
  const [longPreview, setLongPreview] = useState(false);
  function record(label: string) {
    setFeedback((previous) => ({ count: previous.count + 1, label }));
  }
  const previewItinerary = longPreview
    ? {
        days: Array.from({ length: 14 }, (_, i) => ({
          ...itinerary.days[0],
          date: `2027-04-${String(i + 3).padStart(2, "0")}`,
          additional_remarks: [
            ...itinerary.days[0].additional_remarks,
            `Wrapping sample: ${"LongUnbrokenReference".repeat(12)}`,
          ],
        })),
      }
    : itinerary;
  const preview = {
    filename,
    itinerary: previewItinerary,
    title: "Kyoto, day by day.",
    destination: "Kyoto, Japan",
  };
  const importState: ItineraryImportState =
    importKind === "preview" || importKind === "saving" || importKind === "save-error"
      ? { kind: importKind, ...preview }
      : importKind === "closed" || importKind === "choose"
        ? { kind: importKind }
        : { kind: importKind, filename };
  const exportState: ItineraryExportState =
    exportKind === "unavailable"
      ? { kind: "unavailable", reason: "Sample: no exportable itinerary is available." }
      : { kind: exportKind };
  function importPicker(id: string, label: string) {
    return (
      <div className={styles.previewPicker}>
        <label htmlFor={id}>{label}</label>
        <select
          id={id}
          value={importKind}
          onChange={(e) => setImportKind(e.target.value as ImportKind)}
        >
          {importCases.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </div>
    );
  }
  const callbackMessage = feedback.count
    ? `Demo action ${feedback.count}: ${feedback.label}. No file was processed, downloaded or saved.`
    : "Choose sample states to review the UI. No file is processed, downloaded or saved.";
  return (
    <ItineraryView
      itinerary={itinerary}
      title="Kyoto, day by day."
      destination="Kyoto, Japan"
      preview
      previewMessage="You’re viewing sample file controls. Selecting a file records its name only. No file is read, exported or saved, and the current sample itinerary stays unchanged."
      fileControls={
        <ItineraryFileControls
          exportState={exportState}
          importState={importState}
          demonstration
          onOpenImport={() => {
            record("Import opened");
            setImportKind("choose");
          }}
          onSelectFile={(file) => {
            record("File selected");
            setFilename(file.name);
            setImportKind("checking");
          }}
          onCancelImport={() => {
            record("Import cancelled or review closed");
            setImportKind("closed");
          }}
          onConfirmReplace={() => {
            record("Replacement confirmed");
            setImportKind("saving");
          }}
          onRetryReplacement={() => {
            record("Replacement retried");
            setImportKind("saving");
          }}
          onExport={() => {
            record("Export requested");
            setExportKind("exporting");
          }}
          onRetryExport={() => {
            record("Export retried");
            setExportKind("exporting");
          }}
          previewControls={
            <section className={styles.previewControls} aria-label="Import demonstration controls">
              {importPicker("dialog-import-sample", "Import demonstration state")}
              <label>
                <input
                  type="checkbox"
                  checked={longPreview}
                  onChange={(e) => setLongPreview(e.target.checked)}
                />{" "}
                Long import preview (14 days)
              </label>
              <p
                role="status"
                aria-label="Import demo action feedback"
                aria-atomic="true"
                className={styles.demoFeedback}
              >
                {callbackMessage}
              </p>
            </section>
          }
        />
      }
      previewControls={
        <section className={styles.previewControls} aria-label="File controls demonstration">
          <div className={styles.previewPicker}>
            <label htmlFor="export-sample">Preview an export state</label>
            <select
              id="export-sample"
              value={exportKind}
              onChange={(e) => setExportKind(e.target.value as ItineraryExportState["kind"])}
            >
              <option value="available">Available</option>
              <option value="unavailable">Unavailable</option>
              <option value="exporting">Export in progress</option>
              <option value="error">Export failed</option>
            </select>
          </div>
          {importPicker("page-import-sample", "Preview an import state")}
          <p
            role="status"
            aria-label="File demo action feedback"
            aria-atomic="true"
            className={styles.demoFeedback}
          >
            {callbackMessage}
          </p>
        </section>
      }
    />
  );
}
