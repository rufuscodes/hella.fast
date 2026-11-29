# hella.fast — Architecture & Decades-Proof Design

> Built by **rufus.codes** to remain fast, secure, and unbroken across decades of OS and browser updates.

## Core Principle: Zero External Dependencies

Most web applications break or get compromised within 2–5 years because of transitive npm dependency churn, framework rewrites, bundler breakage, and supply-chain attacks.

**hella.fast** eliminates that entire failure class:

| Layer | Technology | Why It Lasts Decades |
| :--- | :--- | :--- |
| **Frontend** | Pure HTML5 + CSS3 + Vanilla ES2022 Modules + Canvas + Web Audio API | W3C/WHATWG web standards maintain backwards compatibility for 25+ years. Zero bundler, zero framework rot, zero external CDNs. |
| **Real-Time Engine** | Custom RFC 6455 WebSocket server (`src/server/websocket.mjs`) | Implements the frozen IETF RFC 6455 standard directly over `node:http` & `node:crypto`. |
| **Backend** | Node.js 22+ Built-In Standard Library Only (`node:http`, `node:crypto`, `node:sqlite`) | `package.json` has `"dependencies": {}` — zero third-party packages. |
| **Database** | SQLite 3 (WAL mode) | Endorsed by the U.S. Library of Congress as a recommended archival storage format designed for longevity through 2050+. |
| **Audio** | Procedural Web Audio API Synthesizer (`src/public/js/audio.mjs`) | Generates 90s MPC-808, Fillmore Jazz Rhodes, and Mechanical Thock sounds mathematically — zero external audio assets to rot or 404. |

## Game Systems

1. **Live Multiplayer Races & Battle Royale (`src/server/rooms.mjs`, `src/public/js/multiplayer.mjs`)**
   - Quick-Match public lobbies & 6-character Private Room Codes.
   - Battle Royale Elimination rounds with escalating deadlines.
   - Optional Bay Area Pace Bots so solo players can race immediately while friends connect.
   - Pairwise ELO rating updates (`src/server/elo.mjs`) when 2+ registered accounts race.
2. **Mobile Speed Texting Mode (`src/public/js/texting-mode.mjs`)**
   - Chat-bubble reply sprint arena optimized for mobile thumbs (`autocorrect="off"`, `autocomplete="off"`, `spellcheck="false"`).
   - Separate verified leaderboards for **Mobile Speed Texting** vs **Desktop Typing**.
3. **Modern Mavis Beacon Academy (`src/public/js/academy.mjs`)**
   - 6 structured curriculum lessons from Home Row Pocket to Pro Speed.
   - Live interactive QWERTY accuracy heatmap driven by per-key hit/miss/latency telemetry.
   - Adaptive Weak-Key Coach (`/api/academy/adaptive`) generating custom drills targeting your exact weak keys.
4. **Arcade & Daily Bay Challenge (`src/public/js/arcade.mjs`)**
   - Deterministic 24h UTC Daily Challenge seeded via SHA-256 so every player worldwide races the exact same Bay Area / Hip-Hop / Jazz / Science track.
   - Endless Combo Flow with multiplier escalation up to `5x HYPHY OVERDRIVE`.
