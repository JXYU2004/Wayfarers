import { useState } from "react";
import { interests, personalities } from "@/lib/travel-options";
import type { StepProps, TravelProfile } from "@/types/travel";
import { Slider } from "@/components/ui/Slider";

export function TravelInterests({ profile, update, errors }: StepProps) {
  const [preset, setPreset] = useState("");
  return (
    <div className="step-body">
      <div className="preset-area">
        <span className="field-label">
          Interest preset <span className="optional">Optional</span>
        </span>
        <div className="preset-options">
          {personalities.map((personality) => (
            <button
              key={personality.name}
              type="button"
              aria-pressed={preset === personality.name}
              className={`preset-chip ${preset === personality.name ? "selected" : ""}`}
              onClick={() => {
                setPreset(personality.name);
                update(
                  "interests",
                  Object.fromEntries(
                    interests.map((interest, index) => [interest.key, personality.scores[index]]),
                  ) as TravelProfile["interests"],
                );
                update("topInterests", [...personality.top]);
              }}
            >
              {personality.name}
            </button>
          ))}
        </div>
      </div>
      <div className="interest-instructions">
        <span>Star your three favourites</span>
        <strong>{profile.topInterests.length} of 3 selected</strong>
      </div>
      {errors.topInterests && (
        <p className="field-error" tabIndex={-1} role="alert">
          {errors.topInterests}
        </p>
      )}
      {errors.interests && (
        <p className="field-error" tabIndex={-1} role="alert">
          {errors.interests}
        </p>
      )}
      <p className="field-hint">
        Score each interest from 0 (no interest) to 10 (highest interest).
      </p>
      <div className="interests-grid">
        {interests.map((interest) => (
          <Slider
            key={interest.key}
            id={`interest-${interest.key}`}
            label={interest.title}
            description={interest.description}
            value={profile.interests[interest.key]}
            onChange={(value) => {
              update("interests", { ...profile.interests, [interest.key]: value });
              setPreset("");
            }}
            favourite={profile.topInterests.includes(interest.key)}
            favouriteDisabled={
              profile.topInterests.length === 3 && !profile.topInterests.includes(interest.key)
            }
            onToggleFavourite={() => {
              update(
                "topInterests",
                profile.topInterests.includes(interest.key)
                  ? profile.topInterests.filter((item) => item !== interest.key)
                  : [...profile.topInterests, interest.key],
              );
              setPreset("");
            }}
          />
        ))}
      </div>
    </div>
  );
}
