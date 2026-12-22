# `test/apps/`: the apps the test suite serves

**What lives here.** The applications this repository's own end-to-end suites load from a URL:
[`fixture/`](fixture/), the minimal app the broker and loader tests drive,
[`freetube/`](freetube/), a YouTube frontend written as an ordinary Orivon app,
[`app-update/`](app-update/), the app the update specs install at a `.eth` name and then move the
name away from, [`webauthn-rp/`](webauthn-rp/), a relying party that registers a passkey and signs in with it, checking every
step with WebCrypto, and [`bare-echo/`](bare-echo/), a page with a Bare worker that echoes over its IPC
connection. Each carries its own `README.md`. The folders under [`integrations/`](integrations/) are the sites and components the Integrations specs serve; its
[`README.md`](integrations/README.md) has a table of each, with what it serves and which specs use it.

**What it depends on.** `orivon.*` at runtime, and nothing else.

**What it must never import.** Anything under `src/`. These are ordinary URL-delivered apps and
hold zero silent privileges -- if one needs a path a third-party app could not take, the genericity
test fails.

Ported third-party applications are not here; they are built in `orivon-ports` (`ADR-0020`).
