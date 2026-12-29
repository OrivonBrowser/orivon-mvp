# `test/apps/integrations/agent-fixture/`: a site that offers an AI agent

**What lives here.** `site.mjs` builds the files of an IPFS site that declares one `ai-agent` integration. The agent's hidden page
(`index.html`, `host.js`) holds the seal probe's page (`../seal-probe/files/`), which tries to reach a loopback probe in every way a
page can, answers its panel on the `agent-fixture` BroadcastChannel (`hello` is acknowledged, `ask` comes back as an `echo`) and, on
request, holds one call to `WEB3_SCORE_0_1` in flight (`holdCall`). The panel (`panel.html`, `panel.js`) holds the probe as well, so a
spec reads what the panel reaches as it reads what the host does, and shows what comes back over the channel. Its Save button hands the files a spec left in `window.files` to
`window.orivonAgentPanel.saveFolder` and shows the answer. The options name the
site's app and the agent, so a spec can publish two sites that each offer one agent and add the second to see the question about
replacing the first. `optionalKeep` adds a use of `IPFS_0_1` the person may switch off, for the question's rows to start on or off. The specs in [`test/integrations/`](../../../integrations/) publish the sites at `.eth` names and add the agents.

**What it depends on.** The seal probe's files, and nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
