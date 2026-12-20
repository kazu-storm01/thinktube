---
name: project-ui-simple
description: Keeps UI changes simple, readable, and low-noise for this project. Use when changing layout, CSS, modals, buttons, labels, or screen structure.
paths:
  - client/src/**/*.tsx
  - client/src/**/*.css
---

# Project UI Simple

Use this skill when changing UI or UX.

## Core rule

UI/UX matters, but simplicity comes first.

## Prefer

- Short labels and obvious actions.
- One screen, one main responsibility.
- Fewer controls over dense control clusters.
- Reuse of existing layout and component patterns.
- Readable spacing and hierarchy before decoration.

## Avoid

- Adding new visual effects before solving usability.
- Packing too much state or too many actions into one modal.
- Large CSS additions in `App.css` when a smaller local pattern will do.
- Complex UI patterns when a basic list, dialog, or section layout is enough.

## Before finishing

- Check whether the same outcome can be achieved with fewer elements.
- Make sure wording is short and consistent with the rest of the app.
