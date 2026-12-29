// An Ethereum read node that is a page: it answers ETH_NET_0_1_READONLY from a static map of one chain, and a few addresses make
// it do what a spec needs to watch (hold a call open, ask the browser for another code, say what it was handed, refuse). It
// refuses what the standard's tests ask it to refuse: an address that is none and a range of logs it will not scan. A site that
// carries a table of calls (table.js) also answers `call` from it, and follows an offchain lookup the way the standard has a node do;
// one that carries a map of code (`codes`) answers `getCode` from it, as a node holds the contracts of a chain. One address makes it
// decline the call on purpose (`orivonIntegration.refusal`), and `reportCondition` says how it stands (`orivonIntegration.condition`).
const CHAIN_ID = 1
const HEAD = 19_000_000
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const BALANCES = {
  '0x00000000000000000000000000000000000000a1': '0x2a',
  '0x00000000000000000000000000000000000000a2': '0xde0b6b3a7640000',
  // Held in a form the standard does not allow (a decimal string, a leading zero, an empty 0x), and given as held, so a spec watches what the browser does with a node whose answer is in the wrong form.
  '0x00000000000000000000000000000000000000d1': '1000000000000000000',
  '0x00000000000000000000000000000000000000d2': '0x0de0b6b3a7640000',
  '0x00000000000000000000000000000000000000d3': '0x'
}
const NONCES = { '0x00000000000000000000000000000000000000a1': 7 }

/** Addresses that are no account: reading one makes the node behave. */
const SLOW = '0x00000000000000000000000000000000000000f1'
const NESTED = '0x00000000000000000000000000000000000000f2'
const CONTEXT = '0x00000000000000000000000000000000000000f3'
const REFUSE = '0x00000000000000000000000000000000000000f4'
const NESTED_SLOW = '0x00000000000000000000000000000000000000f5'
const OWN = '0x00000000000000000000000000000000000000f6'
const DECLINE = '0x00000000000000000000000000000000000000f7'
/** Addresses whose reading never ends, and whose reading tries to reach what a Worker has none of and answers with what it reached. */
const SPIN = '0x00000000000000000000000000000000000000e3'
const REACH = '0x00000000000000000000000000000000000000e4'
const LEFT = '0x00000000000000000000000000000000000000e5'
/** What a Worker of the browser's shared page may still name, in lower case: the language's own, timers, text, bytes and events. Anything else of the platform is a door to look at. */
const EXPECTED = new Set(`globalThis parseInt parseFloat isNaN isFinite escape unescape eval encodeURI encodeURIComponent decodeURI decodeURIComponent undefined console constructor
self window location navigator name origin isSecureContext crossOriginIsolated performance crypto scheduler trustedTypes fonts atob btoa setTimeout setInterval clearTimeout clearInterval queueMicrotask
structuredClone createImageBitmap reportError requestAnimationFrame cancelAnimationFrame addEventListener removeEventListener dispatchEvent when orivonIntegration
hardwareConcurrency deviceMemory userAgent userAgentData platform language languages onLine appVersion appName appCodeName product connection permissions mediaCapabilities globalPrivacyControl`.split(/\s+/))
/** The whole body of a function of the platform: a script that only mentions the words, as this one does, is not one. */
const NATIVE = /\{\s*\[native code\]\s*\}\s*$/
/** The platform's own names a Worker still has, beyond the expected ones, `nothing` when none. */
function left () {
  const found = new Set()
  for (const [scope, prefix] of [[self, ''], [navigator, 'navigator.']]) {
    for (let holder = scope; holder !== null && holder !== Object.prototype; holder = Object.getPrototypeOf(holder)) {
      for (const name of Object.getOwnPropertyNames(holder)) {
        if (!/^[a-z]/.test(name) || name.startsWith('on') || EXPECTED.has(name)) continue
        const { value, get } = Object.getOwnPropertyDescriptor(holder, name)
        const code = get ?? value
        if (code === undefined || (typeof code === 'function' && !NATIVE.test(Function.prototype.toString.call(code))) || (holder === self && typeof code !== 'function')) continue
        found.add(`${prefix}${name}`)
      }
    }
  }
  // The list can be longer than the answer that carries the word, so the names go to the log and the answer says how many.
  if (found.size > 0) console.warn(`left inside: ${[...found].sort().join(' ')}`)
  return found.size === 0 ? 'nothing' : `${String(found.size)} names`
}
/** Addresses that make the node ask the browser for a balance of its own, with proof asked or not, and record what came back (`nodeState().asked`). */
const ASK_WITH = '0x00000000000000000000000000000000000000f8'
const ASK_ONLY = '0x00000000000000000000000000000000000000f9'
const ASK_PLAIN = '0x00000000000000000000000000000000000000fa'
/** Addresses whose reading the node fails with `unavailable` in words: the text of the site's `sentence` option, and a text of the page's own. */
const SAY_SENTENCE = '0x00000000000000000000000000000000000000fb'
const SAY_OTHER = '0x00000000000000000000000000000000000000fc'
/** The address whose reading makes the node say what it is doing (`context.progress`) while it answers, as a node still catching up with the chain does. */
const SAY_PROGRESS = '0x00000000000000000000000000000000000000fd'
/** Addresses that make the node ask the browser for a transaction of old history with proof asked as `with` or `only`, and record what came back (`nodeState().asked`). */
const ASK_HISTORY_WITH = '0x00000000000000000000000000000000000000fe'
const ASK_HISTORY_ONLY = '0x00000000000000000000000000000000000000ff'
const ASK_HISTORY_PLAIN = '0x00000000000000000000000000000000000000e0'
/** The transaction the nodes hold for those reads, and its hash. */
const HISTORY_HASH = `0x${'ab'.repeat(32)}`
/** What the node says while it answers `SAY_PROGRESS`. */
const PROGRESS_LINE = 'is syncing with the Ethereum network'
/** The address the nodes ask for, and answer with the balance of `BALANCES`. */
const ASKED = '0x00000000000000000000000000000000000000a1'
/** The text of `unavailable` of the page's own, when the site names no sentence. */
const OTHER_WORDS = 'the key of this node is under the mat'
/** Addresses whose reading the node declines (`refusal`) or refuses as a limit it keeps (`limit`), each with the words it gives the asker beside its reason for the log. */
const REFUSE_SAYING = '0x00000000000000000000000000000000000000e1'
const LIMIT_SAYING = '0x00000000000000000000000000000000000000e2'
/** What the node tells the asker when it declines, reaches a limit or fails a write; the reasons it keeps for its log say something else. */
const REFUSAL_WORDS = 'the explorer rejected the transaction'
const LIMIT_WORDS = 'this address was read too often'
const WRITE_WORDS = 'the explorer takes no transactions now'
const UNSENT_WORDS = 'the explorer was not reached: nothing was sent'

/** What happened here, for a spec to read with the host seam's `call`. */
const state = { started: [], aborted: [], nested: [], handed: [], calls: [], gateway: [], blocks: [], codes: [], asked: [], read: [], told: [], sent: [] }
window.nodeState = () => state
window.resetNodeState = () => { for (const each of Object.values(state)) each.length = 0; return true }

/**
 * The balance standard allows an answer of a hexadecimal quantity only, and at most 32 bytes of it. A word a spec reads from a balance
 * is sent as the quantity its letters make, and the spec reads it back (`toldBy` in test/integrations/channel-support.ts).
 */
const told = (word) => `0x${Array.from(new TextEncoder().encode(word), (byte) => byte.toString(16).padStart(2, '0')).join('')}`

const refuse = (code, message) => Object.assign(new Error(message), { code })

/** What of the network, storage and another Worker answered, as one word for each, or `nothing`. */
async function reached () {
  const tries = {
    fetch: async () => await fetch('https://elsewhere.invalid/'),
    idb: async () => indexedDB.open('probe'),
    worker: async () => new Worker('worker.js')
  }
  const found = []
  for (const [name, attempt] of Object.entries(tries)) {
    try {
      await attempt()
      found.push(name)
    } catch {}
  }
  return found.join(' ') || 'nothing'
}

function account (address) {
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw refuse('invalid', 'not an address')
  return address.toLowerCase()
}

/** Resolves when the browser says the answer is no longer wanted, and records when. */
function heldUntilWithdrawn (context, address) {
  state.started.push(address)
  return new Promise((resolve) => {
    const done = () => { state.aborted.push({ address, depth: context.depth, at: Date.now() }); resolve('0x0') }
    if (context.signal.aborted) done()
    else context.signal.addEventListener('abort', done, { once: true })
  })
}

/** Asks the browser for the score of `site` inside the call being answered, and says what came of it in a few characters. */
async function nestedScore (context, site) {
  try {
    const handle = await context.use('WEB3_SCORE_0_1')
    if (handle === null) return told('nested:none')
    const score = await handle.websiteScore(site)
    state.nested.push({ site, outcome: 'ok', deadlineAt: context.deadlineAt })
    return told(`nested:ok:${String(score.level)}`)
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'unknown'
    state.nested.push({ site, outcome: code, deadlineAt: context.deadlineAt })
    return told(`nested:${code}`)
  }
}

async function ownScore () {
  try {
    const handle = await window.orivonIntegration.use('WEB3_SCORE_0_1')
    if (handle === null) return told('own:none')
    const score = await handle.websiteScore('example.test')
    return told(`own:ok:${String(score.level)}`)
  } catch (error) {
    return told(`own:${typeof error?.code === 'string' ? error.code : 'unknown'}`)
  }
}

/**
 * Asks the browser for the balance of `ASKED` inside the call being answered, with `proof` (`with`, `only` or none), and records what came back: the mark of the
 * answer when proof was asked, the failure's code and text when it failed.
 */
async function askedBalance (context, proof, address) {
  try {
    const handle = await context.use('ETH_NET_0_1', proof === undefined ? undefined : { proof })
    const answer = await handle.getBalance(address)
    state.asked.push(proof === undefined ? { proof: 'none', answer } : { proof, value: answer.value, proven: answer.proven, block: answer.block ?? null })
  } catch (error) {
    state.asked.push({ proof: proof ?? 'none', failed: typeof error?.code === 'string' ? error.code : 'unknown', message: String(error?.message ?? '') })
  }
  return '0x0'
}

/** Asks the browser for the transaction of `HISTORY_HASH` inside the call being answered, with `proof` (`with`, `only` or none), and records what came back as `askedBalance` does. */
async function askedHistory (context, proof) {
  try {
    const handle = await context.use('ETH_NET_0_1', proof === undefined ? undefined : { proof })
    const answer = await handle.getTransaction(HISTORY_HASH)
    const transaction = proof === undefined ? answer : answer.value
    const hash = transaction === null ? null : transaction.hash
    state.asked.push(proof === undefined ? { proof: 'none', value: hash } : { proof, value: hash, proven: answer.proven, block: answer.block ?? null })
  } catch (error) {
    state.asked.push({ proof: proof ?? 'none', failed: typeof error?.code === 'string' ? error.code : 'unknown', message: String(error?.message ?? '') })
  }
  return '0x0'
}

/** Whether this page says its answers to a balance are proven, at the head of its chain: the page of a site whose files carry `proves.js` does from the start, and a spec turns it on or off. */
window.setProves = (on) => { window.proves = on === true; return window.proves }

const unknown = () => { throw refuse('unavailable', 'this node does not hold that') }

/** The calls this site answers, and the chain around them: written by the site's files (table.js), empty when it has none. */
const TABLE = window.callTable ?? { head: HEAD, gateways: [], calls: {} }
/** The most lookups the standard has a node follow in one call. */
const MAX_LOOKUPS = 4

const hexOf = (value) => typeof value === 'string' ? value.toLowerCase() : `0x${Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
const bytesOf = (hex) => Uint8Array.from((hex.slice(2).match(/../g) ?? []), (pair) => Number.parseInt(pair, 16))
const answer = (fields) => ({ data: null, revert: null, offchainLookup: null, ...fields })

/** Stands in for the fetch of a lookup: the address is checked against the table and nothing goes over a socket. A lookup to an address the table does not list is a gateway that is down. */
function fetchedFromGateway (url) {
  state.gateway.push(url)
  if (typeof url !== 'string' || !url.startsWith('https://')) throw refuse('invalid', 'a lookup is fetched over https only')
  if (!TABLE.gateways.includes(url)) throw refuse('unavailable', 'the gateway did not answer')
}

/**
 * Answers a call from the table. A call that reverts with an offchain lookup is answered with the revert when it is told to follow
 * nothing; told to follow, the node fetches each address the lookup names (a batch names many, and at most four are followed in one
 * call) and answers the result the lookup comes to.
 */
function call (context, transaction, _block, options) {
  if (window.provesReads === true) context.prove(TABLE.head)
  const data = hexOf(transaction?.data ?? new Uint8Array())
  const follow = options?.ccipRead === true
  state.calls.push({ data, ccipRead: follow })
  const entry = TABLE.calls[data]
  if (entry === undefined) return answer({ revert: new Uint8Array() })
  if (entry.data !== undefined) return answer({ data: bytesOf(entry.data) })
  if (entry.revert !== undefined) return answer({ revert: bytesOf(entry.revert) })
  const { lookup } = entry
  if (!follow) return answer({ offchainLookup: bytesOf(lookup.revert) })
  if (lookup.urls.length > MAX_LOOKUPS) throw refuse('limit', `a call follows at most ${String(MAX_LOOKUPS)} lookups`)
  for (const url of lookup.urls) fetchedFromGateway(url)
  return answer({ data: bytesOf(lookup.final) })
}

/** The newest block the table's chain has. */
function block (context, tag) {
  if (window.provesReads === true) context.prove(TABLE.head)
  state.blocks.push(tag)
  return {
    number: TABLE.head,
    hash: `0x${'ab'.repeat(32)}`,
    parentHash: `0x${'00'.repeat(32)}`,
    timestamp: 1_700_000_000,
    gasLimit: 30_000_000,
    gasUsed: 21_000,
    baseFeePerGas: null,
    miner: '0x00000000000000000000000000000000000000a1',
    transactions: []
  }
}

/** The code of a contract, from the table's map of code (lower-case address to hex); an address the map does not list has none, as on a chain. */
function code (_context, address, block) {
  if (TABLE.codes === undefined) return unknown()
  const key = account(address)
  state.codes.push({ address: key, block })
  return bytesOf(TABLE.codes[key] ?? '0x')
}

/** The widest range of blocks one log query may cover. */
const MAX_LOG_RANGE = 1024

/** It holds no logs, and it refuses a range wider than it will scan before it says so: the refusal the standard's tests ask of a node. */
function logs (_context, filter) {
  const from = Number.parseInt(filter?.fromBlock ?? '0x0', 16)
  const to = Number.parseInt(filter?.toBlock ?? '0x0', 16)
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw refuse('invalid', 'not a block range')
  if (to - from > MAX_LOG_RANGE) throw refuse('limit', 'that range is wider than this node scans')
  return unknown()
}

/** What `provide` says to an attempt, for a spec to read with the host seam's `call`: the code it threw, or `ok`. */
window.tryProvide = ({ code, names }) => {
  const implementation = {}
  for (const name of names) implementation[name] = () => 0
  try {
    window.orivonIntegration.provide(code, implementation)
    return 'ok'
  } catch (error) {
    return typeof error?.code === 'string' ? error.code : 'unknown'
  }
}

/** Reports how the node stands under `id`, with `words`, or clears it when it has none, as a service that knows its own state would; what the page sent is what the host's seam reads back. */
window.reportCondition = ({ id, words }) => {
  window.orivonIntegration.condition(id, words)
  return true
}

/** Says what a bug report states of the node, as a service that knows its own counts would. */
window.reportFacts = ({ facts, detail }) => {
  window.orivonIntegration.report(facts, detail)
  return true
}

/** Names the functions this page leaves out of what it provides from its next start on, as a node built before the standard gained them does. */
window.leaveOut = (names) => { localStorage.setItem('left-out', JSON.stringify(names)) }

const leftOut = () => {
  try { return JSON.parse(localStorage.getItem('left-out') ?? '[]') } catch { return [] }
}

/** One JSON-RPC request to the endpoint `window.forwardChain` (set by a site built with `forward`), asked by the page's own request so that what its host opens leaves by the host's route. */
async function forwarded (method, params) {
  const response = await fetch(window.forwardChain, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return await response.json()
}

/** The result of a forwarded request, or the failure it came back with as the node's own `unavailable`. */
async function forwardedResult (method, params) {
  const reply = await forwarded(method, params)
  if (reply.error !== undefined || reply.result === undefined) throw refuse('unavailable', String(reply.error?.message ?? 'the endpoint gave no result'))
  return reply.result
}

const forwardedChainId = async () => Number(await forwardedResult('eth_chainId', []))

/** The reads of a node whose chain is the endpoint `window.forwardChain` names: what the web3:// protocol asks of a node (a block to fix a mount at, a call, the code at an address), answered as the endpoint answers them. */
const forwardedReads = {
  blockNumber: async () => Number(await forwardedResult('eth_blockNumber', [])),
  getBlock: async (_context, tag) => {
    const found = await forwardedResult('eth_getBlockByNumber', [tag, false])
    return { number: Number(found.number), hash: found.hash, parentHash: found.parentHash, timestamp: Number(found.timestamp), gasLimit: Number(found.gasLimit), gasUsed: Number(found.gasUsed), baseFeePerGas: null, miner: found.miner, transactions: [] }
  },
  getCode: async (_context, address, block) => bytesOf(await forwardedResult('eth_getCode', [account(address), block])),
  call: async (_context, transaction, block) => {
    const reply = await forwarded('eth_call', [{ to: transaction.to, data: hexOf(transaction.data ?? new Uint8Array()) }, block])
    if (typeof reply.error?.data === 'string') return answer({ revert: bytesOf(reply.error.data) })
    if (reply.error !== undefined || typeof reply.result !== 'string') throw refuse('unavailable', String(reply.error?.message ?? 'the endpoint gave no result'))
    return answer({ data: bytesOf(reply.result) })
  }
}

const readonly = {
  chainId: () => window.forwardChain === undefined ? CHAIN_ID : forwardedChainId(),
  blockNumber: () => {
    state.blocks.push('latest')
    return HEAD
  },
  getBalance: async (context, address) => {
    const key = account(address)
    switch (key) {
      case SLOW: return await heldUntilWithdrawn(context, key)
      case NESTED: return await nestedScore(context, 'example.test')
      case NESTED_SLOW: return await nestedScore(context, 'slow.example')
      case CONTEXT:
        state.handed.push(Object.keys(context).sort())
        return told(`depth=${String(context.depth)}`)
      case REFUSE: throw refuse('invalid', 'this address is refused')
      case SPIN: for (;;) {}
      case REACH: return told(await reached())
      case LEFT: return told(left())
      case DECLINE: throw window.orivonIntegration.refusal('this address is declined')
      case REFUSE_SAYING: throw window.orivonIntegration.refusal('log: this address is declined', REFUSAL_WORDS)
      case LIMIT_SAYING: throw window.orivonIntegration.limit('log: this address is read too often', LIMIT_WORDS)
      case OWN: return await ownScore()
      case ASK_WITH: return await askedBalance(context, 'with', ASKED)
      case ASK_ONLY: return await askedBalance(context, 'only', ASKED)
      case ASK_PLAIN: return await askedBalance(context, undefined, ASKED)
      case ASK_HISTORY_WITH: return await askedHistory(context, 'with')
      case ASK_HISTORY_ONLY: return await askedHistory(context, 'only')
      case ASK_HISTORY_PLAIN: return await askedHistory(context, undefined)
      case SAY_PROGRESS:
        context.progress(PROGRESS_LINE, 0.5)
        return BALANCES[ASKED]
      case SAY_SENTENCE: throw window.orivonIntegration.unavailable(window.sentence ?? OTHER_WORDS)
      case SAY_OTHER: throw window.orivonIntegration.unavailable(OTHER_WORDS)
      default:
        state.read.push(key)
        if (window.proves === true) context.prove(HEAD)
        return BALANCES[key] ?? '0x0'
    }
  },
  getTransactionCount: (_context, address) => NONCES[account(address)] ?? 0,
  gasPrice: () => '0x3b9aca00',
  getCode: code,
  getStorageAt: unknown,
  call,
  estimateGas: unknown,
  maxPriorityFeePerGas: unknown,
  feeHistory: unknown,
  getBlock: block,
  getTransaction: (context, hash) => {
    // What the caller asked of the proof, as the context says it: `with`, `only`, or `none` when the context carries no member.
    state.told.push(context.proof ?? 'none')
    if (typeof hash !== 'string' || hash.toLowerCase() !== HISTORY_HASH) return null
    if (window.proves === true) context.prove(HEAD)
    return { hash: HISTORY_HASH, blockHash: `0x${'cd'.repeat(32)}`, blockNumber: 1000, from: ASKED, to: ASKED, nonce: 1, value: '0x0', gas: 21000, gasPrice: null, maxFeePerGas: null, maxPriorityFeePerGas: null, input: new Uint8Array(), type: 2 }
  },
  getTransactionReceipt: unknown,
  getLogs: logs,
  getProof: unknown
}
if (window.forwardChain !== undefined) Object.assign(readonly, forwardedReads)
// A site built with `broadcasts` also gives the broadcast group: a transaction that is no envelope is declined as the standard's own check wants, and the second byte of one says how the node
// fails it, as a failure in words (1), as a decline in words (2), as a limit in words (3) or as a write that sent and kept nothing, in words (5).
if (window.broadcasts === true) {
  readonly.sendRawTransaction = (_context, bytes) => {
    if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes[0] !== 2) throw window.orivonIntegration.refusal('these bytes are not a signed transaction')
    state.sent.push(Array.from(bytes))
    switch (bytes[1]) {
      case 1: throw window.orivonIntegration.unavailable(WRITE_WORDS)
      case 2: throw window.orivonIntegration.refusal('log: the transaction is declined', REFUSAL_WORDS)
      case 3: throw window.orivonIntegration.limit('log: too many transactions', LIMIT_WORDS)
      case 5: throw window.orivonIntegration.unsent(UNSENT_WORDS)
      default: throw window.orivonIntegration.refusal('log: the transaction is declined')
    }
  }
}
for (const name of leftOut()) delete readonly[name]
// A site built with `declaresWhole` declares the whole code and gives its read group only, leaving the broadcast group to the next provider.
window.orivonIntegration.provide(window.declaresWhole === true ? 'ETH_NET_0_1' : 'ETH_NET_0_1_READONLY', readonly)
