// What the specs of an AI agent share: the two sites that each offer one agent, how they are served, and how an agent is added from
// one of them through the install the test build exposes.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { agentSiteFiles } from '../apps/integrations/agent-fixture/site.mjs'

export const SITE_A = 'agenta.eth'
export const SITE_B = 'agentb.eth'
export const ORIGIN_A = `https://${SITE_A}`
export const ORIGIN_B = `https://${SITE_B}`
export const NAME_A = 'Helper agent'
export const NAME_B = 'Second agent'
export const PRINCIPAL_A = integrationPrincipal(ORIGIN_A, 'helper') ?? ''
export const PRINCIPAL_B = integrationPrincipal(ORIGIN_B, 'second') ?? ''
export const REPLACE_TITLE = 'Replace your AI agent?'
/** The agent that comes with the browser: its name on the Integrations page and in the questions. */
export const BUILT_IN_NAME = 'Orivon AI agent'
/** The names the rig's sites are published under, for `launchPhase`. */
export const AGENT_NAMES = { [SITE_A]: 'a', [SITE_B]: 'b' }
/** The account that controls each of those names, for `launchPhase`: the install proves who publishes a site by it, so the agent's rows are not stopped as an unproven publisher's are. */
export const AGENT_OWNERS = ownedByPublisher(SITE_A, SITE_B)

/** Serves the two sites, each offering one agent. */
export async function startAgentSites (): Promise<Rig> {
  return await startRig({
    a: await withDeclaredTree(agentSiteFiles({ appId: 'agent.a.example', agentId: 'helper', agentName: NAME_A })),
    b: await withDeclaredTree(agentSiteFiles({ appId: 'agent.b.example', agentId: 'second', agentName: NAME_B }))
  }, {})
}

interface InstallHook { readonly outcomes: Array<{ outcome: string, ids?: readonly string[] }> }

/** How each install the test hook started has ended, in order. */
export async function installedOutcomes (app: ElectronApplication): Promise<InstallHook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: InstallHook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/** Starts the install of what the site at `origin` offers; the questions are the person's to answer, and `installedOutcomes` says how it ended. */
export async function addFrom (app: ElectronApplication, origin: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url)
  }, `${origin}/`)
}

/** What the profile's settings file holds under `key` now, or undefined while it holds nothing. */
export function storedSetting (userData: string, key: string): unknown {
  try {
    return (JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as { values?: Record<string, unknown> }).values?.[key]
  } catch {
    return undefined
  }
}
