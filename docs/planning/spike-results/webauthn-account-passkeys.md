# Passkeys answered by Orivon's own authenticator: results

Whether a passkey backed by an Orivon Account is possible, and what it would have to do. Measured on 2026-10-29 with Electron
44.9.3 on Linux x64, headless, by a dev-only probe: `src/preload/surface/webauthn-probe.ts` (the page-side shim) and
`src/main/dev/webauthn-probe-authenticator.ts` (a software authenticator). The probe is compiled out of an ordinary build
(`scripts/check-dev-grant-absent.mjs` looks for its names) and inert without `ORIVON_DEV_WEBAUTHN_PROBE=1`. The relying party
is `test/apps/webauthn-rp/`, which checks every step with WebCrypto, and the spec is
`test/integrations/e2e-webauthn-probe.test.ts`. Nothing here ships.

## Verdict

**GO.** A page registers a passkey and signs in with it, twice, through an authenticator that never touches the engine's, and a
relying party that checks every step the WebAuthn specification names accepts both. The engine gives nothing to build on: it
reports no platform authenticator and answers a registration with silence, so the shim has to replace the calls for every page
that makes them, not only for pages that have an Account to answer with. What the probe does not prove is in the last two
sections.

## What the engine does with no help

Page at `http://localhost:<port>` (a secure context, relying party id `localhost`), no probe.

| Question | Measured |
|---|---|
| `navigator.credentials.create` / `get` with `publicKey` | present; `create` was still pending after 4 s, with no prompt and no error |
| A `get` while that `create` is pending | refused at once: `OperationError`, "A request is already pending." A pending call blocks the tab's later WebAuthn calls |
| `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` | `false`, as Electron's typings say until `app.configureWebAuthn` is called (macOS Touch ID only) |
| `PublicKeyCredential.isConditionalMediationAvailable()` | `true`, with nothing behind it that could answer a conditional request |
| `PublicKeyCredential.getClientCapabilities()` | `passkeyPlatformAuthenticator: true`, `userVerifyingPlatformAuthenticator: false`, `conditionalGet: true`, `hybridTransport: true`, `relatedOrigins: true`: a site that reads these instead of the two checks is told a platform passkey exists |
| Electron's `select-webauthn-account` on every session | did not fire. The `get` never reached an authenticator (it was refused as already pending), and the event needs a platform authenticator holding several discoverable credentials, which this build has none of |

## What a relying party accepted from the probe

The probe holds P-256 keys in memory and answers with attestation `none`, the hash of the relying party id, flags `0x45`
(user present, user verified, attested credential data), counter 0 at registration and then 1, 2, 3, and `transports:
['internal']`.

| Ceremony | What `test/apps/webauthn-rp/` checked, all passing |
|---|---|
| Registration | client data type, challenge and origin; attestation format `none`; `rpIdHash`; flags UP, UV and AT; credential id equal to `rawId`; COSE key is ES256 P-256; the key imports into WebCrypto |
| Sign-in (empty `allowCredentials`, so a discoverable passkey) | credential known; client data type, challenge and origin; `rpIdHash`; flags UP and UV; the ECDSA signature verifies over `authenticatorData` and the hash of the client data; the counter rises |

The page-visible shapes a site's library reads also held: the credential is `instanceof PublicKeyCredential`, its response
`instanceof AuthenticatorAttestationResponse` or `AuthenticatorAssertionResponse`, `getTransports()`, `getPublicKey()` (91 bytes,
SPKI), `getPublicKeyAlgorithm()` (-7), `getAuthenticatorData()` and `toJSON()` work, and the sign-in returns the user handle.

With the probe on, `isUserVerifyingPlatformAuthenticatorAvailable()`, `isConditionalMediationAvailable()` and the matching
`getClientCapabilities()` fields answer `true`.

The probe refuses with the names the specification gives: a second registration of a listed credential (`InvalidStateError`), a
request that lists no ES256 (`NotSupportedError`), a relying party id that is not a suffix of the origin or an origin that is an
address (`SecurityError`), a request with no passkey held for the site (`NotAllowedError`), and an abort (`AbortError`, and the
authenticator drops the request). The spec measures the first, the address and the abort in a tab; the authenticator's unit tests
hold the rest.

**A conditional request is held until a person picks.** `mediation: 'conditional'` stays pending however long the page waits and
whatever it does (checked for a second), and is answered only when the authenticator is told to choose; the spec does that from
main. Answering it on arrival would sign a person in with no gesture, so the pick has to come from something Orivon draws.

## What the probe could not settle

- **Real sites.** `webauthn.io` and a GitHub sign-in add their own rules (backup-eligibility flags, transports, a required
  attestation, a fallback when the platform is reported absent). The Integrations practice test for `webauthn.io` and GitHub records what each checks.
- **Backup flags.** The probe sends a device-bound credential (BE and BS clear). A passkey recoverable from a seed would claim
  backup eligibility; whether a site treats that differently is for the same practice test.
- **Frames.** The shim comes from a tab's preload, which does not reach subframes, so a site that runs the ceremony in an iframe
  meets the engine's silence. Not measured.
- **The engine's account chooser.** Electron's typings say `select-webauthn-account` fires for the macOS Touch ID authenticator once
  `app.configureWebAuthn` is called, and may also fire on other platforms when a roaming FIDO2 authenticator returns several
  discoverable credentials; neither case is reachable here, so the event is only checked not to fire with no authenticator. An Orivon authenticator replaces the engine's
  for the page, so the chooser is Orivon's own either way.
- **Algorithms and attestation.** ES256 and attestation `none` only. A site that lists only RS256 or EdDSA, or demands direct
  attestation, cannot be served by this authenticator.

## What an Account-backed passkey has to do that the probe does not

1. **Ask the person.** The probe claims user presence and verification with no question. The UV flag has to mean something: a
   shell question for every registration and every non-conditional sign-in, in the shell's own words and frame, before anything
   is signed. The conditional pick comes from a list Orivon draws beside the field.
2. **Keep the key in the Account.** The Account signs with `secp256r1` and the integration never sees a private key. The credential
   id must lead the Account back to the key: either a random id kept with its relying party id, user handle and name in the
   Account's list of passkeys (one entry per site, and what enumerating discoverable credentials needs), or a key
   derived from the seed, the relying party id and the id.
3. **Split the bytes from the signing.** The client data, the authenticator data, the attestation object and the COSE key have one
   shape for every provider. Orivon builds them, as the probe does; the integration's code takes a relying party id, a hash and a
   key path and returns a signature and a public key.
4. **Answer every page that asks.** With no Account that can sign ES256, or no yes from the person, the shim answers
   `NotAllowedError` instead of leaving the engine's call pending, which blocks the tab's later requests.
5. **Take the origin from the sender frame in main.** The probe does (`originFromSenderFrame`, top frame of a web page only) and
   ignores the origin the page's request carries. The relying party id must be the registrable domain or a subdomain of it, never a public suffix. The shim in the page replaces `CredentialsContainer.prototype.create` and `get`
   and two statics of `PublicKeyCredential`, so a page can tell it is not native from `toString()`, like Orivon's other shims.
6. **Refuse an extension's script as `window.orivon` does.** A main-world script an extension runs can call
   `navigator.credentials` as the page can; the question in step 1 is what stops a call the person did not start, and the page-caller
   check of ADR-0045 is the second guard.
