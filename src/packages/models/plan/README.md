# `packages/models/plan/`: the ChatGPT plan's sign-in and sessions

The plan as a connection of the models package: Sign in with ChatGPT, the tokens it gives, and what its route takes. Durable: everything here runs in a page, over Web
Crypto and `orivon.*`; no file imports Node or Electron.

| File | What it is |
|---|---|
| `plan-connection.ts` | The kind, the one address, the models offered |
| `plan-sign-in.ts` | The sign-in service's flow: PKCE, the code exchange, the identity check, refresh, revocation |
| `plan-flow.ts` | One sign-in from end to end |
| `plan-redirect.ts` | The listener on `127.0.0.1:1455` the sign-in page comes back to (`tcp.listen.local`): one accepted request, one plain page, closed |
| `plan-host-id.ts` | The identity this browser gives the sign-in |
| `plan-sessions.ts` | Each connection's tokens: current, renewed one at a time, revoked |
| `plan-vault.ts` | The records, sealed by `orivon.secrets` before they reach the page's storage |
| `plan-fetch.ts`, `plan-request.ts`, `plan-output.ts` | A call to the route: a renewal on 401, the fields it takes, the output limit kept on the stream |
| `plan-encoding.ts` | Base64url, SHA-256, random bytes and a constant-time comparison |
| `plan-words.ts` | The words OpenAI asks the screens to carry |

**The page that hosts it** gives the flow `orivon.net`, a way to show the person the sign-in page, and an `AbortSignal` for giving the sign-in up: closing that
page's tab says nothing to the listener, which otherwise waits ten minutes.

**May depend on** `contracts/`, `standards/` and the model types and failure kinds of `main/standards/model-providers/`, which are pure. **Never** `node:`, `electron` or another package.

`tests/plan-provider.test.ts` and `tests/plan-service.test.ts` run these sessions under core's provider and service.
