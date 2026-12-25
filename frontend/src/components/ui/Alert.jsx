import React from "react";
import Icon from "./Icon";

const TONE_ICON = {
  error: "error",
  success: "check_circle",
  warning: "warning",
  info: "info",
};

export default function Alert({ tone = "info", children, action, role }) {
  const liveRole = role || (tone === "error" ? "alert" : "status");
  return (
    <div className={`alert alert-${tone}`} role={liveRole}>
      <Icon name={TONE_ICON[tone] || "info"} size={20} />
      <div className="alert-body">{children}</div>
      {action}
    </div>
  );
}
