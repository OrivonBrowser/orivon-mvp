// The sites the default profile gives permissions to (`resources/default-profile/site-permissions.json`): a question one of them would raise is answered
// yes without being drawn, when the list covers it and the page is the one the site's name leads to. A question it does not cover is drawn whole, as any site gets it. What the person switched off is never given back here (`DESIGN.md`). No Electron.
import type { Broker } from '../../broker/broker-contracts.js'
import type { CodeGrantAnswer, CodeGrantPlan, PlanCode } from '../../broker/use-contracts.js'
import { patternSetFromCapabilities, widensAskedLimits } from '../../broker/policy/manifest-patterns.js'
import { widensAuthority } from '../../broker/policy/update.js'
import type { PatternSet } from '../../broker/policy/update.js'
import type { CapabilityKind, Manifest } from '../../contracts/index.js'
import type { SitePermissions } from '../default-profile/site-permissions.js'
import { tabIdOf } from './ask-caller.js'
import type { CodeGrantShow } from './code-grant-request.js'
import type { GivenRecord } from './given-record.js'
import type { InstallConsentPrompt } from './install-consent.js'
import type { ConsentPrompt } from './request-grant.js'
import type { CapabilityPromptPrompt } from './update-outcomes.js'

export interface GivenSitesDeps {
  /** By the origin each site is served at. */
  readonly sites: ReadonlyMap<string, Pick<SitePermissions, 'capabilities' | 'standards'>>
  readonly broker: { readonly app: Pick<Broker['app'], 'manifest'>, readonly use: Pick<Broker['use'], 'granted'>, readonly onGrantsChanged: Broker['onGrantsChanged'] }
  readonly record: GivenRecord
  /** Whether the page `tab` shows at `origin` is the one its name leads to, by a proven name and no web server's word: anything else could answer under a listed name. */
  readonly named: (origin: string, tab: number | undefined) => Promise<boolean>
  /** Whether the person closed the site's first question with every switch off, so it is a plain website to them. */
  readonly refused: (origin: string) => boolean
}

/** Each member wraps the question of one door, and draws it when the list does not answer it. */
export interface GivenSites {
  /** The question of a first visit, and of an install. */
  readonly install: (ask: InstallConsentPrompt) => InstallConsentPrompt
  /** The question of an update that asks for more than is held. */
  readonly update: (ask: CapabilityPromptPrompt) => CapabilityPromptPrompt
  /** The question of `orivon.app.requestGrant`. */
  readonly request: (ask: ConsentPrompt) => ConsentPrompt
  /** The question of `orivon.use`. */
  readonly use: (ask: CodeGrantShow) => CodeGrantShow
  /** Whether the list gives `origin` the capability, held or not. */
  readonly gives: (origin: string, capability: CapabilityKind) => boolean
  /** The person's permissions of `origin` were reset, or of every site: it is given its list again. */
  readonly reset: (origin?: string) => void
}

export function createGivenSites ({ sites, broker, record, named, refused }: GivenSitesDeps): GivenSites {
  /** Whether the list covers `asked`, which `manifest` declares: its patterns, and the limits no pattern shows. */
  const coversCapabilities = (origin: string, manifest: Manifest, asked: PatternSet): boolean => {
    const given = sites.get(origin)?.capabilities
    return given !== undefined && !widensAuthority(patternSetFromCapabilities(given), asked) && !widensAskedLimits(given, manifest.capabilities, asked)
  }

  /** The groups of `entry` still to be asked, apart: the ones the list answers, and the others. */
  const splitOf = (origin: string, entry: PlanCode): { readonly given: readonly string[], readonly others: readonly string[] } => {
    const standards = sites.get(origin)?.standards ?? {}
    const listed = entry.known && Object.hasOwn(standards, entry.code) ? standards[entry.code] ?? [] : []
    const left = entry.groups.filter((group) => !group.alreadyGranted && group.declined !== true).map((group) => group.id)
    const isGiven = (group: string): boolean => listed.includes(group) && !record.has(origin, entry.code, group)
    return { given: left.filter(isGiven), others: left.filter((group) => !isGiven(group)) }
  }

  /** The list's yes to what is left to ask of `plan`. */
  const codesGiven = (origin: string, plan: CodeGrantPlan | undefined): CodeGrantAnswer['groups'] =>
    (plan?.codes ?? []).filter((entry) => !entry.declined).map((entry) => ({ code: entry.code, groups: splitOf(origin, entry).given })).filter((entry) => entry.groups.length > 0)

  /** Whether the list answers all that is left to ask of `plan`. */
  const coversCodes = (origin: string, plan: CodeGrantPlan): boolean =>
    plan.codes.every((entry) => entry.declined || (entry.known && splitOf(origin, entry).others.length === 0))

  /** The person was asked about these groups, so from now on the answer is theirs. */
  const recordAsked = (origin: string, plan: CodeGrantPlan): void => {
    if (sites.has(origin)) record.add(origin, plan.codes.flatMap((entry) => entry.groups.map((group) => ({ code: entry.code, group: group.id }))))
  }

  const noteHeld = (origin: string): void => {
    if (sites.has(origin)) record.add(origin, broker.use.granted(origin))
  }
  for (const origin of sites.keys()) noteHeld(origin)
  broker.onGrantsChanged((origin, scope) => { if (scope === 'code') noteHeld(origin) }, 'given-sites')

  return {
    install: (ask) => async (...question) => {
      const [origin, manifest, capabilities, caller, plan] = question
      if (sites.has(origin)) {
        const declared = patternSetFromCapabilities(manifest.capabilities)
        const asked = Object.fromEntries(capabilities.map((kind) => [kind, declared[kind] ?? []])) as PatternSet
        // The question lists every group of a declared code, used or not. One the list lacks is no refusal: the site asks for it when it uses it.
        if (coversCapabilities(origin, manifest, asked) && await named(origin, tabIdOf(caller))) return { capabilities, codes: codesGiven(origin, plan) }
      }
      const answer = await ask(...question)
      if (answer !== null && plan !== undefined) recordAsked(origin, plan)
      return answer
    },

    update: (ask) => async (...question) => {
      const [origin, manifest, requested, caller] = question
      if (coversCapabilities(origin, manifest, requested) && await named(origin, tabIdOf(caller))) return true
      return await ask(...question)
    },

    request: (ask) => async (...question) => {
      const [origin, capability, patterns, caller] = question
      if (sites.has(origin)) {
        const manifest = await broker.app.manifest(origin).catch(() => undefined)
        const asked: Partial<Record<CapabilityKind, readonly string[]>> = { [capability]: patterns }
        if (manifest !== undefined && coversCapabilities(origin, manifest, asked) && await named(origin, tabIdOf(caller))) return true
      }
      return await ask(...question)
    },

    use: (ask) => async (origin, plan, caller, signal) => {
      const codes = refused(origin) || !coversCodes(origin, plan) ? [] : codesGiven(origin, plan)
      if (codes.length > 0 && await named(origin, tabIdOf(caller))) return { decision: 'remembered', groups: codes }
      const answer = await ask(origin, plan, caller, signal)
      recordAsked(origin, plan)
      return answer
    },

    gives: (origin, capability) => patternSetFromCapabilities(sites.get(origin)?.capabilities ?? {})[capability] !== undefined,

    reset: (origin) => { record.forget(origin) }
  }
}
