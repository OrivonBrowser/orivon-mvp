# `docs/planning/compatibility/`

The rows of the compatibility matrix's Tables 1, 2b, 3b, 3h to 3k and 5, one file per sub-table.
Tables 2a, 3a and 3c to 3g (Node's modules, globals, files, network, crypto and compression, streams
and utilities, and running code) belong to the Node shim and are kept with its code, in the [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim)
repository's [`docs/compatibility/`](https://github.com/OrivonBrowser/orivon-shim/tree/main/docs/compatibility/).
[`../compatibility-matrix.md`](../compatibility-matrix.md) holds the same tables in readable form,
one row per topic, with the legend and Tables 4 to 8. These pages list every item one by one, each
checked against the code, for looking up a single module, member, permission or protocol.

These pages follow the rule the matrix follows ([`CLAUDE.md`](../../../CLAUDE.md) Rule 2), although
they sit under `planning/`: each says what works today and nothing else. A row changes when the
code does, in the same pull request, and so does the readable row that sums it up on the matrix
page. A row of a table kept in [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim) changes there, and the pull request that bumps the
`@orivon/shim` pin here updates the readable row.

What a working app relies on, behaviour by behaviour and each tied to the end-to-end spec that
proves it, is [`../../../test/app-behaviours/catalogue.md`](../../../test/app-behaviours/catalogue.md).

Tables 2a (kept in [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim)), 2b, 2c and 5 are also read by a program: the orivon-ports repository's
`orivon-port recon` matches what an app uses against them and prints each row's verdict, so a
porter learns which gaps are Orivon's before writing a port. Their rows therefore keep one shape:
the item names in backticks in the first cell, and the status mark first in the status cell
(`Status` in 2a, `This package` in 2b, `On Orivon` in 2c, `Verdict` in 5). A row of another shape
is skipped there, and a drift test in that repository fails when a table yields too few rows. The
generated refusal lists under `src/shim/**/generated/` of `@orivon/shim` are read the same way, for the members a
module refuses.

| File | Table |
|---|---|
| [`table-1-capabilities.md`](table-1-capabilities.md) | 1a, what `orivon.*` offers; 1b, authority no capability covers |
| [`table-2b-electron.md`](table-2b-electron.md) | 2b, the `electron` module; 2c, packages that wrap Electron; 2d, web-ecosystem providers |
| [`table-3b-modules-and-delivery.md`](table-3b-modules-and-delivery.md) | 3b, module system, bundling and delivery |
| [`table-3h-the-page.md`](table-3h-the-page.md) | 3h, the page (origin, served policy, storage, workers, frames) |
| [`table-3i-windows-and-lifecycle.md`](table-3i-windows-and-lifecycle.md) | 3i, windows, lifecycle and the desktop around the app |
| [`table-3j-permissions-devices-secrets.md`](table-3j-permissions-devices-secrets.md) | 3j, permissions, devices, identity and secrets |
| [`table-3k-protocol-stacks.md`](table-3k-protocol-stacks.md) | 3k, protocol stacks, by the primitive each needs |
| [`table-5-native-modules.md`](table-5-native-modules.md) | 5, native packages and what stands in for each |

Each file is long. Search it (`grep -n`) for the module, member, permission or protocol you
need rather than reading it whole.
