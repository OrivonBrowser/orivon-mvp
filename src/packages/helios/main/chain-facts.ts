// The facts of one chain's light client as the package's section of the bug report states them, and said in sentences: why names on that chain do or do not open on this computer. The page tells them
// (`../integration/facts-report.ts`); here the counts of pages that are gone are added to the ones of the page that runs, and the clock the page measured is told to the browser. Every field is a number, a switch
// or a word the section declares. Not tied to Electron.
import { SECTION_LIMITS } from '../../../main/diagnostics/package-sections.js'
import type { PlainWords, ReportSection, SectionValue } from '../../../main/diagnostics/package-sections.js'
import { tellClockLead } from '../../../main/verifier/node-clock.js'
import { CHECKPOINT_PROBLEMS, CHECKPOINT_SOURCES, FACT_STATES, MAX_PLACES, addedServers } from '../integration/facts-report.js'
import type { ChainFacts } from '../integration/facts-report.js'
import { FETCH_PROBLEMS } from '../integration/checkpoint-fetch.js'
import { LIGHT_CLIENT_FAILURES } from '../integration/light-client/helios-errors.js'
import { SERVER_OUTCOMES, SERVER_ROLES } from '../integration/light-client/server-tally.js'
import type { ServerCounts, ServerRole } from '../integration/light-client/server-tally.js'
import type { ServerChain } from '../integration/servers.js'

const places = SERVER_ROLES.flatMap((role) => Array.from({ length: MAX_PLACES[role] }, (_, at) => `${role}${String(at + 1)}`))

/** Every key and every word a chain's section may hold. */
export const CHAIN_SECTION_WORDS: readonly string[] = [
  'lightClient', 'state', 'failure', 'failedStarts', 'msToFirstSync', 'olderHeadMinutes', 'checkpoint', 'source', 'ageHours', 'problem', 'fetchProblem', 'clock', 'secondsBehind', 'ownExecution', 'ownBeacon', 'servers', 'serversLeftOut',
  ...places, ...SERVER_OUTCOMES, ...FACT_STATES, ...LIGHT_CLIENT_FAILURES, ...CHECKPOINT_SOURCES, ...CHECKPOINT_PROBLEMS, ...FETCH_PROBLEMS
]

/** The facts of `chain` in this run: `take` a page's word, `read` the section. */
export function createChainFactsStore (chain: ServerChain): { readonly take: (told: ChainFacts) => void, readonly read: () => ReportSection } {
  let past: { failedStarts: number, servers: ServerCounts[], failure?: string, msToFirstSync?: number, secondsBehind?: number } = { failedStarts: 0, servers: [] }
  let current: ChainFacts | undefined

  return {
    take: (told) => {
      if (current !== undefined && current.run !== told.run) {
        past = {
          ...past,
          failedStarts: past.failedStarts + current.failedStarts,
          servers: addedServers(past.servers, current.servers),
          ...(current.failure === undefined ? {} : { failure: current.failure }),
          ...(past.msToFirstSync === undefined && current.msToFirstSync !== undefined ? { msToFirstSync: current.msToFirstSync } : {}),
          ...(current.secondsBehind === undefined ? {} : { secondsBehind: current.secondsBehind })
        }
      }
      current = told
      if (told.lead !== undefined) tellClockLead(`helios:${chain}`, told.lead ?? undefined)
    },
    read: () => {
      if (current === undefined) return {}
      const failure = current.failure ?? past.failure
      const msToFirstSync = past.msToFirstSync ?? current.msToFirstSync
      const secondsBehind = current.secondsBehind ?? past.secondsBehind
      const checkpoint: Record<string, SectionValue> = {
        ...(current.source === undefined ? {} : { source: current.source }),
        ...(current.ageHours === undefined ? {} : { ageHours: current.ageHours }),
        ...(current.problem === undefined ? {} : { problem: current.problem }),
        ...(current.fetchProblem === undefined ? {} : { fetchProblem: current.fetchProblem })
      }
      const section: Record<string, SectionValue> = {
        lightClient: { state: current.state, failedStarts: past.failedStarts + current.failedStarts, ...(failure === undefined ? {} : { failure }), ...(msToFirstSync === undefined ? {} : { msToFirstSync }), ...(current.olderHeadMinutes === undefined ? {} : { olderHeadMinutes: current.olderHeadMinutes }) },
        checkpoint,
        ...(secondsBehind === undefined ? {} : { clock: { secondsBehind } }),
        ...(current.own.execution ? { ownExecution: true } : {}),
        ...(current.own.consensus ? { ownBeacon: true } : {})
      }
      // A section over its limits is left out whole, so servers are stated while the keys last: only the ways that happened, and how many servers did not fit.
      const sorted = addedServers(past.servers, current.servers).sort((a, b) => SERVER_ROLES.indexOf(a.role) - SERVER_ROLES.indexOf(b.role) || a.place - b.place)
      const keysOf = (value: SectionValue): number => typeof value === 'object' ? Object.entries(value).reduce((sum, [, inner]) => sum + 1 + keysOf(inner), 0) : 0
      let room = SECTION_LIMITS.keys - keysOf(section) - 2
      const servers: Record<string, SectionValue> = {}
      let leftOut = 0
      for (const server of sorted) {
        const counts = Object.fromEntries(SERVER_OUTCOMES.filter((outcome) => server[outcome] > 0).map((outcome) => [outcome, server[outcome]]))
        const cost = 1 + Object.keys(counts).length
        if (cost > room) leftOut++
        else {
          room -= cost
          servers[`${server.role}${String(server.place)}`] = counts
        }
      }
      return { ...section, servers, ...(leftOut === 0 ? {} : { serversLeftOut: leftOut }) }
    }
  }
}

const times = (n: number): string => n === 1 ? '1 time' : `${String(n)} times`

type Group = Readonly<Record<string, SectionValue>>
const group = (value: SectionValue | undefined): Group => typeof value === 'object' ? value : {}

function clockWords (behind: SectionValue | undefined): string {
  if (typeof behind !== 'number') return 'Clock: not measured.'
  return behind === 0 ? 'Clock: agrees with the servers.' : `Clock: ${String(Math.abs(behind))} s ${behind > 0 ? 'behind' : 'ahead of'} the servers.`
}

/** A chain's section as short sentences, one a line; none for a section that says nothing. `title` heads them and `execution` names its execution servers. */
export function chainWords (title: string, execution: string): PlainWords {
  const roles: Readonly<Record<ServerRole, string>> = { execution, consensus: 'Beacon server', checkpoint: 'Checkpoint server' }
  return {
    title,
    lines: (section) => {
      if (section['lightClient'] === undefined) return []
      const client = group(section['lightClient'])
      const checkpoint = group(section['checkpoint'])
      const failedStarts = Number(client['failedStarts'])
      const failed = failedStarts === 0 ? '' : `; failed to start ${times(failedStarts)}, last because: ${String(client['failure'] ?? 'unknown')}`
      const synced = client['msToFirstSync'] === undefined ? '; never synced in this run' : `; first synced after ${String(client['msToFirstSync'])} ms`
      const age = checkpoint['ageHours'] === undefined ? undefined : `${String(checkpoint['ageHours'])} hours old`
      const from = checkpoint['source'] === undefined ? `none usable${age === undefined ? '' : `, the newest ${age}`}` : `${String(checkpoint['source'])}, ${age ?? 'age unknown'}`
      const own = [section['ownExecution'] === true ? execution.replace(' server', '') : '', section['ownBeacon'] === true ? 'beacon' : ''].filter((name) => name !== '')
      const servers = Object.entries(group(section['servers'])).map(([key, value]) => {
        const [, role, place] = /^([a-z]+)(\d+)$/.exec(key) ?? []
        const counts = group(value)
        const of = (outcome: string): string => String(counts[outcome] ?? 0)
        return `${roles[role as ServerRole]} ${String(place)}: answered ${of('answered')}, stopped part way ${of('cut')}, refused ${of('refused')}, silent ${of('silent')}, name not found ${of('nameNotFound')}, unreachable ${of('unreachable')}.`
      })
      return [
        `Light client: ${String(client['state'])}${failed}${synced}.`,
        ...(client['olderHeadMinutes'] === undefined ? [] : [`Reading names from a block ${String(client['olderHeadMinutes'])} minute${client['olderHeadMinutes'] === 1 ? '' : 's'} old, through a backup beacon server.`]),
        `Checkpoint: ${from}${checkpoint['problem'] === undefined ? '' : `; unusable: ${String(checkpoint['problem'])}`}${checkpoint['fetchProblem'] === undefined ? '' : `; the last fetch failed: ${String(checkpoint['fetchProblem'])}`}.`,
        clockWords(group(section['clock'])['secondsBehind']),
        ...(own.length === 0 ? [] : [`The person uses their own ${own.join(' and ')} servers; those are not counted.`]),
        ...servers
      ]
    }
  }
}
