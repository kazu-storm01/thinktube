---
name: project-react-patterns
description: Applies existing React and TypeScript patterns used in this project. Use when editing components, hooks, client state flow, API calls, or auth-related frontend logic.
paths:
  - client/src/**/*.ts
  - client/src/**/*.tsx
---

# Project React Patterns

Use this skill when working in `client/src`.

## Follow existing structure

- Reuse current hooks before creating new ones.
- Keep API access in `client/src/api.ts` and avoid scattering fetch logic.
- Keep auth state concerns in `context/AuthContext.tsx`.
- Prefer small hook-driven state organization over large component-local state blobs.

## Implementation preferences

- Match existing naming and file placement.
- Keep components focused on rendering and interaction.
- Extract reusable state or player behavior into hooks only when it is truly shared.
- Do not introduce extra abstraction without repeated usage.

## Watch carefully

- Local storage usage in auth and streaming history.
- SSE and token refresh behavior in `api.ts`.
- Player-related state spread across `UnifiedPlayer`, `FloatingPlayer`, and related hooks.
