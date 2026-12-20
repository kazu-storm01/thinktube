---
name: project-security-review
description: Reviews auth, ownership checks, public API exposure, and input validation for this project. Use when editing authentication, JWT, OAuth, route authorization, or security-sensitive server code.
paths:
  - server/src/routes/auth.ts
  - server/src/routes/videos.ts
  - server/src/routes/playlists.ts
  - server/src/routes/youtube.ts
  - server/src/middleware/auth.ts
---

# Project Security Review

Use this skill when working on authentication, authorization, or API exposure.

## Check these risks first

- Keep `authenticateJWT` on routes that should not be public.
- Prevent cross-user access. Reads and writes must always scope by `user_id`.
- Validate input length, required fields, and obvious abuse cases.
- Avoid leaking existence of private resources through helpful-but-unsafe responses.
- Treat YouTube proxy, OAuth callback, refresh token flow, and link-nonce flow as high-risk.

## Project-specific reminders

- `/api/youtube/*` must stay JWT-protected.
- `PUT /api/videos/:id` must never return another user's video on failed updates.
- `POST /api/playlists/:id/videos` must only allow the current user's videos.
- Login, refresh, and link-nonce flows should keep rate limits in place.

## Before finishing

- Re-check `README.md` if API auth requirements or env vars changed.
- Prefer small fixes that preserve existing route structure.
