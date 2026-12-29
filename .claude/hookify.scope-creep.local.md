---
name: warn-out-of-scope-feature
enabled: true
event: file
action: warn
conditions:
  - field: file_path
    operator: regex_match
    pattern: ^(?:.*/)?(?:src|apps|packages)/(?!tests/)(?:(?!/tests/).)*\.(?:ts|tsx|json)$
  - field: content
    operator: regex_match
    pattern: (?i)\b(arweave|app[- ]?store|electron-updater|autoUpdater|matroska|hevc|upnp|nat-pmp)\b
---

**A feature not built yet (`docs/roadmap.md`, CLAUDE.md Rule 4).**

This text names one: Arweave (Later), an app directory (Expected next), `electron-updater` or an app's
`autoUpdater` (the browser updates itself from a signed release, ADR-0299), MKV or HEVC playback, or UPnP port mapping
(`docs/known-limitations.md`). A feature is built when a real app, a user, a roadmap item or the success
metric needs it. Proceed if this is a limitation notice or a docs reference; otherwise name the need it
serves, and record it in `docs/features.md` as it lands.

Not gaps: ENS, IPFS, Swarm, DDOC, WebAssembly apps, the built-in wallet and `window.nostr` (NIP-07) ship
(`docs/features.md`), and Tor works as your own SOCKS5 tunnel.
