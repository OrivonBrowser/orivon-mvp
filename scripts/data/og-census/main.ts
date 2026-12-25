import { access, constants, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readCensus } from '../../../src/packages/og/integration/census.js'
import { agreeingChain } from './agree.js'
import { censusText, cutCensus, sharedFinalized } from './cut.js'
import { chunkedChain } from './logs.js'
import { nodeChain } from './rpc.js'
import type { CutChain, NodeOptions } from './rpc.js'
import { validateShared } from './validate.js'

// The census tool: cuts `src/packages/og/integration/census.json` from two public nodes that must agree on every read, so anybody can run it again
// and get the same file. README.md says how and why.
//
//   run.mjs                  cut at the newest block both nodes call finalized, and write the file
//   run.mjs --block N        cut at block N (the nodes need its state: an archive node, or a recent block)
//   run.mjs --check          cut again at the file's own block and say whether it is the same file
//   run.mjs --out PATH       write somewhere else
//   run.mjs --validate       after the cut, read a sample of the shared log read name by name and compare

interface Side extends Pick<NodeOptions, 'logsUrl' | 'logSpan' | 'gapMs'> { readonly url: string }

/** Two sides, no operator on both. NOWNodes gives wide log queries and no old state, so Pocket gives the first side's state; Tenderly gives both, 1,500 blocks of logs at once with no key. */
export const DEFAULT_NODES: readonly [Side, Side] = [
  { url: 'https://eth.api.pocket.network', logsUrl: 'https://public-eth.nownodes.io' },
  { url: 'https://gateway.tenderly.co/public/mainnet', logSpan: 1_500, gapMs: 100 }
]
/** From the repository's root, which `run.mjs` gives: this file runs as a bundle, whose own place says nothing of it. */
export const CENSUS_FILE = 'src/packages/og/integration/census.json'

const flagValue = (argv: readonly string[], flag: string): string | undefined => {
  const at = argv.indexOf(flag)
  return at < 0 ? undefined : argv[at + 1]
}

/** @returns the process's exit code */
export async function main (argv: readonly string[], root: string, env: Record<string, string | undefined> = process.env): Promise<number> {
  const started = Date.now()
  const say = (line: string): void => { console.error(`[${String(Math.round((Date.now() - started) / 1000))}s] ${line}`) }
  const sideOf = (named: string | undefined, side: Side): Side => named === undefined ? side : { url: named }
  const sides: [Side, Side] = [sideOf(env['OG_RPC_A'], DEFAULT_NODES[0]), sideOf(env['OG_RPC_B'], DEFAULT_NODES[1])]
  const urls: [string, string] = [sides[0].url, sides[1].url]
  const counters = { sent: 0, busy: 0 }
  const nodes: [CutChain, CutChain] = [nodeChain(sides[0].url, { ...sides[0], counters }), nodeChain(sides[1].url, { ...sides[1], counters })]
  let chunks = 0
  const chain = chunkedChain(agreeingChain(nodes[0], nodes[1], urls), { onChunk: () => { if (++chunks % 500 === 0) say(`${String(chunks)} log ranges read, ${String(counters.sent)} requests, ${String(counters.busy)} busy answers`) } })
  const out = flagValue(argv, '--out') ?? join(root, CENSUS_FILE)
  // A cut takes an hour, so a place that cannot be written stops it before the first request.
  await access(dirname(out), constants.W_OK)

  if (argv.includes('--check')) {
    const current = await readFile(out, 'utf8')
    const { census } = await cutCensus(chain, { block: readCensus(JSON.parse(current)).block }, say)
    const same = censusText(census) === current
    say(same ? 'the census is what the chain gives' : 'the census differs from what the chain gives')
    return same ? 0 : 1
  }

  const asked = flagValue(argv, '--block')
  const block = asked === undefined ? await sharedFinalized(nodes) : Number(asked)
  if (!Number.isSafeInteger(block) || block <= 0) throw new Error(`${String(asked)} is not a block number`)
  const { census, shared } = await cutCensus(chain, { block }, say)
  await writeFile(out, censusText(census))
  say(`wrote ${out} at block ${String(census.block)}, hash ${census.blockHash}`)
  const different = argv.includes('--validate') ? await validateShared(chain, shared, block, say) : 0
  say(`done: ${String(counters.sent)} requests, ${String(counters.busy)} busy answers`)
  return different === 0 ? 0 : 1
}
