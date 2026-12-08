// What the node page tells the asker of a call that failed: the error each reply of the reads and the keeps becomes, through the members of `orivonIntegration` the page was given. A bound a site
// reached (a file past the read limit, the pin turn, the site's own cap, the imports it holds itself) is `limit`; a refusal is the request's fault; a bound every site shares is `unavailable` with no words, so a site never learns what others hold; any other failure leaves the next provider to try.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { CodeReply } from '../../../../protocols/verifier-host/protocol.js'
import { SPACE_FULL_WORDS } from '../../../../protocols/verifier-host/keep-words.js'
import { IPFS_NODE_DECLARATION } from '../declaration.js'
import { ImportBook, MAX_OPEN_IMPORTS } from '../imports.js'
import type { Keeps } from '../keep.js'
import type { NamedReads } from '../named-reads.js'
import { createProvided } from '../provided.js'
import type { Reads } from '../read.js'

const SPACE = 'a'.repeat(43)
const CID = 'bafybeihcf4aj4uxd2b4jbficn5muluuhxsnrdx7dmc4lapadwzygbwtqky'
const failed = (failure: 'refused' | 'limit' | 'unavailable' | 'not-found' | 'unverifiable', reason: string): CodeReply<never> => ({ ok: false, failure, reason })

/** What the page's `orivonIntegration` makes, as a tagged error, so a test reads which member made it and with which words. */
const made = (kind: string) => (words: string): Error => Object.assign(new Error(words), { made: kind })
const context = (partition: string | undefined = SPACE): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, ...(partition === undefined ? {} : { partition }) } as unknown as IntegrationCallContext)

function provided (reply: CodeReply<never>) {
  const reads = { get: async () => reply, folder: async () => reply, stat: async () => reply } as unknown as Reads
  const keeps = { add: async () => reply, pin: async () => reply, pins: async () => reply, importCar: async () => reply } as unknown as Keeps
  const imports = new ImportBook({ log: () => {}, error: (code, reason) => made(code)(reason) })
  return createProvided({ reads, keeps, imports, named: {} as NamedReads, refusal: made('refusal'), limit: made('limit'), unavailable: made('unavailable') }).IPFS_0_2
}
/** The codes the page provides, which are the ones its declaration lists: a code the page leaves out would make the install refuse the node, and one it adds would be answered by a page that never declared it. */
const providedCodes = (): string[] => Object.keys(createProvided({ reads: {} as Reads, keeps: {} as Keeps, imports: new ImportBook({ log: () => {}, error: made('error') }), named: {} as NamedReads, refusal: made('refusal'), limit: made('limit'), unavailable: made('unavailable') })).sort()

const outcome = async (run: () => unknown): Promise<{ made?: string, message: string }> => await Promise.resolve().then(run).then(() => ({ message: 'answered' }), (error: Error & { made?: string }) => ({ ...(error.made === undefined ? {} : { made: error.made }), message: error.message }))

describe('what the node page tells the asker of a call that failed', () => {
  it('provides exactly the codes its declaration lists', () => {
    expect(providedCodes()).toEqual([...IPFS_NODE_DECLARATION.codes].sort())
  })

  it('says limit, with the reason for the log, for a file past the read limit, a pin turn taken and a site at its own cap', async () => {
    const page = provided(failed('limit', 'the file is 5000000 bytes, over the limit of 4194304'))
    expect(await outcome(() => page.get!(context(), CID, 'big.bin'))).toEqual({ made: 'limit', message: 'the file is 5000000 bytes, over the limit of 4194304' })
    const turn = provided(failed('limit', 'a space has one turn at the node at a time'))
    expect(await outcome(() => turn.pin!(context(), CID))).toMatchObject({ made: 'limit' })
    const cap = provided(failed('limit', 'the pin is over what it keeps for one site'))
    expect(await outcome(() => cap.pin!(context(), CID))).toMatchObject({ made: 'limit' })
    expect(await outcome(() => cap.add!(context(), new Uint8Array([1])))).toMatchObject({ made: 'limit' })
  })

  it('says unavailable, with no words, when the imports other sites hold fill the computer, and limit for the site\'s own two', async () => {
    const imports = new ImportBook({ log: () => {}, error: (code, reason) => made(code)(reason) })
    for (let index = 0; index < MAX_OPEN_IMPORTS; index += 1) imports.begin(`other-${String(index)}`, 'folder', 10)
    const page = createProvided({ reads: {} as Reads, keeps: {} as Keeps, imports, named: {} as NamedReads, refusal: made('refusal'), limit: made('limit'), unavailable: made('unavailable') }).IPFS_0_2
    expect(await outcome(() => page.importBegin!(context(), 'mine', 10))).toEqual({ made: 'unavailable', message: '' })
    const own = new ImportBook({ log: () => {}, error: (code, reason) => made(code)(reason) })
    const ownPage = createProvided({ reads: {} as Reads, keeps: {} as Keeps, imports: own, named: {} as NamedReads, refusal: made('refusal'), limit: made('limit'), unavailable: made('unavailable') }).IPFS_0_2
    await ownPage.importBegin!(context(), 'one', 10)
    await ownPage.importBegin!(context(), 'two', 10)
    expect(await outcome(() => ownPage.importBegin!(context(), 'three', 10))).toMatchObject({ made: 'limit' })
  })

  it('leaves a limit of the shared budget unavailable with its closed words, as the browser\'s own provider did', async () => {
    const page = provided(failed('unavailable', SPACE_FULL_WORDS))
    expect(await outcome(() => page.pin!(context(), CID))).toEqual({ made: 'unavailable', message: SPACE_FULL_WORDS })
    expect(await outcome(() => page.get!(context(), CID))).toEqual({ made: 'unavailable', message: '' })
  })

  it('says a refusal for a request the page got wrong, and unavailable, with no words, for a source that could not serve', async () => {
    expect(await outcome(() => provided(failed('refused', 'the CID is not a base32 CIDv1')).get!(context(), 'x'))).toEqual({ made: 'refusal', message: 'the CID is not a base32 CIDv1' })
    expect(await outcome(() => provided(failed('unverifiable', 'a block failed its hash')).get!(context(), CID))).toEqual({ made: 'unavailable', message: '' })
  })

  it('answers a stat that could only measure the file past the read limit as unavailable, so the next provider may answer', async () => {
    expect(await outcome(() => provided(failed('limit', 'over the limit')).stat!(context(), CID, 'big.bin'))).toEqual({ made: 'unavailable', message: '' })
  })
})
