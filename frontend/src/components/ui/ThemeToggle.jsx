import React from "react";
import Icon from "./Icon";

const OPTIONS = [
  { id: "light", label: "Light", icon: "light_mode" },
  { id: "dark", label: "Dark", icon: "dark_mode" },
  { id: "system", label: "System", icon: "contrast" },
];

export default function ThemeToggle({ preference, onChange }) {
  return (
    <div className="theme-toggle" role="group" aria-label="Color theme">
      {OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          className={preference === option.id ? "active" : ""}
          aria-pressed={preference === option.id}
          aria-label={`${option.label} theme`}
          title={`${option.label} theme`}
          onClick={() => onChange(option.id)}
        >
          <Icon name={option.icon} size={20} filled={preference === option.id} />
        </button>
      ))}
    </div>
  );
}
