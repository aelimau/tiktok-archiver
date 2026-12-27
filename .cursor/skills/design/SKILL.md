---
name: design
description: >-
  Applies Google Material Design 3 and M3 Expressive when designing or
  implementing UI—color roles, typography, shape, elevation, layout
  breakpoints, motion, and usability. Use when building or reviewing
  frontend screens, components, CSS, tokens, themes, accessibility, or when
  the user mentions Material 3, M3, design system, or visual polish.
---

# Material Design 3 (project design skill)

**Primary references** (consult when unsure; prefer live docs over memory):

- [Material Design 3](https://m3.material.io/)
- [Usability](https://m3.material.io/foundations/usability/overview)
- [Color](https://m3.material.io/styles/color/overview)
- [Typography](https://m3.material.io/styles/typography/overview)
- [Shape principles](https://m3.material.io/styles/shape/overview-principles)
- [Elevation](https://m3.material.io/styles/elevation/overview)
- [Layout breakpoints](https://m3.material.io/foundations/layout/breakpoints)
- [Motion (physics system)](https://m3.material.io/styles/motion/overview)
- [Expressive design research](https://design.google/library/expressive-material-design-google-research)

Deep token tables and role cheat-sheets: [reference.md](reference.md).

## Philosophy

1. **Material 3 is the source of truth** for hierarchy, components, motion, and adaptive layout. **M3 Expressive** adds emotion and usability through color, shape, size, containment, and motion—but expressive tactics are **tools**, not defaults on every surface.
2. **Function before flourish.** Research shows expressive UI improves findability and preference when applied to **primary goals**; breaking familiar patterns or removing labels hurts usability regardless of visual appeal.
3. **Tokens, not one-offs.** UI uses **roles** (`primary`, `on-surface`, `surface-container-high`, type scale tokens, shape radii, elevation). Do not sprinkle raw hex or ad-hoc font sizes in components.
4. **Accessible by default.** Usability (efficiency, errors, learnability, memorability, satisfaction) and accessibility (perceivable, operable, understandable, robust) overlap but are not identical—meet contrast, touch targets, focus, and screen-reader semantics even when dialing up expression.

## This repo

| Area | Location |
|------|----------|
| Design tokens | `frontend/src/styles/tokens.css` |
| Primitives & components | `frontend/src/styles/primitives.css`, `frontend/src/components/ui/` |
| Theme (light/dark/system) | `frontend/src/theme.js`, `html[data-theme]` |
| Icons | Material Symbols Rounded via `Icon.jsx` |
| Typeface | Source Sans 3 (project choice; maps to M3 type **roles**, not necessarily Roboto/Google Sans Flex) |

Motion in tokens uses a **standard** (utilitarian) scheme. Prefer that for admin/archival tooling; switch toward **expressive** springs only for hero moments if product direction changes.

When changing visual design, edit **tokens first**, then primitives/pages—avoid duplicating token values in JSX or page CSS.

## Agent workflow

### New screen or feature UI

1. **User goal** — Name primary, secondary, and tertiary goals for the view (one primary task per screen when possible).
2. **Breakpoint** — Design compact first; plan pane count and nav pattern for expanded+ ([breakpoints](https://m3.material.io/foundations/layout/breakpoints)).
3. **Scaffold** — App bar, navigation (bar / rail / drawer), content panes, FAB or toolbar actions per breakpoint table in reference.
4. **Hierarchy** — Apply usability tactics in order: size → color contrast → typography role → containment → shape (see checklist below).
5. **Components** — Reuse `frontend/src/components/ui/*` (Button variants: filled, tonal, outlined, text, danger, icon).
6. **States** — Hover, focus, pressed, disabled, error; use `--md-sys-state-*` mixes and visible focus rings.
7. **Verify** — Contrast, 48px min touch where possible, keyboard order, `aria-*` on icon-only controls, reduced motion respect (`prefers-reduced-motion`).

### Reviewing existing UI

Score against:

- [ ] Primary action is largest and highest-contrast among actions on the view
- [ ] No more than one or two expressive tactics competing on the same focal area
- [ ] Surfaces use tone ladder (`surface-container-*`), not arbitrary grays
- [ ] Elevation: tonal separation default; shadows mainly overlays/dialogs (`--elevation-*`)
- [ ] Type styles match roles (title for sections, body for copy, label for controls)
- [ ] Layout margins: 16px compact, 24px medium+ (map to `--space-4` / `--space-5`)
- [ ] Patterns match M3 component behavior (dialogs vs bottom sheets on compact, etc.)

## Usability & expressive tactics (M3 Expressive)

From [usability overview](https://m3.material.io/foundations/usability/overview) and [Google research](https://design.google/library/expressive-material-design-google-research):

| Tactic | Use for | Avoid |
|--------|---------|--------|
| **Size** | Primary CTA largest on screen | Oversizing everything |
| **Color** | Primary/secondary contrast for key actions | Many similar hues fighting |
| **Containment** | Group related fields, filters, metadata | Nesting too many bordered boxes |
| **Typography** | Role = importance; emphasized styles for highlights only | Random weights/sizes |
| **Shape** | Delight, interaction feedback, decorative media crops | Assigning fixed meaning to one shape |
| **Motion** | State change, progress, hero transitions | Constant animation |

**Do not combine all tactics at once** on the same screen region—it adds noise and hurts learnability.

Expressive design works when it **guides attention** (e.g. large Send near the keyboard, not buried in a dense toolbar). Unlabeled icons, unfamiliar list patterns, or decoration without purpose harm usability even if the UI feels “modern.”

## Color

- **Roles**: Map UI to `md-sys-color-*` roles (accent, semantic, surface ladder, outline, inverse). Components consume CSS variables in `tokens.css`.
- **Dynamic color**: Optional personalization from wallpaper/content; this project uses a **static** brand scheme—regenerate roles via [Material Theme Builder](https://material.io/material-theme) if brand shifts, then paste into `tokens.css`.
- **Surfaces**: Tone-based surface roles replaced elevation-tinted surfaces in M2. Pick container level by emphasis, not by arbitrary gray.
- **Contrast**: Support readable pairings; M3 supports standard / medium / high contrast levels for dynamic schemes—when editing static tokens, check WCAG for `on-*` pairs on containers used for text.
- **Dark theme**: Mirror roles in `html[data-theme="dark"]`; do not invert single hex values outside the ladder.

## Typography

- **Five roles**: display, headline, title, body, label—each with large/medium/small (plus **emphasized** counterparts in M3 Expressive for highlight moments).
- Use shorthand tokens: `font: var(--md-sys-typescale-title-medium)`.
- **Line length**: Target ~40–60 characters on wide layouts; use `--content-max` / `--form-max` patterns.
- **Variable fonts**: M3 docs favor Roboto Flex / Google Sans Flex for maximal expression; this repo uses Source Sans 3—keep role mapping consistent even when the family differs.

## Shape

- Default rectangles use **fully rounded** corner tokens (`--shape-*`, `--shape-full` for pills).
- Expressive library: 35 shapes + **shape morph** on interaction (press, select, loading)—use on buttons and progress, sparingly elsewhere.
- **Tension**: Mix round and sharp deliberately; do not make shapes literal semantics (wavy ≠ always “loading”).
- Abstract/decorative shapes belong on **imagery and non-critical chrome**, not dense data tables.

## Elevation

- Elevation = z-distance in dp; communicate with **surface tone** first, **shadow** when separation from busy backgrounds or modal stacking requires it.
- Respect component **resting** elevation; hover/focus often +1 level for interactive surfaces.
- Use few levels (`--elevation-0` … `--elevation-3` in this project).

## Layout & adaptive UI

**Breakpoints** (width):

| Name | Width | Typical panes | Nav (guidance) |
|------|-------|---------------|----------------|
| Compact | &lt;600px | 1 | Navigation bar; bottom sheet actions |
| Medium | 600–839px | 1 (2 if low density) | Nav bar or modal expanded rail |
| Expanded | 840–1199px | 2 recommended | Expanded navigation rail |
| Large | 1200–1599px | 2 | Rail / drawer |
| Extra-large | 1600px+ | 2–3 | Expanded rail |

When adapting layouts, ask: **Reveal? Divide? Resize? Reposition? Swap?** Only swap **functionally equivalent** components (e.g. bottom nav → rail, not button → chip).

**Grids**: Margins 16dp compact, 24dp medium+; columns increase with width—see [grids & spacing](https://m3.material.io/foundations/layout/grids-spacing/grids).

This app uses `--nav-rail`, `--nav-drawer`, `--nav-bar` in tokens—keep shell behavior aligned with breakpoint guidance in `shell.css`.

## Motion

M3 **motion physics** (2025+): product-level **scheme** (`expressive` vs `standard`) + **spring tokens**:

- **Spatial** springs: position, size, rotation, corner radius—may overshoot/bounce.
- **Effects** springs: color, opacity—no overshoot.

Speeds: fast (small controls), default (most UI), slow (full-screen). Prefer **standard** scheme for dense utilitarian flows; **expressive** for hero interactions.

Web/CSS mapping in this repo: `--motion-fast|medium|slow` and easing variables—use `prefers-reduced-motion: reduce` to cut duration/transitions.

## Accessibility (minimum bar)

- Color is never the only state indicator.
- Icon-only buttons: `aria-label`; loading: `aria-busy`.
- Focus visible (`--md-sys-focus-ring`).
- Touch targets ≥ 48px (`--touch`) for primary tap areas.
- Test keyboard: dialogs trap focus; Escape closes overlays when appropriate.

## Implementation notes (React + CSS)

- Add page layout in `frontend/src/styles/pages.css` (or feature CSS); shared patterns in `primitives.css`.
- New shared control → `components/ui/` + primitive classes, variants via BEM-like classes (see `Button.jsx`).
- Prefer `color-mix` state layers already defined over new opacity hacks.
- After token changes, skim light **and** dark theme on a real screen (not only one).

## Anti-patterns

- Raw hex in components bypassing `tokens.css`
- Multiple “primary” buttons of equal visual weight
- Dropping labels from icon actions to look cleaner
- Heavy shadows on every card (M2 habit)
- Decorative shape/motion on data-heavy admin tables without user benefit
- inventing non-M3 patterns when a standard component spec exists (check m3.material.io/components)

## Output expectations

When the user asks for design help, deliver:

1. **Goal hierarchy** (primary / secondary / tertiary)
2. **Concrete token & class choices** (which `--md-sys-*`, shape, elevation)
3. **Breakpoint behavior** one-liner if layout changes
4. **Files to touch** in this repo

When implementing, make the smallest diff that satisfies hierarchy and tokens—match existing component APIs.