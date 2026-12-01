interface Option<T extends string> {
  value: T;
  label: string;
  description?: string;
  icon?: string;
}

export function ChoiceGroup<T extends string>({
  label,
  name,
  options,
  value,
  onChange,
  variant = "default",
}: {
  label: string;
  name: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  variant?: "default" | "compact" | "detailed";
}) {
  return (
    <fieldset className="choice-field">
      <legend className="field-label">{label}</legend>
      <div
        className={`choice-group choice-${variant}`}
        style={{ "--option-count": options.length } as React.CSSProperties}
      >
        {options.map((option) => (
          <label
            key={option.value}
            className={`select-card ${value === option.value ? "selected" : ""}`}
          >
            <input
              className="sr-only"
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className="select-card-copy">
              <span>{option.label}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
