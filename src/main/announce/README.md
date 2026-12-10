# `src/main/announce/`: the settings core reads of the IPFS node

**What lives here.** The IPFS node's page answers the `publish` and `address` groups of `IPFS_0_2` and `IPFS_0_3` ([`../../packages/ipfs/node/`](../../packages/ipfs/node/README.md)): it announces a folder a site kept, makes
and lists its keys, keeps the names it puts again, and holds the node running while it announces or names something, all under the id the browser hands each call. The person's yes to such a call is the gate's
([`../standards/confirm-each-call/`](../standards/confirm-each-call/README.md), which keeps the book of the yes answers), and the check of what is published is the answering integration's own. What the report states of the
way to be reached, of the node's calls and of the pinning service is the IPFS package's sections (`packages.ipfs`, `packages.ipfs-pinning`). What is left here is the hook the settings of the package's page are read through.

| File | What it is |
|---|---|
| `node-settings-hook.ts` | The settings the person made on the package's page, as core reads them: the package fills it |

**Tied to Electron?** No. It takes what the process hands in.

**What it depends on.** Nothing.

**What it must never import.** `electron`; the verifier subsystem (what it needs is handed in); anything that opens a connection of its own.

**Owner stream.** `broker`.
