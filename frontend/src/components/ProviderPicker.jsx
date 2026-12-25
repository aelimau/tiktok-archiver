import React from "react";
import { Field } from "./ui/Field";

export default function ProviderPicker({ idPrefix, label = "Provider", providers, value, onChange, disabled = false }) {
  const fallbackId = `${idPrefix}-fallback`;
  return (
    <div className="provider-picker">
      <Field id={`${idPrefix}-provider`} label={label}>
        <select
          className="select-input"
          value={value.provider}
          onChange={(event) => onChange({ ...value, provider: event.target.value })}
          disabled={disabled || providers.length === 0}
        >
          {providers.map((provider) => (
            <option key={provider.id} value={provider.id}>{provider.label}</option>
          ))}
        </select>
      </Field>
      <label className="check-pill" htmlFor={fallbackId}>
        <input
          id={fallbackId}
          type="checkbox"
          checked={Boolean(value.fallback)}
          onChange={(event) => onChange({ ...value, fallback: event.target.checked })}
          disabled={disabled}
        />
        Fall back to other providers
      </label>
    </div>
  );
}
