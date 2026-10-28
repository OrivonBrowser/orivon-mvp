# `src/main/integrations/`: this profile's registry of integrations, on disk and in memory

**What lives here.** The registry of one profile as the main process holds it: the rows of the built-ins and of the
integrations the person installed, the record of what they accepted for each installed one, and the one service that
checks, keeps and announces every change. The model, the changes and the record's type are in
[`src/integrations/`](../../integrations/); this directory adds the disk and the process.

| File | What it is |
|---|---|
| `stored-file.ts` | reads a JSON file of the stores as untrusted text; a file that cannot be used is copied beside itself as `<name>.corrupt` |
| `entry-codec.ts` | how a built-in's choices and an installed row are written and read back; an installed row is rebuilt from its pinned declaration and must hash to the hash it carries |
| `registry-store.ts` | `integrations/builtins.json` and `integrations/installed.json`; `readInstalledNamespacesBeforeReady` for the verifier's start |
| `grant-store.ts` | `integrations/grants.json`, the record of what the person accepted, by principal |
| `registry-assembly.ts` | puts the files and the built-ins this build ships together at start-up, and repairs what a hand-edited file would break |
| `integrations-service.ts` | `IntegrationsService`: the rows, `providersFor`, `onChange`, `seedBuiltIns`, `change`, `install`, `uninstall`, `setPrivateWindows` and the grant store |
| `integrations-subsystem.ts` | creates the service and publishes it as `ctx.integrations` |
| `install-plan.ts` | `buildInstallPlan` (what installing a site's integrations would do, and why a declaration is refused) and `checkDeclaration` (the checks of one declaration, which use on the fly runs too) |
| `install-refusals.ts` | the words and the code of every refusal an install makes |
| `planned-uses.ts`, `reach-checks.ts`, `reach-tables.ts` | the rows of the codes a declaration uses, the reach-class refusals, and the tables they read (the reach class of each type, the verdict on each official function) |
| `code-governance.ts`, `cycle-check.ts` | who may define a code and which codes a type may provide; whether a declaration closes a cycle |

**Tied to Electron?** Only `integrations-subsystem.ts`, which publishes into the subsystem context. The rest is plain
TypeScript over `node:fs` and runs under plain vitest.

**What it depends on.** [`src/integrations/`](../../integrations/) (the model, the changes, the record),
[`src/contracts/`](../../contracts/), [`src/broker/policy/`](../../broker/policy/) (principals, origins, the standard-code rules),
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), and
[`src/loader/manifest/integrations.ts`](../../loader/manifest/integrations.ts) (the reader of a pinned declaration and its hash).
The install plan also reads the types of [`src/loader/`](../../loader/) (the first-visit read of a manifest), [`src/standards/`](../../standards/)
(the modules, the risk table), [`../consent/score-softening.ts`](../consent/score-softening.ts) and [`../standards/`](../standards/) (types only).

**What it must never import.** `electron`, and anything that opens a connection or a window.

**Owner stream.** `shell`.

## Design notes

**Two files hold the rows, and a change writes both.** `builtins.json` holds what the person chose for each built-in (its
place, state, default and answer to 'Allow in private windows'); the built-in itself, with what it provides and uses,
comes from the browser at each start. `installed.json` holds the installed rows whole, with the declaration each was
accepted under. A built-in and an installed row share one order, so the order of a key is only right when both files
agree: every write saves the built-ins first, and a start puts a built-in that has a remembered choice where the choice
says. Without that, a built-in with no remembered place would land below an installed row the person put under it. A
choice for a built-in this build did not describe this time is kept, so a built-in that returns is where it was left.

**An installed row is rebuilt, not trusted.** The files are the person's to edit. A row survives a read only when its
declaration reads as exactly one integration by the loader's own reader for pinned manifests, hashes to the hash the row
carries, and makes the principal and the id the row names; its name and scope come from the declaration and the key.
Anything else is dropped and counted in the log, never the whole file. A file that is not JSON, or is another
version, reads as empty and is copied to `<name>.corrupt` first; if no copy can be made, or the file cannot be read, it is
never written over.

**A change is kept before it is announced.** `IntegrationsService` writes the files and only then swaps the rows and
tells the listeners, so a disk that refuses the change (`not-saved`) leaves the registry as it was. Whatever edit is
handed to `change`, the service refuses it when a built-in that was there is not there after: removal is the one thing a
built-in does not allow, whichever path asks (the domain command, a site's Delete, an uninstall, a revocation-list
entry, which turns it off at most).

**A row from a loopback or plain-http origin lives until the browser quits (T13c).** The registry holds it, the files
never get it, and its record is kept the same way.

**A private session is the same service over copies, writing nothing.** It reads the folder it was given (the built-in
choices copied with the preferences, and the installed rows, records and code grants `../launch/private-integrations.ts`
carried over for the integrations the person allowed), runs the built-ins whose own switch is on, and holds every change
in memory. It refuses what would make it another registry: `install`, `uninstall` and `setPrivateWindows` answer
`private-session`, and so does a `change` that adds or drops a row or touches the switch. The switch is the person's, set
in a normal window. An exclusive group whose active row was not let in is served there by the built-in that sat idle
beside it, as it is after that row is removed; a group whose built-ins are all off has nothing active.

**The namespaces before Electron is ready.** `readInstalledNamespacesBeforeReady` reads `installed.json` synchronously, by the
same checks as the service, and answers the keys of the name-resolution rows that are not off. It does not check them
against the namespace grammar or the reserved list: a caller that composes them into a command-line switch has to.

**A call is judged by where its arguments go, not by its `effect`.** Every function of a network code has the effect
`network`, reads included, so the effect cannot tell a balance read from a name lookup. `reach-tables.ts` holds a verdict
for each function of each module Orivon ships: `free` (the arguments stay with the provider the person ordered), `sends` (a
read whose argument picks the party it reaches: a name lookup can be read at the name's own gateway, an IPFS or Swarm read
reaches peers the argument chooses) and `writes` (a group in section `write`). A type that holds keys or addresses refuses
anything but `free`; another logic type is let in and the prompt names the channel. A function with no verdict is
unclassified and counts as sending data out, and a test over `src/standards/official/` fails on a function the table leaves out,
so a new official function is judged when it is added. The Ethereum read group counts as `free` on one condition: the calls an
integration makes follow no off-chain lookup, which the channel that carries an integration's calls has to switch off (provisional
until that channel exists).

**The plan is a read, and refusals are listed, not thrown.** `buildInstallPlan` writes nothing and answers a plan whose items each carry
their refusals, so a site that offers three integrations can be added in part. Only what stops the whole read (a private window, a site
that cannot be read, nothing offered, an integration the site does not offer) answers a refusal in place of a plan. The private-window
check is the first line, before the loader is asked for anything.
