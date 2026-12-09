# `src/packages/swarm/main/publishing/`: what answers Swarm's publish group in the browser's own code, until the package's page does

**What lives here.** The tied half of the older codes' feeds: the publisher's feed flow (`../../publisher/`) built over the browser's own parts, for as long as `SWARM_0_2` and `SWARM_0_3` mark their `publish` group
`coreAnswered` and `../../../../main/standards/builtin-providers/swarm-publish.ts` answers it. It asks the person on the sheet the browser draws before a feed is pointed at a reference not uploaded here, and seals the feed keys in the
profile. An upload is the Swarm node's page's, behind the gate's yes (`../../integration/`): nothing here reads a folder a site keeps or sends one to the node.

| File | What it is | Tied to Electron? |
|---|---|---|
| `install-publisher.ts` | Builds the process's publisher over the question panel, the Swarm node and the secret store, and gives the report the reader of what it did | Yes: the panel's tab, `safeStorage`, the profile folder |
| `old-codes.ts` | The words the older codes' `upload` answers with, which name `SWARM_0_4`: the browser's provider for those codes imports them from the package | No |
| `installed.ts` | The publisher the process runs, for the parts of the shell that reach what it keeps without being handed it: the Delete of a site (its feed keys) | No |
| `confirm.ts` | What says yes before a feed is pointed at a reference not uploaded here (the person's yes on the sheet, a yes kept per caller, reference and network, the mode's yes) | No: its question panel is handed in |
| `yes-sheet.ts` | The sheet that asks the person for their yes to pointing a feed at a reference not uploaded here, and the notice: pure over what they are given | No |
| `notifier.ts` | The notice that says why nothing was sent, shown at most once in a while for one site | No |

**What it may import.** The publisher beside it, core's generic machinery and, while they are core's, the question panel and the announcer's book of yes answers. **What it must never import.** Another package. Nothing here sends a request to the node but through the publisher.
