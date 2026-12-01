import type { CSSProperties } from "react";
import { Icon } from "./Icon";

export function Slider({
  id,
  label,
  description,
  value,
  onChange,
  favourite,
  onToggleFavourite,
  favouriteDisabled,
}: {
  id: string;
  label: string;
  description: string;
  value: number;
  onChange: (value: number) => void;
  favourite: boolean;
  onToggleFavourite: () => void;
  favouriteDisabled: boolean;
}) {
  return (
    <div className={`interest-card ${favourite ? "favourite" : ""}`}>
      <div className="interest-card-top">
        <label htmlFor={id} className="interest-title">
          {label}
        </label>
        <button
          type="button"
          className={`star-button ${favourite ? "active" : ""}`}
          aria-label={`${favourite ? "Remove" : "Select"} ${label} ${favourite ? "from" : "as"} a top interest`}
          aria-pressed={favourite}
          disabled={favouriteDisabled}
          onClick={onToggleFavourite}
          title={
            favouriteDisabled ? "Unselect another favourite first" : "Choose as a top interest"
          }
        >
          <Icon name="star" size={19} />
        </button>
      </div>
      <p className="sr-only" id={`${id}-description`}>
        {description}
      </p>
      <div className="slider-row">
        <input
          id={id}
          type="range"
          min="0"
          max="10"
          step="1"
          aria-describedby={`${id}-description`}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ "--range-fill": `${value * 10}%` } as CSSProperties}
        />
        <output htmlFor={id}>
          {value}
          <span>/10</span>
        </output>
      </div>
    </div>
  );
}
