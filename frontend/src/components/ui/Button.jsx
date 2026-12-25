import React from "react";
import Icon from "./Icon";

const VARIANT_CLASS = {
  filled: "btn-filled",
  tonal: "btn-tonal",
  outlined: "btn-outlined",
  text: "btn-text",
  danger: "btn-danger",
  icon: "btn-icon",
};

export default function Button({
  variant = "tonal",
  icon,
  trailingIcon,
  loading = false,
  children,
  className = "",
  type = "button",
  ...props
}) {
  const classes = ["btn", VARIANT_CLASS[variant] || VARIANT_CLASS.tonal, className]
    .filter(Boolean)
    .join(" ");

  return (
    <button type={type} className={classes} aria-busy={loading || undefined} {...props}>
      {loading ? <span className="btn-spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={20} /> : null}
      {children}
      {trailingIcon ? <Icon name={trailingIcon} size={20} /> : null}
    </button>
  );
}
