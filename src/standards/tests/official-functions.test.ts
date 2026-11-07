import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../official/index.js'

/** What `official-functions.json` records of a module: the functions with the group each is in (a provider built against the list answers every one, and a grant is asked per group) and the groups each profile keeps (a provider of a profile answers those groups). */
interface Recorded {
  readonly functions: Readonly<Record<string, string>>
  readonly profiles?: Readonly<Record<string, readonly string[]>>
}

const RELEASED = JSON.parse(readFileSync(join(import.meta.dirname, 'official-functions.json'), 'utf8')) as Record<string, Recorded>

const NOW: Record<string, Recorded> = Object.fromEntries(OFFICIAL_MODULES.map((module) => [module.code, {
  functions: Object.fromEntries(Object.entries(module.functions).map(([name, definition]) => [name, definition.group])),
  ...(module.profiles === undefined ? {} : { profiles: module.profiles })
}]))

const ADDED = 'A provider built before the function was added lacks it, so the browser refuses that provider\'s whole code and sends every call for the code to the next provider, or to the node Orivon ships (Health says which). Add the function, with its group, to src/standards/tests/official-functions.json and record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, with the providers to rebuild.'

const MOVED = 'A grant to the old group no longer covers the function, and one to the new group now does. Record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, then change its group in src/standards/tests/official-functions.json.'

const PROFILED = 'A provider of a profile answers the groups the profile keeps, so one built before the change lacks the functions of a group the profile gained, and a grant the profile no longer keeps is no longer asked. Record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, with the providers to rebuild, then change the profile in src/standards/tests/official-functions.json.'

const functionsOf = (recorded: Record<string, Recorded>, code: string): Readonly<Record<string, string>> => recorded[code]?.functions ?? {}

const profilesOf = (recorded: Record<string, Recorded>, code: string): Readonly<Record<string, readonly string[]>> => recorded[code]?.profiles ?? {}

const groupsOf = (groups: readonly string[] | undefined): string => groups === undefined ? 'none' : [...groups].sort().join(', ')

describe('the functions of the official modules', () => {
  it('are the ones the list names, so that a function added to a standard is noted for the release that carries it', () => {
    const added = Object.keys(NOW).flatMap((code) => Object.keys(functionsOf(NOW, code)).filter((name) => !(name in functionsOf(RELEASED, code))).map((name) => `${code}.${name}`))
    expect(added, ADDED).toEqual([])
  })

  it('are not fewer: a function taken out of a standard breaks every app and provider that calls it', () => {
    const removed = Object.keys(RELEASED).flatMap((code) => Object.keys(functionsOf(RELEASED, code)).filter((name) => !(name in functionsOf(NOW, code))).map((name) => `${code}.${name}`))
    expect(removed, 'Record it under "### Changed for apps" in CHANGELOG.md as `standards/<CODE>`, then remove the function from src/standards/tests/official-functions.json.').toEqual([])
  })

  it('are in the groups the list names: a function moved to another group changes what a grant to the old group lets a site call', () => {
    const moved = Object.keys(NOW).flatMap((code) => Object.entries(functionsOf(NOW, code))
      .filter(([name, group]) => functionsOf(RELEASED, code)[name] !== undefined && functionsOf(RELEASED, code)[name] !== group)
      .map(([name, group]) => `${code}.${name}: ${functionsOf(RELEASED, code)[name] ?? ''} to ${group}`))
    expect(moved, MOVED).toEqual([])
  })

  it('are in profiles that keep the groups the list names: a profile that gains or loses a group changes what a provider of it must answer', () => {
    const changed = [...new Set([...Object.keys(NOW), ...Object.keys(RELEASED)])].flatMap((code) => {
      const now = profilesOf(NOW, code)
      const released = profilesOf(RELEASED, code)
      return [...new Set([...Object.keys(now), ...Object.keys(released)])]
        .filter((profile) => groupsOf(now[profile]) !== groupsOf(released[profile]))
        .map((profile) => `${code} ${profile}: ${groupsOf(released[profile])} to ${groupsOf(now[profile])}`)
    })
    expect(changed, PROFILED).toEqual([])
  })

  it('list every official module, none twice', () => {
    expect(Object.keys(RELEASED).sort()).toEqual(Object.keys(NOW).sort())
  })
})
