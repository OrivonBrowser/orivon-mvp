// The files of a site that offers an AI agent: the page of the seal probe (../seal-probe/), which tries to reach a loopback
// probe in every way a page can, declared as one `ai-agent` integration whose entry is that page. The spec decides the name the
// site is published under and which agent it offers, so two sites can each offer one.
import { sealProbeFiles } from '../seal-probe/site.mjs'

/**
 * @param {{ version?: string, appId?: string, agentId?: string, agentName?: string }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function agentSiteFiles (options = {}) {
  const { version = '1.0.0', appId = 'agent.site.example', agentId = 'helper', agentName = 'Helper agent' } = options
  const { '.well-known/orivon.json': _probeManifest, ...files } = sealProbeFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: `${agentName} site`,
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'ai-agent', id: agentId, name: agentName, entry: 'index.html' }]
    })
  }
}
