# `src/main/integrations/`: this profile's registry of integrations, on disk and in memory

**What lives here.** The registry of one profile as the main process holds it: the rows of the built-ins and of the
integrations the person installed, the record of what they accepted for each installed one, and the one service that
checks, keeps and announces every change. The model, the changes and the record's type are in
[`src/integrations/`](../../integrations/); this directory adds the disk and the process.

| File | What it is |
|---|---|
| `stored-file.ts` | reads a JSON file of the stores as untrusted text; a file that cannot be used is copied beside itself as `<name>.corrupt` when a store may write over it (the readers that only look never copy), and one over the size limit is left alone |
| `entry-codec.ts` | how a built-in's choices and an installed row are written and read back; an installed row is rebuilt from its pinned declaration and must hash to the hash it carries |
| `registry-store.ts` | `integrations/builtins.json` and `integrations/installed.json`; `readInstalledNamespacesBeforeReady` for the verifier's start |
| `grant-store.ts` | `integrations/grants.json`, the record of what the person accepted, by principal |
| `registry-assembly.ts` | puts the files and the built-ins this build ships together at start-up, and repairs what a hand-edited file would break |
| `integrations-service.ts` | `IntegrationsService`: the rows, `providersFor`, `onChange`, `seedBuiltIns`, `change`, `install`, `uninstall`, `setPrivateWindows` and the grant store |
| `page-rows.ts` | the rows of the registry as `orivon://integrations` is sent them: each with its health and place, and one record per group with its heading and whether it can go back to the built-in |
| `integrations-domain.ts` | what that page may ask: list, move, switch, make default, go back to the built-in, remove, add from a site. Each field is checked here; the registry's refusals come back as a reason |
| `integrations-subsystem.ts` | creates the service and publishes it as `ctx.integrations` |

**Tied to Electron?** Only `integrations-subsystem.ts`, which publishes into the subsystem context. The rest is plain
TypeScript over `node:fs` and runs under plain vitest; `integrations-domain.ts` takes the page bridge's types from
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) and nothing else of Electron.

**What it depends on.** [`src/integrations/`](../../integrations/) (the model, the changes, the record),
[`src/contracts/`](../../contracts/), [`src/broker/policy/`](../../broker/policy/) (principals, origins, the standard-code rules),
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), and
[`src/loader/manifest/integrations.ts`](../../loader/manifest/integrations.ts) (the reader of a pinned declaration and its hash).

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
in a normal window. An exclusive group with no active row among those let in is served there by its idle built-in, including
one the person left with nothing active in a normal window; a group whose built-ins are all off has nothing active.

**The namespaces before Electron is ready.** `readInstalledNamespacesBeforeReady` reads `installed.json` synchronously, by the
same checks as the service, and answers the keys of the name-resolution rows that are not off. It does not check them
against the namespace grammar or the reserved list: a caller that composes them into a command-line switch has to.
