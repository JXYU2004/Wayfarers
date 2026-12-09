import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import countries from "../countries.json";
import type { StepProps } from "../types";
import { companions, transportOptions, tripDuration } from "../travel-options";
import { Field, FormInput } from "@/components/ui/FormInput";
import { ChoiceGroup } from "@/components/ui/SelectCard";
import { Icon } from "@/components/ui/Icon";

export function TripDetails({ profile, update, errors }: StepProps) {
  const [destination, setDestination] = useState("");
  const [destinationError, setDestinationError] = useState("");
  const [countriesOpen, setCountriesOpen] = useState(false);
  const [activeCountry, setActiveCountry] = useState(-1);
  const countryList = useRef<HTMLUListElement>(null);
  const matchingCountries = countries.filter(
    (country) =>
      !profile.destinations.includes(country) &&
      country.toLowerCase().startsWith(destination.trim().toLowerCase()),
  );
  useEffect(() => {
    if (countriesOpen && activeCountry >= 0)
      countryList.current?.children[activeCountry]?.scrollIntoView({ block: "nearest" });
  }, [activeCountry, countriesOpen]);
  const duration = tripDuration(profile.departureDate, profile.returnDate);
  function addDestination(value = destination) {
    if (!value.trim()) return;
    const clean = countries.find((country) => country.toLowerCase() === value.trim().toLowerCase());
    if (!clean) {
      setDestinationError("Choose a country from the list.");
      return;
    }
    if (profile.destinations.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      setDestinationError("This destination is already on your list.");
      return;
    }
    if (profile.destinations.length >= 10) {
      setDestinationError("You can add up to 10 destinations.");
      return;
    }
    update("destinations", [...profile.destinations, clean]);
    setDestination("");
    setDestinationError("");
    setCountriesOpen(false);
    setActiveCountry(-1);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setCountriesOpen(true);
      setActiveCountry((current) => {
        if (!matchingCountries.length) return -1;
        if (event.key === "ArrowDown") return (current + 1) % matchingCountries.length;
        return current <= 0 ? matchingCountries.length - 1 : current - 1;
      });
    } else if (event.key === "Escape") {
      event.preventDefault();
      setCountriesOpen(false);
      setActiveCountry(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      addDestination(
        countriesOpen && activeCountry >= 0 ? matchingCountries[activeCountry] : destination,
      );
    } else if (
      event.key === "Tab" &&
      !event.shiftKey &&
      countriesOpen &&
      destination.trim() &&
      matchingCountries.length
    ) {
      // Accept the suggestion without preventing normal forward Tab navigation.
      addDestination(matchingCountries[activeCountry >= 0 ? activeCountry : 0]);
    }
  }
  return (
    <div className="step-body">
      <FormInput
        id="tripName"
        label="Trip name"
        required
        value={profile.tripName}
        onChange={(event) => update("tripName", event.target.value)}
        error={errors.tripName}
        placeholder="e.g. Japan Trip"
      />
      <Field
        label="Destinations"
        required
        htmlFor="destination"
        error={destinationError || errors.destinations}
      >
        {profile.destinations.length > 0 && (
          <div className="destination-tags">
            {profile.destinations.map((item) => (
              <span className="destination-tag" key={item}>
                {item}
                <button
                  type="button"
                  aria-label={`Remove ${item}`}
                  onClick={() =>
                    update(
                      "destinations",
                      profile.destinations.filter((place) => place !== item),
                    )
                  }
                >
                  <Icon name="x" size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div
          className={`input-wrap destination-input ${errors.destinations || destinationError ? "invalid" : ""}`}
          onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget)) return;
            setCountriesOpen(false);
            setActiveCountry(-1);
            addDestination();
          }}
        >
          <input
            id="destination"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={countriesOpen}
            aria-controls="destination-countries"
            aria-activedescendant={
              countriesOpen && activeCountry >= 0 ? `country-option-${activeCountry}` : undefined
            }
            autoComplete="off"
            className="form-input"
            value={destination}
            maxLength={120}
            placeholder={
              profile.destinations.length ? "Add another destination" : "Search countries"
            }
            onChange={(e) => {
              setDestination(e.target.value);
              setDestinationError("");
              setCountriesOpen(true);
              setActiveCountry(-1);
            }}
            onFocus={() => setCountriesOpen(true)}
            onClick={() => setCountriesOpen(true)}
            onKeyDown={onKeyDown}
            aria-invalid={!!(errors.destinations || destinationError)}
            aria-describedby={
              errors.destinations || destinationError ? "destination-error" : undefined
            }
          />
          <button
            className="destination-add"
            type="button"
            aria-label="Add destination"
            onClick={() => addDestination()}
            disabled={
              !countries.some(
                (country) => country.toLowerCase() === destination.trim().toLowerCase(),
              )
            }
          >
            <Icon name="plus" size={18} />
          </button>
          {countriesOpen && (
            <div className="country-dropdown">
              <ul
                id="destination-countries"
                role="listbox"
                tabIndex={-1}
                aria-label="Countries"
                ref={countryList}
              >
                {matchingCountries.map((country, index) => (
                  <li
                    id={`country-option-${index}`}
                    key={country}
                    role="option"
                    tabIndex={-1}
                    aria-selected={activeCountry === index}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => addDestination(country)}
                    onMouseEnter={() => setActiveCountry(index)}
                  >
                    {country}
                  </li>
                ))}
              </ul>
              {!matchingCountries.length && (
                <p className="country-empty" role="status">
                  No matching countries.
                </p>
              )}
            </div>
          )}
        </div>
        <div className="suggestions">
          <span>Quick add</span>
          {["Japan", "Italy", "Indonesia"].map((place) => (
            <button
              key={place}
              type="button"
              onClick={() => addDestination(place)}
              disabled={profile.destinations.includes(place)}
            >
              {place}
            </button>
          ))}
        </div>
      </Field>

      <div className="form-row">
        <FormInput
          id="departureDate"
          label="Departure date"
          type="date"
          required
          value={profile.departureDate}
          onChange={(e) => update("departureDate", e.target.value)}
          error={errors.departureDate}
        />
        <FormInput
          id="returnDate"
          label="Return date"
          type="date"
          required
          min={profile.departureDate || undefined}
          value={profile.returnDate}
          onChange={(e) => update("returnDate", e.target.value)}
          error={errors.returnDate}
        />
      </div>
      {duration && (
        <p className="duration-note" role="status">
          <strong>
            {duration.days} days, {duration.nights} {duration.nights === 1 ? "night" : "nights"}
          </strong>
        </p>
      )}

      <div className="traveller-row">
        <div>
          <label className="field-label" htmlFor="travellers">
            Number of travellers
            <span className="required" aria-label="required">
              *
            </span>
          </label>
        </div>
        <div className="number-stepper">
          <button
            type="button"
            aria-label="Fewer travellers"
            disabled={profile.travellers <= 1}
            onClick={() => update("travellers", profile.travellers - 1)}
          >
            <Icon name="minus" size={16} />
          </button>
          <input
            id="travellers"
            type="number"
            min={1}
            max={50}
            required
            aria-invalid={!!errors.travellers}
            aria-describedby={errors.travellers ? "travellers-error" : undefined}
            aria-label="Number of travellers"
            value={profile.travellers}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (n >= 1 && n <= 50) update("travellers", Math.floor(n));
            }}
          />
          <button
            type="button"
            aria-label="More travellers"
            disabled={profile.travellers >= 50}
            onClick={() => update("travellers", profile.travellers + 1)}
          >
            <Icon name="plus" size={16} />
          </button>
        </div>
      </div>
      {errors.travellers && (
        <p id="travellers-error" className="field-error" tabIndex={-1} role="alert">
          {errors.travellers}
        </p>
      )}
      <ChoiceGroup
        label="Travel companions"
        name="companions"
        options={companions}
        value={profile.companions}
        onChange={(value) => {
          update("companions", value);
          if (value === "solo") update("travellers", 1);
        }}
      />
      <div className="form-divider" />
      <div className="form-row">
        <FormInput
          id="startingLocation"
          label="Starting location"
          placeholder="e.g. Tokyo, Japan"
          required
          maxLength={120}
          value={profile.startingLocation}
          onChange={(e) => update("startingLocation", e.target.value)}
          error={errors.startingLocation}
        />
        <FormInput
          id="endingLocation"
          label="Ending location"
          placeholder="e.g. Osaka, Japan"
          required
          maxLength={120}
          value={profile.endingLocation}
          onChange={(e) => update("endingLocation", e.target.value)}
          error={errors.endingLocation}
        />
      </div>
      <ChoiceGroup
        label="Transport preference"
        name="transport"
        options={transportOptions}
        value={profile.transport}
        onChange={(value) => update("transport", value)}
      />
    </div>
  );
}
