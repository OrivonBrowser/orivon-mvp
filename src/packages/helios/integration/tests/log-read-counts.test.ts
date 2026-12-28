import { describe, expect, it } from 'vitest'
import { LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE } from '../eth-rpc-params.js'
import type { EthRpcReply } from '../eth-rpc.js'
import { LOG_READ_CHAINS, LOG_READ_OUTCOMES, countedLogRead, createLogReadCounts, logReadChainOf, logReadOfReport, logReadOutcome, logReadReport } from '../log-read-counts.js'
import type { LogReadChain, LogReadOutcome } from '../log-read-counts.js'

const refused = (reason: string): EthRpcReply => ({ ok: false, failure: 'refused', reason })
const answered = (pieces?: number): EthRpcReply => ({ ok: true, result: [], answeredBy: { provider: 'helios', proven: true, ...(pieces === undefined ? {} : { pieces }) } })
const NONE: Record<LogReadOutcome, number> = { answered: 0, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 }

describe('how a reply to a log query is said to have ended', () => {
  it('is answered, or split when the client checked it in more than one piece', () => {
    expect(logReadOutcome(answered())).toBe('answered')
    expect(logReadOutcome(answered(1))).toBe('answered')
    expect(logReadOutcome(answered(3))).toBe('split')
  })

  it('is one of the three refusals in words for a refusal that says so, and failed for any other refusal and any other failure', () => {
    expect(logReadOutcome(refused(`eth_getLogs: ${LOG_RANGE_TOO_WIDE} 1024 blocks; ask a smaller range of blocks`))).toBe('tooWide')
    expect(logReadOutcome(refused(`eth_getLogs: ${LOG_RANGE_TOO_SLOW}; ask a smaller range of blocks`))).toBe('tooSlow')
    expect(logReadOutcome(refused(`eth_getLogs: ${LOG_RANGE_TOO_LARGE}; ask a smaller range of blocks`))).toBe('tooLarge')
    expect(logReadOutcome(refused('eth_getLogs: address is not an address'))).toBe('failed')
    for (const failure of ['unavailable', 'unverifiable', 'failed', 'reverted'] as const) expect(logReadOutcome({ ok: false, failure, reason: `eth_getLogs: ${LOG_RANGE_TOO_WIDE}` })).toBe('failed')
  })
})

describe('the counts of a run', () => {
  it('start at zero for both chains and every outcome, and each read adds one to its chain and outcome only', () => {
    const counts = createLogReadCounts()
    expect(counts.read()).toEqual({ ethereum: NONE, gnosis: NONE })
    counts.note('gnosis', 'split')
    counts.note('gnosis', 'split')
    counts.note('ethereum', 'tooWide')
    expect(counts.read()).toEqual({ ethereum: { ...NONE, tooWide: 1 }, gnosis: { ...NONE, split: 2 } })
  })

  it('state the chains and outcomes in a fixed order, and are a copy the counter goes on without', () => {
    const counts = createLogReadCounts()
    const first = counts.read()
    counts.note('ethereum', 'answered')
    expect(first.ethereum.answered).toBe(0)
    expect(Object.keys(first)).toEqual([...LOG_READ_CHAINS])
    expect(Object.keys(first.gnosis)).toEqual([...LOG_READ_OUTCOMES])
  })

  it('leave out a chain or an outcome they do not know', () => {
    const counts = createLogReadCounts()
    counts.note('sepolia' as LogReadChain, 'answered')
    counts.note('gnosis', 'worked' as LogReadOutcome)
    expect(counts.read()).toEqual({ ethereum: NONE, gnosis: NONE })
  })
})

describe('the chain a network\'s reads are counted under', () => {
  it('is Ethereum for mainnet, Gnosis for Gnosis Chain and none for a test network', () => {
    expect(logReadChainOf(undefined)).toBe('ethereum')
    expect(logReadChainOf('gnosis')).toBe('gnosis')
    expect(logReadChainOf('sepolia')).toBeUndefined()
    expect(logReadChainOf('hoodi')).toBeUndefined()
  })
})

describe('asking for logs and counting how the read ended', () => {
  const setup = (): { noted: Array<[LogReadChain, LogReadOutcome]>, note: (chain: LogReadChain, outcome: LogReadOutcome) => void } => {
    const noted: Array<[LogReadChain, LogReadOutcome]> = []
    return { noted, note: (chain, outcome) => { noted.push([chain, outcome]) } }
  }

  it('notes the outcome of the reply on the chain it was read on, and hands the reply back as it is', async () => {
    const { noted, note } = setup()
    const reply = answered(2)
    expect(await countedLogRead(note, 'gnosis', 'getLogs', async () => reply)).toBe(reply)
    const wide = refused(`eth_getLogs: ${LOG_RANGE_TOO_WIDE} 1024 blocks`)
    expect(await countedLogRead(note, 'ethereum', 'getLogs', async () => wide)).toBe(wide)
    expect(noted).toEqual([['gnosis', 'split'], ['ethereum', 'tooWide']])
  })

  it('notes a read whose ask failed as failed, and throws what the ask threw', async () => {
    const { noted, note } = setup()
    await expect(countedLogRead(note, 'gnosis', 'getLogs', async () => { throw new Error('the client is gone') })).rejects.toThrow('the client is gone')
    expect(noted).toEqual([['gnosis', 'failed']])
  })

  it('counts nothing for another function, a chain that is not counted or no counter, and still asks', async () => {
    const { noted, note } = setup()
    expect(await countedLogRead(note, 'gnosis', 'getBalance', async () => answered())).toMatchObject({ ok: true })
    expect(await countedLogRead(note, undefined, 'getLogs', async () => answered())).toMatchObject({ ok: true })
    expect(await countedLogRead(undefined, 'gnosis', 'getLogs', async () => answered())).toMatchObject({ ok: true })
    expect(noted).toEqual([])
  })

  it('answers a read whose count could not be kept, and waits for a note that is asynchronous', async () => {
    const reply = answered()
    expect(await countedLogRead(() => { throw new Error('no one to tell') }, 'gnosis', 'getLogs', async () => reply)).toBe(reply)
    expect(await countedLogRead(async () => { throw new Error('no one to tell') }, 'gnosis', 'getLogs', async () => reply)).toBe(reply)
    const late: string[] = []
    await countedLogRead(async () => { await Promise.resolve(); late.push('noted') }, 'ethereum', 'getLogs', async () => reply)
    expect(late).toEqual(['noted'])
  })
})

describe('what the page tells its package of a read that ended', () => {
  it('is the chain and the outcome as two words, and the package takes it back as the read', () => {
    for (const chain of LOG_READ_CHAINS) for (const outcome of LOG_READ_OUTCOMES) expect(logReadOfReport(logReadReport(chain, outcome))).toEqual({ chain, outcome })
    expect(Object.keys(logReadReport('gnosis', 'answered'))).toHaveLength(2)
  })

  it('is not taken when a word is not a chain or an outcome the package counts, or is not a word', () => {
    for (const report of [{}, { logReadChain: 'gnosis' }, { logReadOutcome: 'answered' }, { logReadChain: 'sepolia', logReadOutcome: 'answered' }, { logReadChain: 'gnosis', logReadOutcome: 'worked' }, { logReadChain: 1, logReadOutcome: 'answered' }, { logReadChain: true, logReadOutcome: true }, { logReadChain: 'constructor', logReadOutcome: 'answered' }]) {
      expect(logReadOfReport(report), JSON.stringify(report)).toBeUndefined()
    }
  })

  it('is read for those two words alone, whatever else the report says', () => {
    expect(logReadOfReport({ ...logReadReport('ethereum', 'failed'), address: '0x00000000000000000000000000000000000000aa', fromBlock: 12 })).toEqual({ chain: 'ethereum', outcome: 'failed' })
  })
})
