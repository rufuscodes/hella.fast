# hella.fast ⚡

> The modern Mavis Beacon — a zero-dependency, decades-proof multiplayer online arena for high-speed typing and mobile speed texting.
> Inspired by **SF & Oakland Bay Area** music culture, 90s Hip-Hop, Fillmore Jazz, and landmark science breakthroughs.
> Built by **rufus.codes** · Pair Coder: **Neon** ⚡

## Highlights

- **Live Multiplayer Races & Battle Royale Elimination**: Real-time WebSocket lanes, Quick-Match lobbies, 6-char Private Room Codes, escalating knockout rounds, Bay Area Pace Bots, and pairwise ELO ranking.
- **Mobile Speed Texting Mode & Guardrail**: Dedicated Bay Area chat-bubble sprint UI with a 3-layer mobile autocomplete/swipe-typing guardrail and separate verified **Mobile** vs **Desktop** leaderboards.
- **Naked Structural CSS**: Ships with clean, minimal structural CSS (`src/public/styles.css`) so you can easily drop in your own theme or design system.
- **Modern Mavis Beacon Academy**: 6 structured curriculum lessons, live interactive QWERTY accuracy heatmap, and an **Adaptive Weak-Key Coach** that synthesizes custom drills for your exact weak keys.
- **Arcade & Daily Bay Challenge**: Deterministic 24h UTC global Daily Challenge + Endless Combo Flow (`5x HYPHY OVERDRIVE`).
- **Procedural 90s Web Audio Engine**: Built-in `MPC 808`, `Jazz Rhodes`, and `Mech Thock` synthesizers — zero external audio files.
- **Instant Guest Play + Optional Accounts**: Start racing in 1 second as a Guest, or create a zero-tracking handle+password account (`scrypt` + `HttpOnly SameSite=Strict`) to save ELO, match history, and lifetime key heatmaps.
- **Unhackable, Decades-Proof Stack**: Zero npm dependencies, pure HTML5/CSS3/ES Modules frontend, native Node 22+ `http`/`crypto`/`sqlite` backend, strict CSP, CSRF/Origin checks, and server-side cadence anti-cheat.

## Quickstart

Requires **Node.js 22.5+** (zero `npm install` needed!).

```bash
# Run the server (http://localhost:4150)
npm start

# Run automated security, anti-cheat, API & WebSocket tests
npm test
```

### Docker (Hardened Production Container)

```bash
docker compose up -d --build
```

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — Decades-proof stack & game systems
- [SECURITY.md](SECURITY.md) — Hardening, cryptography & anti-cheat specification
- [CONTRIBUTING.md](CONTRIBUTING.md) — Zero-dependency contribution guide

## License

Open-sourced under the [MIT License](LICENSE).
