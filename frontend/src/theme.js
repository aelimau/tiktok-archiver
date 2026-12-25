const STORAGE_KEY = "tta-theme";

export function getStoredThemePreference() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    /* private mode */
  }
  return "system";
}

export function resolveTheme(preference = getStoredThemePreference()) {
  if (preference === "light" || preference === "dark") return preference;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(preference = getStoredThemePreference()) {
  const resolved = resolveTheme(preference);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePreference = preference;
  document.documentElement.style.colorScheme = resolved;
  const themeColor = resolved === "dark" ? "#101413" : "#f6f8f6";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColor);
  return resolved;
}

export function setThemePreference(preference) {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    /* private mode */
  }
  return applyTheme(preference);
}

export function subscribeSystemTheme(onChange) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = () => {
    if (getStoredThemePreference() === "system") onChange(applyTheme("system"));
  };
  media.addEventListener("change", handler);
  return () => media.removeEventListener("change", handler);
}
