import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Integration, IntegrationType } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../../../broker/grants/code-grant-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'

export const ORIGIN = 'https://site.example'
export const OTHER_ORIGIN = 'https://other.example'
/** An origin whose rows and records are never written (T13c). */
export const LOOPBACK = 'http://127.0.0.1:8080'

export const profile = (): string => mkdtempSync(join(tmpdir(), 'orivon-integrations-'))

export const cryptoDeclaration = (id: string, codes: readonly string[] = ['XMR_0_1']): Integration => ({ type: 'crypto', id, name: id.toUpperCase(), codes })
export const resolverDeclaration = (id: string, namespaces: readonly string[]): Integration => ({ type: 'name-resolution', id, name: id.toUpperCase(), namespaces })
export const nodeDeclaration = (id: string, codes: readonly string[]): Integration => ({ type: 'network-node', id, name: id.toUpperCase(), codes })

export function builtIn (name: string, type: IntegrationType, key: string, extra: Partial<NewBuiltIn> = {}): NewBuiltIn {
  return { builtIn: true, id: `builtin:${name}`, type, key, name: name.toUpperCase(), installedAt: 1, ...extra }
}

/** An installed row with the hash the loader would give its declaration. */
export function installed (declaration: Integration, key: string, origin = ORIGIN, extra: Partial<NewInstalled> = {}): NewInstalled {
  return { builtIn: false, origin, declaration, declarationHash: declarationHashOf(declaration), key, installedAt: 2, ...extra }
}

/** The entries after adding each input in turn; throws on a refusal. */
export function seeded (...inputs: Array<NewBuiltIn | NewInstalled>): readonly IntegrationEntry[] {
  return inputs.reduce<readonly IntegrationEntry[]>((entries, input) => {
    const edit = add(entries, input)
    if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
    return edit.entries
  }, [])
}

export function grantFor (declaration: Integration, origin = ORIGIN, extra: Partial<IntegrationGrant> = {}): IntegrationGrant {
  const principal = integrationPrincipal(origin, declaration.id)
  if (principal === null) throw new Error('no principal')
  return {
    principal,
    origin,
    declarationId: declaration.id,
    type: declaration.type,
    scope: 'browser',
    grants: [{ id: declaration.type, risk: 8, optional: false, on: true }],
    uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }],
    providerOverrides: {},
    declarationHash: declarationHashOf(declaration),
    grantedAt: 3,
    ...extra
  }
}

/** A ledger file held in memory, whose writes the disk refuses while `refusing.on` is set. */
export function memoryDisk (): { readonly storage: CodeGrantStorage, readonly refusing: { on: boolean } } {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  const refusing = { on: false }
  const storage: CodeGrantStorage = {
    read: (principal) => files.get(principal),
    write: (principal, rows) => {
      if (refusing.on) throw new Error('disk refused')
      files.set(principal, rows)
    },
    delete: (principal) => {
      if (refusing.on) throw new Error('disk refused')
      files.delete(principal)
    },
    listPrincipals: () => [...files.keys()]
  }
  return { storage, refusing }
}

/** `count` distinct widget rows of `origin`: the cheapest rows that read back as rows, for a registry that is full. */
export function widgetRows (count: number, origin = ORIGIN): IntegrationEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${origin}#widget:w${String(index)}`, type: 'dashboard', key: `widget:w${String(index)}`, origin, builtIn: false, name: `W${String(index)}`, scope: 'browser', state: 'on', order: 0,
    widget: { id: `w${String(index)}`, name: `W${String(index)}`, entry: 'w.html' }, installedAt: 1
  }) as IntegrationEntry)
}
