import type { Integration, Manifest } from '../../../contracts/index.js'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import type { FirstManifest } from '../../../loader/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { CodeProvider, ProviderTable } from '../../standards/standard-router.js'
import type { InstallPlanDeps } from '../install-plan.js'
import { createPackageNames } from '../package-names.js'
import type { StandardsRead } from '../planned-uses.js'
import { ORIGIN } from './support.js'

export const SHA = 'c'.repeat(64)

export const withUses = <T extends Integration>(declaration: T, ...uses: ReadonlyArray<string | { code: string, optional?: boolean }>): T =>
  ({ ...declaration, uses: uses.map((use) => ({ ...(typeof use === 'string' ? { code: use } : use), why: 'Needed.' })) })

/** A module of another kind, defined by bisq.eth, shaped from the fixture. */
function thirdParty (code: string, kind: StandardModule['kind'], section: 'addresses' | 'account' | 'payments' | 'read', effect = 'none'): StandardModule {
  const { profiles: _, ...base } = moduleJson()
  return {
    ...base,
    code,
    kind,
    groups: { main: { ...base.groups.read, words: 'Use it', section } },
    functions: { act: { ...base.functions.getBlockHeight, group: 'main', effect } },
    behaviour: { text: 'act answers.', vectors: [] }
  } as unknown as StandardModule
}

export const MODULES = {
  address: thirdParty('LIST_0_1@bisq.eth', 'crypto', 'addresses'),
  account: thirdParty('SIGN_0_1@bisq.eth', 'network-node', 'read', 'account'),
  payments: thirdParty('PAY_0_1@bisq.eth', 'network-node', 'payments'),
  signing: thirdParty('SIGNER_0_1@bisq.eth', 'network-node', 'account', 'account'),
  read: thirdParty('QUOTE_0_1@bisq.eth', 'network-node', 'read', 'network'),
  crypto: thirdParty('XMR_0_1@bisq.eth', 'crypto', 'read')
}

export function standardsWith (extra: readonly StandardModule[] = Object.values(MODULES), providers?: ProviderTable): StandardsRead {
  return { view: createStandardRegistry([...OFFICIAL_MODULES, ...extra]).asView(), providers }
}

export function providerTable (...providers: CodeProvider[]): ProviderTable {
  return {
    providersFor: (code) => providers.filter((provider) => provider.codes.includes(code) && provider.id !== 'browser'),
    coreFor: (code) => providers.filter((provider) => provider.codes.includes(code) && provider.id === 'browser')
  }
}

export const ROOT: ContentAddress = { identity: 'cid:bafyroot', type: 'ipfs', via: 'content', pointersVerified: true }

/** `over` is the rest of the manifest: its `id`, `name` and `package`. */
export const manifestRead = (integrations: readonly Integration[] | undefined, origin = ORIGIN, over: Record<string, unknown> = {}): FirstManifest =>
  ({ kind: 'app', canonicalOrigin: origin, manifest: { integrations, ...over } as unknown as Manifest, bytes: new Uint8Array([1]), content: ROOT })

export interface Spy {
  readonly deps: InstallPlanDeps
  readonly reads: string[]
}

export function planDeps (read: FirstManifest, over: Partial<InstallPlanDeps> = {}): Spy {
  const reads: string[] = []
  const deps: InstallPlanDeps = {
    loader: { readManifest: async (url) => { reads.push(url); return read } },
    integrations: { entries: () => [], privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => 1024, roomForRecords: () => 1024, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: () => undefined },
    packageNames: createPackageNames({ userData: undefined }),
    standards: standardsWith(),
    softeningFor: async () => ({ level: undefined, badge: { level: 3 } }),
    now: () => 77,
    ...over
  }
  return { deps, reads }
}
