"use client";

import Link from "next/link";
import { useId, useRef, useState, type ReactNode } from "react";
import { MessageCircle, X } from "lucide-react";
import { BrandMark, Icon } from "@/components/ui/Icon";
import { JourneyNavigation } from "@/components/navigation/JourneyNavigation";
import type { Itinerary } from "@/modules/itinerary/contract";
import { ItineraryDays } from "./ItineraryDays";
import { ItineraryFileControls } from "./ItineraryFileControls";
import styles from "./itinerary.module.css";

type ItineraryViewProps = {
  itinerary: Itinerary | null;
  title: string;
  destination: string;
  preview?: boolean;
  previewMessage?: string;
  previewControls?: ReactNode;
  fileControls?: ReactNode;
  children?: ReactNode;
};
function calendarDate(value: string) {
  return new Date(`${value}T00:00:00Z`);
}
function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(calendarDate(value));
}

/** Presentation only: callers supply validated content and controlled file actions. */
export function ItineraryView({
  itinerary,
  title,
  destination,
  preview = false,
  previewMessage = "You’re viewing a sample plan for layout review. It hasn’t been generated or saved for your trip.",
  previewControls,
  fileControls,
  children,
}: ItineraryViewProps) {
  const [chatOpen, setChatOpen] = useState(false);
  const chatId = useId();
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const chatHeading = useRef<HTMLHeadingElement>(null);
  const range = itinerary
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
        .formatRange(
          calendarDate(itinerary.days[0].date),
          calendarDate(itinerary.days[itinerary.days.length - 1].date),
        )
        .replace(/\s/g, " ")
    : null;
  function closeChat() {
    setChatOpen(false);
    chatTrigger.current?.focus({ preventScroll: true });
  }
  function toggleChat() {
    if (chatOpen) closeChat();
    else {
      setChatOpen(true);
      requestAnimationFrame(() => {
        chatHeading.current?.focus({ preventScroll: true });
        if (window.matchMedia("(max-width:1199px)").matches)
          chatHeading.current?.scrollIntoView({ block: "start" });
      });
    }
  }
  return (
    <div className={styles.page}>
      <a className="skip-link" href="#itinerary-content">
        Skip to itinerary
      </a>
      <aside className={styles.sidebar} aria-label="Itinerary navigation">
        <Link
          href="/"
          prefetch={false}
          className={`brand ${styles.brand}`}
          aria-label="Wayfarers home"
        >
          <BrandMark />
          <span>WAYFARERS</span>
        </Link>
        <div className={styles.sidebarIntro}>
          <span className={styles.eyebrow}>YOUR JOURNEY</span>
          <p>{destination}</p>
          <span className={styles.sidebarDates}>{range}</span>
        </div>
        <nav className={styles.dayNavigation} aria-label="Itinerary days">
          <span className={styles.navigationLabel}>AT A GLANCE</span>
          {itinerary?.days.map((day, index) => (
            <a key={day.date} className={styles.dayLink} href={`#day-${day.date}`}>
              <span className={styles.dayNumber}>{String(index + 1).padStart(2, "0")}</span>
              <span>
                <strong>Day {index + 1}</strong>
                <span>{dateLabel(day.date)}</span>
              </span>
              <Icon name="arrowRight" size={14} />
            </a>
          ))}
          {!itinerary && (
            <a className={styles.dayLink} href="#itinerary-state">
              <Icon name="route" size={18} />
              <span>
                <strong>Itinerary overview</strong>
                <span>Your next steps</span>
              </span>
            </a>
          )}
        </nav>
        <div className={styles.sidebarFooter}>
          <Icon name="compass" size={23} />
          <p>
            A little structure.
            <br />
            Room to explore.
          </p>
        </div>
      </aside>
      <main id="itinerary-content" className={styles.main} tabIndex={-1}>
        <div className={styles.utilityBar}>
          <Link href="/recommendations" prefetch={false} className={styles.backLink}>
            <Icon name="arrowLeft" size={16} />
            Back to Discover places
          </Link>
          <div className={styles.journeyNavigation}>
            <JourneyNavigation current="itinerary" />
          </div>
        </div>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>YOUR DAILY ITINERARY</span>
            <h1>{title}</h1>
            <div className={styles.tripDetails}>
              <span>
                <Icon name="mapPin" size={16} />
                {destination}
              </span>
              {itinerary && (
                <>
                  <span>
                    <Icon name="calendar" size={16} />
                    {range}
                  </span>
                  <span>
                    {itinerary.days.length} {itinerary.days.length === 1 ? "day" : "days"}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className={styles.headerActions}>
            {fileControls ?? (
              <ItineraryFileControls
                exportState={{
                  kind: "unavailable",
                  reason: "Export isn’t connected on this page yet.",
                }}
                importState={{ kind: "closed" }}
              />
            )}
            {preview && <span className={styles.previewBadge}>Sample itinerary</span>}
          </div>
        </header>
        {preview && (
          <div role="note" aria-label="Sample preview" className={styles.previewNotice}>
            <Icon name="info" size={18} />
            <p>{previewMessage}</p>
          </div>
        )}
        {previewControls}
        <div className={`${styles.workspace} ${chatOpen ? styles.chatOpen : ""}`}>
          <div className={styles.planColumn}>
            {children}
            {itinerary && <ItineraryDays itinerary={itinerary} />}
          </div>
          <section
            id={chatId}
            className={styles.chatPanel}
            aria-labelledby={`${chatId}-heading`}
            hidden={!chatOpen}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeChat();
              }
            }}
          >
            <div className={styles.chatTop}>
              <h2 id={`${chatId}-heading`} ref={chatHeading} tabIndex={-1}>
                <MessageCircle size={18} aria-hidden="true" />
                Itinerary chat
              </h2>
              <button
                type="button"
                className={styles.closeChat}
                onClick={closeChat}
                aria-label="Collapse itinerary chat"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className={styles.chatBody}>
              <span className={styles.comingLater}>Coming later</span>
              <h3>
                A little help,
                <br />
                as you explore.
              </h3>
              <p>
                A future space to discuss your plan and request changes. Chat isn’t available in
                this preview.
              </p>
              <p className={styles.chatHint}>Your current plan stays available as you chat.</p>
            </div>
            <div className={styles.chatComposer}>
              <span>Ask about your itinerary…</span>
              <p>Chat is not connected yet.</p>
            </div>
          </section>
        </div>
        <footer className={styles.footer}>
          <BrandMark />
          <span>Good journeys begin with a little inspiration.</span>
        </footer>
      </main>
      <div className={styles.chatDock}>
        <button
          type="button"
          ref={chatTrigger}
          className={styles.chatToggle}
          aria-expanded={chatOpen}
          aria-controls={chatId}
          onClick={toggleChat}
        >
          <MessageCircle size={18} aria-hidden="true" />
          {chatOpen ? "Collapse chat" : "Itinerary chat"}
        </button>
      </div>
    </div>
  );
}
