// What the browser knows beside a request's bytes and hands the Crypto's second reading (`told`): what each score provider said of the contract, what the installed name systems
// declared for it and the addresses published for the site. All of it is other parties' words, passed on as data. Which subject it is about is the Crypto's own answer; nothing
// here reads the request.
import { createHash } from 'node:crypto'
import type { NameCallContract } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { canonicalJson } from '../../standards/canonical-json.js'
import { caip10For } from '../../trust/operation-subject.js'
import type { Subject, Told } from './crypto-client.js'
import type { Rating } from './operation-rating.js'

const MAX_ENTRIES = 16
const MAX_CONFIRMS = 64
const MAX_SIBLINGS = 64
const MAX_PUBLISHED = 256
const MAX_TEXT = 262_144

export type Declared = Told['declared'][number]

export interface DeclarationDeps {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revoked: (entry: IntegrationEntry) => boolean
  /** The id of the provider the router picks to answer for a namespace, for the caller that asks. */
  readonly answerer: (namespace: string, caller: string) => string | undefined
}

/** What a provider lists to confirm one entry of a declaration's `contracts`: `sha256:` and the digest of its canonical JSON. */
const hashOf = (entry: NameCallContract): string => `sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(entry)))).digest('hex')}`

/** What installed name systems declare for the contracts among `subjects`, and whether each answers for its namespace now. */
export function createDeclarations (deps: DeclarationDeps): (subjects: readonly Subject[], caller: string) => readonly Declared[] {
  return (subjects, caller) => {
    const contracts = new Set(subjects.filter((subject) => subject.role === 'contract').map((subject) => subject.id))
    if (contracts.size === 0) return []
    return deps.entries().flatMap((row): Declared[] => {
      const { declaration } = row
      if (row.builtIn || declaration?.type !== 'name-resolution') return []
      const all = declaration.contracts ?? []
      return all.flatMap((contract): Declared[] => {
        const id = caip10For({ chainId: contract.chainId, address: contract.address })
        if (id === undefined || !contracts.has(id)) return []
        const answers = row.key === contract.namespace && row.state === 'on' && row.principal !== undefined && !deps.revoked(row) && deps.answerer(contract.namespace, caller) === row.principal
        const siblings = all.filter((one) => one !== contract && one.chainId === contract.chainId).map((one) => one.address).slice(0, MAX_SIBLINGS)
        return [{ by: integrationSourceName(row.name), id: declaration.id, answers, hash: hashOf(contract), contract: JSON.stringify(contract), siblings }]
      })
    }).slice(0, MAX_ENTRIES)
  }
}

export function toldOf (rating: Pick<Rating, 'providers' | 'functions'>, declared: readonly Declared[], published: readonly string[] | undefined): Told {
  return {
    providers: rating.providers.slice(0, MAX_ENTRIES).map((provider) => {
      const listed = typeof provider.says === 'string' ? undefined : rating.functions.find((each) => each.by === provider.name)
      const functions = listed === undefined ? undefined : JSON.stringify(listed.functions)
      return {
        by: provider.name.slice(0, 128),
        says: typeof provider.says === 'string' ? provider.says : 'judged',
        ...(typeof provider.says === 'string' ? {} : { level: provider.says.level }),
        ...(functions === undefined || functions.length > MAX_TEXT ? {} : { functions }),
        ...(provider.nameCalls === undefined ? {} : { confirms: provider.nameCalls.slice(0, MAX_CONFIRMS) })
      }
    }),
    declared,
    ...(published === undefined ? {} : { published: published.slice(0, MAX_PUBLISHED) })
  }
}
