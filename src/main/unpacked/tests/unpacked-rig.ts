// A folder loaded as an unpacked integration over the install rig: a real folder in a temporary directory, the real registry, grant store, bundle store and
// question script of the integrations' own tests, and an install that is the one the rig builds, so what the tests read is what every install does.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { COMPONENT_NODE_STANDARD, componentNodeIntegrations, componentNodeSiteFiles, componentNodeStandard } from '../../../../test/apps/integrations/component-node/site.mjs'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { NodeHosting } from '../../integrations/node-hosting.js'
import { removeIntegration } from '../../integrations/remove-integration.js'
import { createTurns } from '../../integrations/turns.js'
import { createUpdateKept } from '../../integrations/update-kept.js'
import { createRig } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { createUnpackedInstall } from '../unpacked-install.js'
import type { UnpackedInstall } from '../unpacked-install.js'

export type Files = Record<string, string | Uint8Array>

const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')

export interface UnpackedRig {
  readonly made: Rig
  readonly unpacked: UnpackedInstall
  /** The folder's real path. */
  readonly folder: string
  /** Where the folder is served: the origin it is installed at. */
  readonly origin: string
  readonly sleep: ReturnType<typeof vi.fn<(principal: Principal) => Promise<void>>>
  readonly relaunch: ReturnType<typeof vi.fn<() => Promise<void>>>
  readonly kept: ReturnType<typeof createUpdateKept>
  /** Replaces what the folder holds with `files`. */
  readonly put: (files: Files) => void
  readonly dispose: () => void
}

/** What a correct calculator component answers, which the fake node host passes to the vectors. */
export const arithmetic: ConformanceInvoke = async (fn, args) => {
  const [left, right] = args as [number, number]
  if (fn === 'add') return left + right
  if (fn === 'multiply') return left * right
  if (right === 0) throw Object.assign(new Error('zero divisor'), { code: 'invalid' })
  return left / right
}

/** A host that starts at once and answers with `invoke`. */
export const nodesAnswering = (invoke: ConformanceInvoke): NodeHosting => ({
  start: async () => ({ ok: true, invokeFor: () => invoke, end: async () => undefined })
})

/** The files of the calculator node's site with the code it defines named for `host`: a standard may be defined only by the site whose name it ends in. */
export function calculatorFolder (host: string, wrong = false): Files {
  const code = `CALC_0_1@${host}`
  const standard = JSON.parse(new TextDecoder().decode(componentNodeStandard(wrong))) as { code: string }
  standard.code = code
  const bytes = new TextEncoder().encode(JSON.stringify(standard, null, 2))
  const integrations = (componentNodeIntegrations({ wrong }) as Record<string, unknown>[]).map((declaration) => declaration['type'] === 'standard' ? { ...declaration, code, hash: sha256(bytes) } : { ...declaration, codes: [code] })
  const files = componentNodeSiteFiles({ wrong, integrations }) as Files
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as Record<string, unknown>
  return { ...files, [COMPONENT_NODE_STANDARD]: bytes, '.well-known/orivon.json': JSON.stringify({ ...manifest, standards: [code] }) }
}

/** The folder's own name for a folder made in a temporary directory: the part after the last separator. */
export const nameOf = (folder: string): string => folder.split(/[\\/]/).pop() ?? folder

export function unpackedRig (over: { privateSession?: boolean, nodes?: NodeHosting } = {}): UnpackedRig {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-unpacked-fixture-')))
  const origin = unpackedOrigin(slugOf(folder, sha256(folder)))
  const made = createRig({ privateSession: over.privateSession ?? false })
  const turns = createTurns()
  const sleep = vi.fn(async (_principal: Principal) => {})
  const end = vi.fn(async (_principal: Principal) => {})
  const relaunch = vi.fn(async () => {})
  const kept = createUpdateKept({ userData: undefined, log: () => {} })
  const removal = { integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, endHost: async () => {}, forgetKept: async () => {}, refuseStarts: () => {}, allowStarts: () => {} }
  const unpacked = createUnpackedInstall({
    install: { ...made.deps, ...(over.nodes === undefined ? {} : { nodes: over.nodes }) },
    turns,
    userData: made.userData,
    privateSession: over.privateSession ?? false,
    updates: { hosts: { sleep, end }, relaunch, kept },
    remove: async (id) => await turns(async () => await removeIntegration(removal, id))
  })
  const put = (files: Files): void => {
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true, force: true })
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), content)
    }
  }
  return { made, unpacked, folder, origin, sleep, relaunch, kept, put, dispose: () => { made.dispose(); rmSync(folder, { recursive: true, force: true }) } }
}
