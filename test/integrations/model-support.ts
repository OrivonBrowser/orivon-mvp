// What the specs of LLM_0_1 share: a launch of the shell over the site of test/apps/integrations/scripted-model/ with its standard and its pages
// installed as integrations (two scripted models, a router-ordered pair, and the asker that declares the code in its `uses`), the record each
// scripted model keeps of what it was asked, and a bare site that calls the asker as a page does.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, rigsEnv, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ASK_CODE, MODEL_CODE, MODEL_SITE, scriptedModelBundle } from '../apps/integrations/scripted-model/site.mjs'
import { openSite } from './code-support.js'
import { mappedNames, nameFixtures } from './hosted-road-support.js'
import { callCode } from './use-support.js'
import type { CodeOutcome } from './use-support.js'
import { seam } from './install-seam-support.js'

export { ASK_CODE, MODEL_CODE }
export { seam }

export const ORIGIN = `https://${MODEL_SITE}`
export type NodeId = 'a' | 'b' | 'asker'
export const principalOf = (id: NodeId): string => integrationPrincipal(ORIGIN, id) ?? ''

/** What a scripted model recorded: the functions it was asked, those the browser withdrew, those whose stream it was given back, and what each request it answered carried. */
export interface ModelState {
  readonly name: string
  readonly started: string[]
  readonly cancelled: string[]
  readonly left: string[]
  readonly requests: ReadonlyArray<{ readonly model: string, readonly messages: number, readonly last: string, readonly lastFull: string, readonly allText: string, readonly tools: string[], readonly toolEnds: Readonly<Record<string, string>>, readonly images: number, readonly instructions: number, readonly instructionsFull: string, readonly conversationId: string | null }>
}

/** What the asker saw of one answer: the items it read in order, the final value, and the code of the error that ended the stream. */
export interface Answer {
  readonly items: ReadonlyArray<Record<string, any>>
  readonly final: { readonly stopReason: string, readonly usage: { readonly inputTokens: number, readonly outputTokens: number } } | null
  readonly error: string | null
}

export interface ModelRun {
  /** The servers of the site, kept for a launch on the same profile. */
  readonly rig: Rig
  readonly app: ElectronApplication
  readonly chrome: Page
  /** What the scripted model `a` or `b` recorded. */
  state: (id: 'a' | 'b') => Promise<ModelState>
  reset: () => Promise<void>
  /** Makes a scripted model fail before its first item (`refuse`), after it (`drop`), or serve again. */
  setMode: (id: 'a' | 'b', mode: 'refuse' | 'drop' | 'serve') => Promise<void>
  /** A site of its own, open in the active tab and granted the asker's code. */
  consumer: (id: string) => Promise<{ site: AppServer, view: Page }>
  /** The asker's `chat`, called by a page of `site`, and what it reported. */
  chat: (asker: { site: AppServer, view: Page }, prompt: string, options?: Record<string, unknown>) => Promise<Answer>
  close: () => Promise<void>
}

/** What a spec adds to the launch: the environment, the switches of the browser, and a profile to run on again (the site is then already installed). */
export interface LaunchOptions {
  readonly env?: Record<string, string>
  readonly args?: string[]
  readonly reuse?: string
  /** The servers of an earlier launch, to run on again. */
  readonly rig?: Rig
  /** The colour scheme the shell runs in; a launch with none follows the system. */
  readonly scheme?: 'light' | 'dark'
  /**
   * The public names a fixture on this computer answers for the integrations' sockets (name -> loopback port, on 443), with the certificate they serve and a folder for its file: a pattern that names a
   * host never reaches this computer by itself.
   */
  readonly standIns?: { readonly dir: string, readonly certificate: { readonly cert: string }, readonly hosts: Readonly<Record<string, number>> }
  /** The names the run treats as public servers whose connection to this computer is let through (a hosted service the resolver rules send to a fixture); the names `args` map to this computer when absent. */
  readonly names?: readonly string[]
  /** Sites served beside the scripted models', by name: what a spec then installs itself. */
  readonly sites?: Readonly<Record<string, Record<string, Uint8Array | string>>>
}

/** The launch environment of `standIns`, with the rig's own stand-ins and certificate kept beside them. */
function standInEnv (rig: Rig, { dir, certificate, hosts }: NonNullable<LaunchOptions['standIns']>): Record<string, string> {
  const own = rigsEnv(rig)
  const servers = JSON.parse(own['ORIVON_TEST_INTEGRATION_SERVERS'] ?? '{}') as Record<string, number>
  for (const [name, port] of Object.entries(hosts)) servers[`${name}:443`] = port
  const path = join(dir, 'fixture-ca.pem')
  writeFileSync(path, `${own['NODE_EXTRA_CA_CERTS'] === undefined ? '' : readFileSync(own['NODE_EXTRA_CA_CERTS'], 'utf8')}\n${certificate.cert}`)
  return { ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify(servers), NODE_EXTRA_CA_CERTS: path }
}

/** Launches the shell, installs the site's standard and pages, orders scripted model `a` before `b`, and starts the hosts. */
export async function launchModels (options: LaunchOptions = {}): Promise<ModelRun> {
  const sites = Object.entries(options.sites ?? {})
  const rig = options.rig ?? await startRig({ v1: await withDeclaredTree(scriptedModelBundle()), ...Object.fromEntries(await Promise.all(sites.map(async ([name, files]) => [name, await withDeclaredTree(files)]))) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, {
      names: { [MODEL_SITE]: 'v1', ...Object.fromEntries(sites.map(([name]) => [name, name])) },
      owners: ownedByPublisher(MODEL_SITE, ...sites.map(([name]) => name)),
      ...(options.env === undefined && options.standIns === undefined ? {} : { env: { ...options.env, ...(options.standIns === undefined ? {} : standInEnv(rig, options.standIns)) } }),
      ...(options.args === undefined ? {} : { args: options.args }),
      ...(options.reuse === undefined ? {} : { reuse: options.reuse }),
      ...(options.scheme === undefined ? {} : { scheme: options.scheme })
    })
    const hosted = options.names ?? mappedNames(options.args ?? [])
    if (hosted.length > 0) await nameFixtures(app, hosted)
    if (options.reuse !== undefined) {
      for (const id of ['a', 'b', 'asker'] as const) {
        const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principalOf(id))
        if (!started.ok) throw new Error(`the host of ${id} did not start: ${JSON.stringify(started)}`)
      }
      return running(app, rig)
    }
    // A network node may use only a code whose definition the browser holds, so the standard goes in before the pages that answer it.
    const standard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['ask-standard'])
    const nodes = await seam<{ outcome: string, refusals?: unknown }>(app, 'install', `${ORIGIN}/`, ['a', 'b', 'asker'])
    if (standard.outcome !== 'installed' || nodes.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standard, nodes])}`)
    const first = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${ORIGIN}#a`)
    const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', `${ORIGIN}#a`, first?.key ?? '', 0)
    if (!placed.ok) throw new Error(`copy a was not placed first: ${JSON.stringify(placed)}`)
    for (const id of ['a', 'b', 'asker'] as const) {
      const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principalOf(id))
      if (!started.ok) throw new Error(`the host of ${id} did not start: ${JSON.stringify(started)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  return running(app, rig)
}

function running (app: ElectronApplication, rig: Rig): ModelRun {
  const servers: AppServer[] = []
  return {
    rig,
    app,
    chrome: findChrome(app),
    state: async (id) => await seam<ModelState>(app, 'call', principalOf(id), 'nodeState'),
    reset: async () => {
      await seam(app, 'call', principalOf('a'), 'resetNodeState')
      await seam(app, 'call', principalOf('b'), 'resetNodeState')
    },
    setMode: async (id, mode) => { await seam(app, 'call', principalOf(id), 'setMode', mode) },
    consumer: async (id) => {
      const opened = await openSite(app, findChrome(app), id, [{ code: ASK_CODE, groups: ['ask'] }])
      servers.push(opened.site)
      return opened
    },
    chat: async (asker, prompt, options) => {
      const outcome: CodeOutcome = await callCode(asker.site, asker.view, ASK_CODE, 'chat', options === undefined ? [prompt] : [prompt, options])
      if (!('value' in outcome)) throw new Error(`the asker did not answer: ${outcome.error}`)
      return JSON.parse(outcome.value as string) as Answer
    },
    close: async () => {
      await closeElectron(app)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await rig.close()
    }
  }
}

/** Waits until `ready` holds of what the scripted model `id` recorded. */
export async function modelWhen (run: ModelRun, id: 'a' | 'b', ready: (state: ModelState) => boolean, timeoutMs = 20_000): Promise<ModelState> {
  let seen = await run.state(id)
  await waitFor(async () => { seen = await run.state(id); return ready(seen) }, timeoutMs)
  return seen
}
