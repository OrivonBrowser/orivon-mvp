// The Helios package's section of the bug report: how the reads of logs over a range of blocks ended, for Ethereum and for Gnosis Chain (`logReads`), and the shape of each chain's servers (`ethereumServers`, `gnosisServers`:
// which kind of servers its client was started on, `unknown` until a start has begun in this run (whether the client runs is the card's word in `networks`), how many of the person's own, how many attempts at an execution server ended, how many of those failed, and the closed word
// of the last failure; a server outrun by a faster one counts as no answer in time), and what became of an earlier version's switch of the light clients (`carry`), counts and words only. The package's page tells
// this side of each read as it ends (`../integration/log-read-report.ts`) and of its servers as they answer (`../integration/server-report.ts`), both taken through the door the host is lent; a test build's stand-in node,
// which answers in the page's place, notes its reads here too, so a spec reads the same counts either way. Each chain the page has told facts of (`./chain-facts.ts`: light client, checkpoint, clock, servers) has a
// section of its own, `<name>-ethereum` and `<name>-gnosis`, said in sentences too. Nothing a read asked is kept: no address, topic or range; nothing a server said is kept but a word of how it failed. Not tied to Electron.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { registerReportSection } from '../../../main/diagnostics/package-sections.js'
import { lendHostReport } from '../../../main/integration-host/host-offer-hook.js'
import { HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import { factsOfReport } from '../integration/facts-report.js'
import { createLogReadCounts, LOG_READ_CHAINS, LOG_READ_OUTCOMES, logReadOfReport } from '../integration/log-read-counts.js'
import { SERVER_CHOICES, SERVER_LAST_WORDS, createServerCounts, serversOfReport } from '../integration/server-report.js'
import type { ServerCounts } from '../integration/server-report.js'
import type { ServerChain } from '../integration/servers.js'
import { CHAIN_SECTION_WORDS, chainWords, createChainFactsStore } from './chain-facts.js'

/**
 * What became of an earlier version's switch of the light clients: `none` (no earlier "off" is known), `pending` (one was found and the package has no row to switch off yet, so the next start carries it), `carried` (the package's rows
 * were switched off, now or at an earlier start) and `refused` (the list of integrations refused to switch a row off, so the package runs although the person switched the light client off).
 */
export const CARRY_WORDS = ['none', 'pending', 'carried', 'refused'] as const
export type CarryWord = typeof CARRY_WORDS[number]

/** Every key the section holds and every word it states: counts, switches and closed words only. */
const SECTION_WORDS: readonly string[] = ['logReads', ...LOG_READ_CHAINS, ...LOG_READ_OUTCOMES, 'ethereumServers', 'gnosisServers', 'choice', 'own', 'beacon', 'tried', 'failed', 'last', 'carry', ...SERVER_CHOICES, ...SERVER_LAST_WORDS, ...CARRY_WORDS]

const counts = createLogReadCounts()
/** The counts of each chain's servers: one set for each, so a report of one never joins another's. */
const servers: Readonly<Record<ServerChain, ServerCounts>> = { ethereum: createServerCounts(), gnosis: createServerCounts() }
/** What the carry of the earlier switch said at this start. */
let carry: CarryWord = 'none'

/** How each chain's section is headed in sentences, and what its execution servers are called. */
const CHAIN_TITLES: Readonly<Record<ServerChain, ReturnType<typeof chainWords>>> = { ethereum: chainWords('.eth names', 'Ethereum server'), gnosis: chainWords('Gnosis Chain', 'Gnosis server') }

/** Notes what became of the earlier switch of the light clients (`carryEarlierSwitch` tells it at each start). */
export function noteCarry (word: CarryWord): void {
  carry = word
}

/** Notes how a read of logs ended in this run. The stand-in node of a test build calls it where the page would have told it. */
export const noteLogRead = counts.note

/** Registers the section under `name` and takes the reports of the page of the package at `origin`. */
export function installReportSection (name: string, origin: string): void {
  registerReportSection(name, () => ({ logReads: counts.read(), ethereumServers: servers.ethereum.read(), gnosisServers: servers.gnosis.read(), carry }), SECTION_WORDS)
  const principal = integrationPrincipal(origin, HELIOS_DECLARATION_ID)
  if (principal === null) return
  const facts = new Map<ServerChain, ReturnType<typeof createChainFactsStore>>()
  lendHostReport(principal, (report) => {
    const chainFacts = factsOfReport(report)
    if (chainFacts !== undefined) {
      const { chain } = chainFacts
      let store = facts.get(chain)
      if (store === undefined) {
        const own = createChainFactsStore(chain)
        store = own
        facts.set(chain, own)
        registerReportSection(`${name}-${chain}`, own.read, CHAIN_SECTION_WORDS, CHAIN_TITLES[chain])
      }
      store.take(chainFacts)
      return
    }
    const read = logReadOfReport(report)
    if (read !== undefined) {
      counts.note(read.chain, read.outcome)
      return
    }
    const told = serversOfReport(report)
    if (told !== undefined) servers[told.chain].take(told.change)
  })
}
