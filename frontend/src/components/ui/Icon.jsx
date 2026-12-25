import React from "react";

export default function Icon({ name, filled = false, size = 24, className = "" }) {
  return (
    <span
      className={`icon${filled ? " icon-filled" : ""}${className ? ` ${className}` : ""}`}
      style={{ fontSize: size }}
      aria-hidden="true"
    >
      {name}
    </span>
  );
}
