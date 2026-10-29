# `test/apps/`: the apps the test suite serves

**What lives here.** The applications this repository's own end-to-end suites load from a URL:
[`fixture/`](fixture/), the minimal app the broker and loader tests drive,
[`freetube/`](freetube/), a YouTube frontend written as an ordinary Orivon app, and
[`app-update/`](app-update/), the app the update specs install at a `.eth` name and then move the
name away from, and [`integrations/`](integrations/), the sites the integration specs add integrations
from, one folder each ([`dashboard-fixture/`](integrations/dashboard-fixture/) offers a dashboard). Each carries its own `README.md`.

**What it depends on.** `orivon.*` at runtime, and nothing else.

**What it must never import.** Anything under `src/`. These are ordinary URL-delivered apps and
hold zero silent privileges -- if one needs a path a third-party app could not take, the genericity
test fails.

Ported third-party applications are not here; they are built in `orivon-ports` (`ADR-0020`).
