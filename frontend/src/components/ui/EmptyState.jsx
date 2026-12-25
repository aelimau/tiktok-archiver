import React from "react";
import Icon from "./Icon";

export default function EmptyState({ icon = "inbox", title, children, actions, compact = false }) {
  return (
    <div className={`empty-state${compact ? " compact" : ""}`}>
      <span className="empty-state-icon">
        <Icon name={icon} size={28} />
      </span>
      {title ? <h2>{title}</h2> : null}
      {children}
      {actions ? <div className="empty-state-actions">{actions}</div> : null}
    </div>
  );
}
