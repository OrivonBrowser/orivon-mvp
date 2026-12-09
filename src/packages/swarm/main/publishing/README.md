# `src/packages/swarm/main/publishing/`: what answers Swarm's publish group in the browser's own code, until the package's page does

**What lives here.** The tied half of publishing to Swarm: the publisher (`../../publisher/`) built over the browser's own parts, for as long as `SWARM_0_2` and `SWARM_0_3`
mark their `publish` group `coreAnswered` and `../../../../main/standards/builtin-providers/swarm-publish.ts` answers it. It asks the person on the sheets the
browser draws, checks the folder before it is sent, reaches the node the person named through the browser's route, and seals the feed keys in the profile. When the group
is answered by an integration under the core's `confirmEachCall` gate, the gate asks the person's yes and what the files hold is the integration's to check, and the files here that ask and install are removed.

| File | What it is | Tied to Electron? |
|---|---|---|
| `install-publisher.ts` | Builds the process's publisher over the verifier requests, the check before publishing, the question panel, the Swarm node and the secret store, and gives the report the reader of what it did | Yes: the panel's tab, `safeStorage`, the profile folder |
| `installed.ts` | The publisher the process runs, for the parts of the shell that reach what it keeps without being handed it: the Swarm package page (the uploads under way) and the Delete of a site (its feed keys) | No |
| `confirm.ts` | What says yes before an upload (the check before publishing, the person's yes on the sheet, a yes kept per caller, content id and network, the mode's yes) and before a feed is pointed at a reference not uploaded here | No: its question panel is handed in |
| `yes-sheet.ts` | The sheets that ask the person for their yes (to an upload, and to a feed pointed at what was not uploaded here), and the notice: pure over what they are given | No |
| `notifier.ts` | The notice that says why nothing was sent, shown at most once in a while for one site | No |
| `own-node/` | The node the person named: its address rule, the fence that judges where a name connected, the token's vault, the check and the person's choice (its README) | Yes, through the route and the session |

**What it may import.** The publisher beside it, core's generic machinery and, while they are core's, the check before publishing (`../../../../main/publish-scan/`), the
question panel and the announcer's book of yes answers. **What it must never import.** Another package. Nothing here sends a request to the node but through the publisher.
