---
name: todos-and-plans
description: >-
  Maintains todo/TODO.1 (user sketch) and todo/TODO.2 (verified backlog), and
  writes implementation plans under plans/*.plan.md. Use when the user updates
  todo/TODO.1, asks to polish or triage todos, empty TODO.1, wants a plan
  for a backlog item, or confirms shipped work (thanks, looks good, mark complete).
---

# Todos and plans workflow

## Roles

| File | Owner | Purpose |
|------|--------|---------|
| `todo/TODO.1` | User | Raw sketch: bullets, `[ ]` / `[?]`, no structure required |
| `todo/TODO.2` | Agent | Curated backlog: grouped, researched, **Verified** notes from the repo |
| `plans/*.plan.md` | Agent | One feature or fix per file, ready to implement |

User writes into **TODO.1**. Agent merges into **TODO.2** and **clears TODO.1** (leave empty `[ ]` slots only).

## Process TODO.1 → TODO.2

1. Read all lines in `todo/TODO.1` (ignore empty `[ ]` only).
2. Search the codebase to confirm, narrow, or reject each sketch item.
3. Merge into `todo/TODO.2`:
   - Place under the right section (create sections if needed).
   - One checkbox item per feature/bug; title in **bold**.
   - Add **Verified:** what exists today, file pointers, and fix direction.
   - Dedupe: if the sketch repeats something already in TODO.2, extend the existing item instead of duplicating.
   - `[?]` items: state options and a recommended default; do not implement.
4. Reset `todo/TODO.1` to empty checklist lines only (no text after `[ ]`).

Do **not** delete completed work from `plans/`. Do **not** mark a plan or TODO.2 item complete until the work is actually shipped—or the user explicitly confirms it (see below).

## Process “pick one → plan”

When the user names a backlog item (or points at one in TODO.1/TODO.2):

1. Read at least two existing plans in `plans/` for tone and structure.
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
   - Set every frontmatter `todos[].status` to `completed`.
   - Add or update a body line after the title: `**Status:** completed (YYYY-MM-DD).` plus a one-sentence outcome (mirror `plans/archive-browser-playback-investigation.plan.md`).
   - Do not edit unrelated plans.

2. **TODO.2**:
   - Find the backlog item this plan addressed; change `[ ]` → `[x]`.
   - Add or extend **Resolved (date):** with file pointers and link to the plan filename when helpful.
   - If the item was already `[x]`, skip duplicate resolution notes unless correcting accuracy.

3. **Suggest the next todo** (in the same reply, after bookkeeping):
   - Read open items in `todo/TODO.2`, especially the **same section** as the work just shipped (e.g. Observability after a viewer/metadata change).
   - Pick **one** unchecked item that fits the conversation’s context and momentum—not the entire backlog.
   - Tell the user **which item** (bold title) and **why** in 2–4 sentences: same surfaces/files, natural dependency, or completes a thread you touched. Do **not** start implementation or write a new plan unless they ask.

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