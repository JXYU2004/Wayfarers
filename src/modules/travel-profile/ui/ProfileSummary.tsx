import type { ReactNode } from "react";
import {
  accommodationOptions,
  adventureOptions,
  budgetOptions,
  companions,
  formatDate,
  freeTimeOptions,
  interests,
  optionLabel,
  paceOptions,
  scheduleOptions,
  touristOptions,
  transportOptions,
  travelTimeOptions,
  tripDuration,
  walkingOptions,
} from "../travel-options";
import type { TravelProfile } from "../types";
import { Icon } from "@/components/ui/Icon";

function Section({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: ReactNode;
}) {
  return (
    <section className="summary-section">
      <div className="summary-section-title">
        <h3>{title}</h3>
        <button type="button" onClick={onEdit}>
          Edit<span className="sr-only"> {title}</span>
          <Icon name="arrowRight" size={14} />
        </button>
      </div>
      {children}
    </section>
  );
}
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="summary-detail">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function ProfileSummary({
  profile: p,
  onEdit,
}: {
  profile: TravelProfile;
  onEdit: (step: number) => void;
}) {
  const duration = tripDuration(p.departureDate, p.returnDate);
  return (
    <div className="step-body summary-body">
      <Section title="Trip details" onEdit={() => onEdit(0)}>
        <dl className="summary-grid">
          <Detail label="Trip name">{p.tripName}</Detail>
          <Detail label="Destinations">{p.destinations.join(" → ")}</Detail>
          <Detail label="Your dates">
            {formatDate(p.departureDate)} – {formatDate(p.returnDate)}
            {duration && (
              <small>
                {duration.days} days · {duration.nights} nights
              </small>
            )}
          </Detail>
          <Detail label="Travelling with">
            {p.travellers} {p.travellers === 1 ? "traveller" : "travellers"} ·{" "}
            {optionLabel(companions, p.companions)}
          </Detail>
          <Detail label="Getting around">{optionLabel(transportOptions, p.transport)}</Detail>
          <Detail label="Starting location">{p.startingLocation}</Detail>
          <Detail label="Ending location">{p.endingLocation}</Detail>
        </dl>
      </Section>
      <Section title="Travel interests" onEdit={() => onEdit(1)}>
        <div className="summary-interest-list">
          {interests.map((interest) => (
            <div key={interest.key}>
              <span>
                {p.topInterests.includes(interest.key) && (
                  <>
                    <Icon name="star" size={12} />
                    <span className="sr-only">Favourite: </span>
                  </>
                )}
                {interest.title}
              </span>
              <div className="summary-meter">
                <span style={{ width: `${p.interests[interest.key] * 10}%` }} />
              </div>
              <strong>
                {p.interests[interest.key]}
                <small>/10</small>
              </strong>
            </div>
          ))}
        </div>
        <p className="field-hint summary-favourites">
          <Icon name="star" size={12} />
          Your three favourites are marked with a star.
        </p>
      </Section>
      <Section title="Travel style" onEdit={() => onEdit(2)}>
        <dl className="summary-grid">
          <Detail label="Travel pace">{optionLabel(paceOptions, p.pace)}</Detail>
          <Detail label="Adventure level">{optionLabel(adventureOptions, p.adventureLevel)}</Detail>
          <Detail label="Places you prefer">
            {optionLabel(touristOptions, p.touristPreference)}
          </Detail>
          <Detail label="Daily schedule">{optionLabel(scheduleOptions, p.dailySchedule)}</Detail>
          <Detail label="Free time">{optionLabel(freeTimeOptions, p.freeTime)}</Detail>
          {p.styleNotes && <Detail label="Additional travel instructions">{p.styleNotes}</Detail>}
        </dl>
      </Section>
      <Section title="Practical preferences" onEdit={() => onEdit(3)}>
        <dl className="summary-grid">
          <Detail label="Budget preference">{optionLabel(budgetOptions, p.budget)}</Detail>
          <Detail label="Accommodation">
            {optionLabel(accommodationOptions, p.accommodation)}
          </Detail>
          <Detail label="Daily travelling time">
            {optionLabel(travelTimeOptions, p.dailyTravelTime)}
          </Detail>
          <Detail label="Walking">{optionLabel(walkingOptions, p.walking)}</Detail>
          {p.visitedPlaces && <Detail label="Previously visited">{p.visitedPlaces}</Detail>}
          {p.avoidActivities && <Detail label="Prefer to avoid">{p.avoidActivities}</Detail>}
          {p.additionalInstructions && (
            <Detail label="Additional practical instructions">{p.additionalInstructions}</Detail>
          )}
        </dl>
      </Section>
    </div>
  );
}
