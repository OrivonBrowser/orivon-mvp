# `test/apps/webauthn-rp/`: a relying party for WebAuthn

**What lives here.** A site that registers a passkey and signs in with it, and checks every step the way a relying party does:
the client data (type, challenge, origin), the attestation object (format `none`, a CBOR parse by `cbor.mjs`), the authenticator
data (the hash of the relying party id, the user-presence and user-verification flags, the counter) and the signature, with
WebCrypto importing the COSE key and verifying the ECDSA signature (`verify.mjs`). `server.mjs` serves the page
(`index.html`, `rp.js`) and keeps `log`, the names of the checks each ceremony ran and the one that stopped it. `rp.js` exposes
`window.rp`: `capabilities`, `register`, `login`, and a conditional sign-in a spec starts, answers and aborts.

The page is addressed as `http://localhost:<port>`: a secure context whose relying party id is `localhost`, so it needs no
certificate. A spec that loads it launches the shell with `localhost` excluded from the hermetic resolver rules.

**What it depends on.** Node (`node:http`, `node:crypto`) and nothing else at runtime.

**What it must never import.** Anything under `src/`.
