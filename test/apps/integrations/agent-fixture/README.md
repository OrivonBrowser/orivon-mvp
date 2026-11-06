# `test/apps/integrations/agent-fixture/`: a site that offers an AI agent

**What lives here.** `site.mjs` builds the files of an IPFS site that declares one `ai-agent` integration. The agent's page is the
seal probe's (`../seal-probe/files/`): it tries to reach a loopback probe in every way a page can, so a spec that runs the agent's
host reads from the probe what got out. The options name the site's app and the agent, so a spec can publish two sites that
each offer one agent and add the second to see the question about replacing the first. The specs in
[`test/integrations/`](../../../integrations/) publish the sites at `.eth` names and add the agents.

**What it depends on.** The seal probe's files, and nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
