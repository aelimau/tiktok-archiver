# Material 3 reference (agent cheat sheet)

Official docs: [m3.material.io](https://m3.material.io/). This file condenses roles and decisions for quick lookup while implementing in `frontend/`.

## Color roles (common)

Assign elements by **role**, not hue name.

| Role group | Examples | Typical use |
|------------|----------|-------------|
| Primary accent | `primary`, `on-primary`, `primary-container`, `on-primary-container` | Main CTAs, key branded chrome |
| Secondary | `secondary`, `on-secondary`, `*-container` | Supporting actions, less prominent brand |
| Tertiary | `tertiary`, `on-tertiary`, `*-container` | Accents, counters, contrast moments |
| Error | `error`, `on-error`, `error-container`, `on-error-container` | Validation, destructive confirm |
| Surface ladder | `surface`, `surface-dim`, `surface-bright`, `surface-container-lowest` … `highest` | Page background, cards, grouped sections |
| On-surface | `on-surface`, `on-surface-variant` | Primary and secondary text/icons on surfaces |
| Outline | `outline`, `outline-variant` | Borders, dividers, input outlines |
| Inverse | `inverse-surface`, `inverse-on-surface`, `inverse-primary` | Snackbars, inverse strips |
| Fixed (M3) | Fixed primary/secondary/tertiary | Same accent in light and dark when needed |

**Project extensions** in `tokens.css`: `success`, `warning`, `info` (+ containers)—use for status, not as second primaries.

**State layers** (on any role): `hover` 8%, `focus`/`pressed` 12%, `dragged` 16% on `on-surface` mix—see `--md-sys-state-*`.

**Dynamic color** (optional elsewhere): algorithms build schemes from seed color (wallpaper/content) with accessible pairs and dark theme. Regenerate static sets with [Material Theme Builder](https://material.io/material-theme).

**Contrast levels** (dynamic schemes): standard, medium, high—user-selectable in Android; static web tokens should still pass at least normal text contrast on containers used for copy.

## Typography roles

| Role | Use |
|------|-----|
| Display | Short, high-impact hero text |
| Headline | Screen titles, major sections |
| Title | Subsections, dialog titles, list headers |
| Body | Paragraphs, descriptions, table text |
| Label | Buttons, chips, tabs, field labels |

Each role has **large / medium / small**. M3 Expressive adds **emphasized** variants (stronger weight/size for highlight moments)—token names like `display-large-emphasized` in platform specs; add CSS variables only when product needs them.

**CSS in repo**: `--md-sys-typescale-{role}-{size}` as `font` shorthand.

## Shape corner scale (M3 Expressive)

Project mapping in `tokens.css`:

| Token | px | M3 notes |
|-------|-----|----------|
| `--shape-xs` | 8 | Small components |
| `--shape-sm` | 12 | |
| `--shape-md` | 16 | Default cards |
| `--shape-lg` | 20 | Large increased (20dp) |
| `--shape-xl` | 28 | |
| `--shape-xxl` | 32 | Extra large increased |
| `--shape-full` | 999 | Full corner (was 50% size) |

Expressive **shape library**: 35 shapes for masks/decoration; **shape morph** between compatible shapes on interaction.

Principles:

- Pair shape roundness with type personality (cohesive product feel).
- Use morph for pressed/selected/loading—not as fixed global semantics.
- Decorative shapes: imagery, avatars, marketing moments—not dense grids.

## Elevation levels

| Level | When |
|-------|------|
| 0 | Flush with surface, background |
| 1 | Slight lift, cards at rest (often tonal only) |
| 2 | Raised buttons, hover lift |
| 3+ | Dialogs, menus, FAB above content |

M3 vs M2: prefer **tone** on surfaces over omnipresent shadows. Project: `--elevation-0` … `--elevation-3`.

Interactive lift: +1 level on hover for buttons/FAB (consistent per component family).

## Layout: five adaptation questions

1. **Reveal** — Show rail, second pane, metadata column?
2. **Divide** — Pane count: 1 compact/medium; 2 expanded+; 3 extra-large optional.
3. **Resize** — Cards, type scale, imagery—not only stretch.
4. **Reposition** — Move primary action to ergonomic zone (thumb, keyboard adjacency).
5. **Swap** — Nav bar ↔ rail; bottom sheet ↔ menu; only equivalent function.

**Margins**: 16dp compact, 24dp medium+.

**Pane types**: fixed width vs flexible—medium two-pane 50/50 for low-density settings-style UIs; avoid heavy two-pane on high-density compact content.

## Navigation & containers by breakpoint

| Breakpoint | Panes | Navigation | Dialogs | Secondary actions |
|------------|-------|------------|---------|-------------------|
| Compact | 1 | Bottom nav bar | Full-screen or basic dialog | Bottom sheet |
| Medium | 1 or 2 | Nav bar / modal expanded rail | Basic dialog | Menu |
| Expanded+ | 1–2 (2 rec.) | Standard expanded rail | Basic dialog | Menu |

## Motion schemes

| Scheme | Character | Use |
|--------|-----------|-----|
| **Expressive** | Overshoot, bounce | Default for expressive products; hero moments |
| **Standard** | Minimal bounce | Utilitarian, admin, high-frequency tools |

**Token pattern** (Compose): product sets scheme; elements use `spring.{fast|default|slow}.{spatial|effects}`.

**Spatial**: x/y, scale, rotation, corner radius.

**Effects**: opacity, color.

**CSS fallback** (this repo): duration tokens + `--motion-ease` / `--motion-ease-out`; optional spring via `cubic-bezier` approximation; always honor `prefers-reduced-motion`.

## Usability vs accessibility

| | Usability | Accessibility |
|---|-----------|----------------|
| Focus | Everyone understands quickly | AT users can perceive and operate |
| Metrics | Efficiency, errors, satisfaction | WCAG, assistive tech |
| Tactics | Size, color, grouping, motion | Contrast, semantics, keyboard, labels |

## M3 Expressive research (summary)

- Strong preference for well-applied expressive UI across ages; largest swing in 18–24.
- Eye-tracking: key controls found faster when size/color/placement emphasize primary goals.
- Larger tap targets reduce errors and time-to-tap.
- **Caveats**: Unfamiliar layouts and unlabeled actions still fail; match domain conventions (finance vs media).
- Start from user journeys; iterate with real tasks.

## Button variants (this repo)

| Variant | M3 alignment | When |
|---------|----------------|------|
| `filled` | Filled button | Highest emphasis single action |
| `tonal` | Filled tonal | Strong but softer than filled |
| `outlined` | Outlined | Secondary actions |
| `text` | Text | Low emphasis, toolbars |
| `danger` | Error-colored filled | Destructive confirm |
| `icon` | Icon button | Single icon; needs `aria-label` |

## Spacing scale (project)

`--space-1` (4px) through `--space-9` (64px)—prefer 4px grid; `--space-4` (16) and `--space-5` (24) align M3 margins.

## External tools

| Tool | Purpose |
|------|---------|
| [M3 Design Kit (Figma)](https://m3.material.io/) | Specs and expressive components |
| [Material Theme Builder](https://material.io/material-theme) | Generate light/dark role sets |
| [Google Fonts – Roboto Flex](https://fonts.google.com/specimen/Roboto+Flex) | Reference variable axis behavior |

## Canonical doc URLs (bookmark)

```
https://m3.material.io/
https://m3.material.io/foundations/usability/overview
https://m3.material.io/styles/color/overview
https://m3.material.io/styles/typography/overview
https://m3.material.io/styles/shape/overview-principles
https://m3.material.io/styles/elevation/overview
https://m3.material.io/foundations/layout/breakpoints
https://m3.material.io/foundations/layout/grids-spacing/grids
https://m3.material.io/styles/motion/overview
https://design.google/library/expressive-material-design-google-research
```