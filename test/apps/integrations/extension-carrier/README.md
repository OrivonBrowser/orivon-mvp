# `test/apps/integrations/extension-carrier/`: a site that carries an extension

**What lives here.** `site.mjs` builds the files of a Web3site that declares one `extension` integration: a page, the manifest
that names the package and the SHA-256 it is pinned to, and the package itself. The spec builds the package, since it holds
the developer key, and hands the bytes in, so one site can be built at several versions or can declare a hash other than the
bytes it serves. [`test/extensions/e2e-extension-site-carried.test.ts`](../../../extensions/e2e-extension-site-carried.test.ts)
publishes it at a `.eth` name, adds the extension and moves the name to newer versions.

**What it depends on.** Nothing at runtime beyond Node's `crypto`.

**What it must never import.** Anything under `src/`.
