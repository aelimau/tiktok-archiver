---
name: todos-and-plans
description: >-
  Maintains todo/TODO.1 (user sketch), todo/TODO.2 (open backlog), todo/TODO.3
  (shipped archive), and writes plans under plans/*.plan.md. Use when the user
  updates TODO.1, triages todos, empties TODO.1, wants a plan for a backlog
  item, or confirms shipped work (thanks, looks good, mark complete).
---

# Todos and plans workflow

## Roles

| File | Owner | Purpose |
|------|--------|---------|
| `todo/TODO.1` | User | Raw sketch: bullets, `[ ]` / `[?]`, under shared **##** sections |
| `todo/TODO.2` | Agent | **Open** backlog only (`[ ]`): grouped, researched, **Verified** notes |
| `todo/TODO.3` | Agent | **Shipped** archive only (`[x]`): moved from TODO.2 when done |
| `plans/*.plan.md` | Agent | One feature or fix per file, ready to implement |

All three todo files use the **same top-level sections** (order and headings):

1. `## Acquisition & download providers`
2. `## Observability & traceability`
3. `## On-demand download & imports`
4. `## Archive playback & media quality`
5. `## Profile & user experience`
6. `## Dashboard / overlays (UI)`
7. `## Activity (queue) UI`
8. `## Shell & navigation`
9. `## System`
10. `## Admin & operations`

TODO.2 may use `###` subsections (e.g. Bugs / gaps) where helpful. TODO.1 uses only the shared `##` list plus empty `[ ]` slots. TODO.3 mirrors the `##` list; empty sections may say `_No shipped items in this section yet._`

User writes into **TODO.1**. Agent merges into **TODO.2** and **clears TODO.1** (restore empty `[ ]` slots under each **##**, no text after `[ ]`).

## Process TODO.1 → TODO.2

1. Read all lines in `todo/TODO.1` (ignore empty `[ ]` only).
2. Search the codebase to confirm, narrow, or reject each sketch item.
3. Merge into `todo/TODO.2` under the matching **##** section:
   - One checkbox item per feature/bug; title in **bold**.
   - Add **Verified:** what exists today, file pointers, and fix direction.
   - Dedupe: if the sketch repeats something already in TODO.2, extend the existing item instead of duplicating.
   - `[?]` items: state options and a recommended default; do not implement.
4. Reset `todo/TODO.1` to the standard section template with empty `[ ]` slots only.

Do **not** delete completed work from `plans/`. Do **not** move items to TODO.3 until the work is actually shipped—or the user explicitly confirms completion (see below).

## Process “pick one → plan”

When the user names a backlog item (or points at one in TODO.1/TODO.2):

1. Read at least two existing plans in `plans/` (or `plans/completed/`) for tone and structure.
2. Create `plans/<short-kebab-name>.plan.md` with YAML frontmatter:

```yaml
---
name: Human-readable title
overview: One sentence outcome.
todos:
  - id: kebab-id
    content: Actionable step
    status: pending
isProject: false
---
```

3. Body sections (use what fits; mirror sibling plans):
   - **Decisions** — scope, non-goals, triggers
   - **Scope** — user-visible behavior
   - **Flow** — optional mermaid
   - **Key files** — paths and what changes there
   - **Steps** — ordered implementation
   - **Tests** — backend/frontend checks
   - **Costs and limits**
   - **Open questions**
   - **Notes** — links to ADRs, other plans, debug harnesses

4. Set plan `todos` to match **Steps**; keep frontmatter `status: pending` until closure (below).

Implementation of the plan is a **separate** turn unless the user asks to execute it in the same message.

## When the user confirms work is done

Trigger when the user signals closure for the **current** implementation thread—e.g. thanks, “looks good”, “mark the plan complete”, or equivalent after reviewing shipped changes. Do **not** treat a bare thanks on unrelated topics as closing an open plan.

1. **Plan file** (`plans/<relevant>.plan.md` for the work just finished):
   - Move to `plans/completed/` when closing if it lived at repo root of `plans/`.
   - Set every frontmatter `todos[].status` to `completed`.
   - Add or update a body line after the title: `**Status:** completed (YYYY-MM-DD).` plus a one-sentence outcome (mirror `plans/completed/archive-browser-playback-investigation.plan.md`).
   - Do not edit unrelated plans.

2. **TODO.2 → TODO.3**:
   - **Remove** the item from `todo/TODO.2` (backlog stays open-only).
   - **Add** the same item under the matching **##** in `todo/TODO.3` with `[x]`.
   - Include **Resolved (YYYY-MM-DD):** with file pointers and link to `plans/completed/<plan>.plan.md` when helpful.
   - If the item was already only in TODO.3, skip duplicate moves unless correcting accuracy.
   - In TODO.2, if a section has no remaining open items, use `_No open items — see TODO.3._` (or remove the item only and leave other open items in that section).

3. **Suggest the next todo** (in the same reply, after bookkeeping):
   - Read open items in `todo/TODO.2`, especially the **same section** as the work just shipped.
   - Pick **one** unchecked item that fits the conversation’s context and momentum—not the entire backlog.
   - Tell the user **which item** (bold title) and **why** in 2–4 sentences. Do **not** start implementation or write a new plan unless they ask.

If the user only wanted metadata updates (mark complete) with no steering, still do steps 1–2; step 3 is optional when they clearly want to move on.

## Research standards

- Prefer evidence from `backend/`, `frontend/`, `docs/`, `debug/`, and existing `plans/`.
- Call out conflicts (e.g. H.264 for browser vs HEVC for quality).
- Distinguish **bug**, **product default**, and **greenfield**.

## Example triggers

- “Process TODO.1” / “polish todos” / “empty out 1”
- “Plan the private photo gallery-dl fix”
- “Add this to TODO.2 and write a plan for …”
- “Thanks, that’s great” / “mark the plan completed” (after an implementation thread)
- “Which todo should we do next?” (after closure—use the same “suggest next todo” rules)
- “Move done items to TODO.3” / restructure todo sections