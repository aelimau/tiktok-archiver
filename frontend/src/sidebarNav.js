const STORAGE_KEY = 'tta-sidebar-collapsed';

const readStored = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'true') return true;
    if (stored === 'false') return false;
  } catch {
    /* private mode */
  }
  return null;
};

/** @returns {boolean} true = icon rail (compact) */
export function getInitialSidebarCollapsed() {
  const stored = readStored();
  if (stored !== null) return stored;
  return window.matchMedia('(max-width: 1023px)').matches;
}

export function setSidebarCollapsed(collapsed) {
  try {
    localStorage.setItem(STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    /* private mode */
  }
  return collapsed;
}