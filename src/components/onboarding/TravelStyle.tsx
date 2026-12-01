import {
  adventureOptions,
  freeTimeOptions,
  paceOptions,
  scheduleOptions,
  touristOptions,
} from "@/lib/travel-options";
import type { StepProps } from "@/types/travel";
import { ChoiceGroup } from "@/components/ui/SelectCard";
import { TextArea } from "@/components/ui/FormInput";

export function TravelStyle({ profile, update, errors }: StepProps) {
  return (
    <div className="step-body style-body">
      <ChoiceGroup
        label="Travel pace"
        name="pace"
        options={paceOptions}
        value={profile.pace}
        onChange={(value) => update("pace", value)}
      />
      <ChoiceGroup
        label="Adventure level"
        name="adventureLevel"
        options={adventureOptions}
        value={profile.adventureLevel}
        onChange={(value) => update("adventureLevel", value)}
      />
      <ChoiceGroup
        label="Tourist preference"
        name="touristPreference"
        options={touristOptions}
        value={profile.touristPreference}
        onChange={(value) => update("touristPreference", value)}
      />
      <ChoiceGroup
        label="Daily schedule"
        name="dailySchedule"
        options={scheduleOptions}
        value={profile.dailySchedule}
        onChange={(value) => update("dailySchedule", value)}
      />
      <ChoiceGroup
        label="Free time preference"
        name="freeTime"
        options={freeTimeOptions}
        value={profile.freeTime}
        onChange={(value) => update("freeTime", value)}
      />
      <TextArea
        id="styleNotes"
        label="Additional travel instructions"
        value={profile.styleNotes}
        onChange={(value) => update("styleNotes", value)}
        placeholder="e.g. Leave time for a long lunch"
        error={errors.styleNotes}
      />
    </div>
  );
}
