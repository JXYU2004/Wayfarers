import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon } from "./Icon";

export function Field({
  label,
  required,
  optional,
  error,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  required?: boolean;
  optional?: boolean;
  error?: string;
  hint?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {required && (
          <span className="required" aria-label="required">
            *
          </span>
        )}
        {optional && <span className="optional">Optional</span>}
      </label>
      {children}
      {error ? (
        <p
          id={htmlFor ? `${htmlFor}-error` : undefined}
          className="field-error"
          tabIndex={-1}
          role="alert"
        >
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint">{hint}</p>
      ) : null}
    </div>
  );
}

interface FormInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  icon?: string;
  error?: string;
  hint?: string;
}

export function FormInput({ label, icon, error, hint, id, required, ...props }: FormInputProps) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Field label={label} required={required} htmlFor={inputId} error={error} hint={hint}>
      <div className={`input-wrap ${error ? "invalid" : ""}`}>
        {icon && <Icon name={icon} className="input-icon" size={17} />}
        <input
          id={inputId}
          className={`form-input ${icon ? "has-icon" : ""}`}
          required={required}
          aria-invalid={!!error}
          aria-describedby={error ? `${inputId}-error` : undefined}
          {...props}
        />
      </div>
    </Field>
  );
}

export function TextArea({
  label,
  id,
  value,
  onChange,
  placeholder,
  error,
}: {
  label: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  error?: string;
}) {
  return (
    <Field label={label} optional htmlFor={id} error={error}>
      <textarea
        id={id}
        className="form-textarea"
        maxLength={2000}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={3}
      />
      <span className="character-count">{value.length.toLocaleString()} / 2,000</span>
    </Field>
  );
}
