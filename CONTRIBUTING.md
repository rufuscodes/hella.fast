# Contributing to hella.fast ⚡

Thanks for helping make **hella.fast** even faster, safer, and more fun!

## Core Principles

1. **Zero npm dependencies**: Keep `"dependencies": {}` and `"devDependencies": {}`. Use native Node.js 22.5+ built-ins (`node:http`, `node:crypto`, `node:sqlite`, `node:test`) and pure HTML5 / CSS3 / ES Modules on the frontend.
2. **Defense-in-depth security**: Never use `innerHTML` for dynamic content; keep strict CSP, parameterized SQLite statements, CSRF/Origin verification, and server-side anti-cheat intact. See [SECURITY.md](SECURITY.md).
3. **Custom-stylable UI**: Keep [src/public/styles.css](src/public/styles.css) structural and clean so themes can be layered easily without fighting heavy overrides.
4. **Fair mobile & desktop play**: Preserve the mobile autocomplete/swipe guardrail in [src/public/js/typing-engine.mjs](src/public/js/typing-engine.mjs) and [src/public/js/texting-mode.mjs](src/public/js/texting-mode.mjs).

## Local Development

Requires **Node.js 22.5+** (no `npm install` needed):

```bash
npm run dev   # starts on http://localhost:4150 with auto-reload
npm test      # runs security, hardening, profile, admin & e2e suites
```

## Submitting Pull Requests

- Keep PRs focused and small.
- Add or update tests under `tests/` when changing backend routes, WebSocket handling, or anti-cheat logic.
- Ensure `npm test` passes cleanly before opening a PR.
