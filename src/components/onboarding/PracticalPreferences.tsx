import {
  accommodationOptions,
  budgetOptions,
  travelTimeOptions,
  walkingOptions,
} from "@/lib/travel-options";
import type { StepProps } from "@/types/travel";
import { ChoiceGroup } from "@/components/ui/SelectCard";
import { Field, TextArea } from "@/components/ui/FormInput";

export function PracticalPreferences({ profile, update, errors }: StepProps) {
  return (
    <div className="step-body">
      <ChoiceGroup
        label="Budget preference"
        name="budget"
        options={budgetOptions}
        value={profile.budget}
        onChange={(value) => update("budget", value)}
      />
      <ChoiceGroup
        label="Accommodation preference"
        name="accommodation"
        options={accommodationOptions}
        value={profile.accommodation}
        onChange={(value) => update("accommodation", value)}
      />
      <div className="form-row">
        <Field label="Maximum daily travel time" htmlFor="dailyTravelTime">
          <div className="select-wrap">
            <select
              id="dailyTravelTime"
              className="form-input"
              value={profile.dailyTravelTime}
              onChange={(e) =>
                update("dailyTravelTime", e.target.value as typeof profile.dailyTravelTime)
              }
            >
              {travelTimeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="Walking preference" htmlFor="walking">
          <div className="select-wrap">
            <select
              id="walking"
              className="form-input"
              value={profile.walking}
              onChange={(e) => update("walking", e.target.value as typeof profile.walking)}
            >
              {walkingOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </Field>
      </div>
      <div className="form-divider" />
      <TextArea
        id="visitedPlaces"
        label="Previously visited places"
        value={profile.visitedPlaces}
        onChange={(value) => update("visitedPlaces", value)}
        placeholder="e.g. Tokyo, Nara"
        error={errors.visitedPlaces}
      />
      <TextArea
        id="avoidActivities"
        label="Activities to avoid"
        value={profile.avoidActivities}
        onChange={(value) => update("avoidActivities", value)}
        placeholder="e.g. Long hikes, crowded attractions"
        error={errors.avoidActivities}
      />
      <TextArea
        id="additionalInstructions"
        label="Additional practical instructions"
        value={profile.additionalInstructions}
        onChange={(value) => update("additionalInstructions", value)}
        placeholder="Dietary needs, accessibility considerations, a special occasion…"
        error={errors.additionalInstructions}
      />
    </div>
  );
}
