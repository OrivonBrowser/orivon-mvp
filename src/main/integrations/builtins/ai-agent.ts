// The row of the AI agent the browser ships. It is described as a row that runs a bundle (`NewBuiltIn.hosted`): its principal, origin and
// declaration are an installed agent's, from the declaration the bundle carries, and its files are the browser's own (src/main/builtin-agent/).
import { AGENT_DECLARATION, AGENT_NAME, AGENT_ORIGIN, AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { embeddedBundleHash } from '../../builtin-agent/embedded.js'
import { ORIVON_MARK } from './marks.js'

export const aiAgentSource = (): readonly NewBuiltIn[] => {
  const bundleHash = embeddedBundleHash()
  return [{
    builtIn: true,
    id: AGENT_ROW_ID,
    type: 'ai-agent',
    key: 'ai-agent',
    name: AGENT_NAME,
    icon: ORIVON_MARK,
    hosted: { origin: AGENT_ORIGIN, declaration: AGENT_DECLARATION, declarationHash: declarationHashOf(AGENT_DECLARATION), ...(bundleHash === undefined ? {} : { bundleHash }) },
    installedAt: 0
  }]
}
