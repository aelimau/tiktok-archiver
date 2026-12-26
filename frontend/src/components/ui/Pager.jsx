import React from "react";
import Button from "./Button";

// Previous/Next controls for a paged list. Hidden when everything fits on one page.
export default function Pager({ label, page, pageSize, total, onPage }) {
  if (total <= pageSize) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="pagination-controls" aria-label={`${label} pages`}>
      <Button variant="outlined" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <span className="pagination-label">{page} / {totalPages}</span>
      <Button variant="outlined" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</Button>
    </nav>
  );
}