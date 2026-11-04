# `test/apps/integrations/onthefly-crypto/`: a site that brings the token support of its own coin

**What lives here.** `files/` is the bundle of a site whose page, `app.js`, asks the browser for `TOKEN_0_1@tokensite.eth` when a spec posts
it a message, and whose `token.html` answers that code with keys and signatures that come from the person's account. `site.mjs` returns the
files as a map, with a manifest declaring the standard that defines the coin, the support the person may run for the site alone
(`onTheFly`, using `ACCOUNT_0_1`) and, on request, the same page without the mark. A spec installs the standard through the real install and
leaves the support to run on the fly, so the first use of the account asks "Account (specific)".

**What it depends on.** Nothing at runtime beyond the page's own files. The site is served as the `.eth` name its code names as its definer.

**What it must never import.** Anything under `src/`.
