import { steps } from "../travel-options";
import { Icon } from "@/components/ui/Icon";

export function ProgressIndicator({
  current,
  furthestStep,
  onNavigate,
}: {
  current: number;
  furthestStep: number;
  onNavigate: (step: number) => void;
}) {
  return (
    <nav className="progress-nav" aria-label="Trip profile progress">
      <ol>
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={index === current ? "current" : index < current ? "complete" : ""}
          >
            <button
              type="button"
              onClick={() => onNavigate(index)}
              disabled={index > furthestStep}
              aria-current={index === current ? "step" : undefined}
              aria-label={`Step ${index + 1}: ${step.title}`}
            >
              <span className="step-number">
                {index < current ? <Icon name="check" size={16} /> : index + 1}
              </span>
              <span className="step-title">{step.title}</span>
            </button>
          </li>
        ))}
      </ol>
      {current === steps.length && (
        <span className="sr-only" aria-current="step">
          Review
        </span>
      )}
    </nav>
  );
}
