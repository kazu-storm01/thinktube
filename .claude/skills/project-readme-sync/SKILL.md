---
name: project-readme-sync
description: Checks whether README documentation must be updated after implementation changes. Use when changing API behavior, auth rules, environment variables, limits, setup, or user-visible workflow.
paths:
  - README.md
  - server/src/**/*.ts
  - client/src/api.ts
  - client/src/App.tsx
---

# Project README Sync

Use this skill when implementation changes may have changed documented behavior.

## Re-check README when you change

- API auth requirements
- Route behavior or response semantics
- Environment variables
- Rate limits or security behavior
- Setup, build, or run commands
- User-visible flows that README already documents

## Project-specific hotspots

- Auth routes and token behavior
- `/api/youtube/*` protection
- Ask/AI limits
- Player UX and queue/playlist behavior

## Before finishing

- Compare the changed implementation against `README.md`.
- Update docs if behavior, limits, or required configuration changed.
