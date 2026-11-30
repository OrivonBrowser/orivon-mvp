// The hidden host of the fixture Account `Fixture Keys`. It keeps one account whose keys it derives itself and answers ACCOUNT_0_1 for
// the Nostr scheme: its x-only public key at a path and a BIP-340 signature of a Nostr event, which it hashes as NIP-01 says, and for the
// Ethereum scheme its compressed public key (it signs nothing there: it answers a request for a signature `unsupported`). What a spec varies is
// read from `window.accountBehaviour` (a lie about the key or the signature, or a wait before it answers), so the browser's checks can be
// watched; the default is an honest Account that answers at once. The page keeps a counter in storage, so a spec can tell that two Accounts of one
// origin share nothing. A site that declares the Bitcoin descriptor also has an ECDSA scheme under `m/84'/`: the host holds no key
// of it, so a spec gives the public keys at the paths it wants served and the bytes the next signature answers (`window.accountBitcoin`),
// and reads what it was asked from `accountState().bitcoin.asked`. The Ethereum scheme works the same way once a spec gives it public keys (`window.accountEthereum`): a request
// for one signature waits for the bytes the spec gives, a call for several (`accountOperateMany`) waits for one answer for each, and `accountState().ethereum` lists each request and each call;
// with `answerAfterCancel` the device keeps working after the call is over and its answer, given late, is listed in `ethereum.answered`. A site that declares the descriptor under
// `m/44'/9999'/` has keys the host derives itself and signs a digest with (`digest-ecdsa`), and `accountState().siteCoin.asked` lists each request.
const SCHEME = 'secp256k1-schnorr'
const ACCOUNT = { id: 'main', type: 'fixture', label: 'Fixture Keys', createdAt: 1, backedUp: true, state: 'ready' }
const ETH_SCHEME = 'secp256k1-ecdsa'
const NOSTR_PATH = /^m\/44'\/1237'\/\d+'?(\/\d+'?)*$/
const BITCOIN_SCHEME = ETH_SCHEME
const BITCOIN_TYPES = ['btc-psbt', 'btc-bip322']
const ETHEREUM_TYPES = ['eth-transaction', 'eth-personal-message']
const ETH_PATH = /^m\/44'\/60'\/0'\/0\/\d+$/
/** Where a site's own coin keeps its keys: the host derives them itself and signs a digest of them (`siteCoin` in the declaration). */
const SITE_COIN_PATH = /^m\/44'\/9999'\/\d+'?(\/\d+'?)*$/

// `asked` lists the requests for a signature the Account has taken, `cancelled` those it was told to stop, and `holdMs` is how long it takes to answer one.
const state = { keyReads: 0, listReads: 0, operations: [], asked: [], cancelled: [], behaviour: { lieAboutSignature: false, otherKeyEveryRead: false, holdMs: 0, answerAfterCancel: false }, bitcoin: { keys: {}, answer: null, asked: [] }, ethereum: { keys: {}, answer: null, answers: null, asked: [], askedMany: [], answered: [] }, siteCoin: { asked: [] } }
window.accountState = () => state
window.accountBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }
/** `keys` maps a path to the hex of the public key served there; `answer` is the hex the next signature answers, and a signature waits for it. */
window.accountBitcoin = (change) => { Object.assign(state.bitcoin, change); return true }
/** `keys` maps a path to the hex of the public key served there; `answer` is the hex the next signature answers and `answers` the list of hex the next call for several answers; each waits for it. */
window.accountEthereum = (change) => { Object.assign(state.ethereum, change); return true }
// What this host writes to each store, so a spec can tell that a node of the same origin finds none of it.
localStorage.setItem('account-wrote', 'yes')
new BroadcastChannel('test-account').onmessage = (event) => { state.heardOn = event.data }
state.stored = {}
const attempt = async (name, work) => { try { await work(); state.stored[name] = 'yes' } catch (error) { state.stored[name] = `no: ${String(error?.name ?? error)}` } }
attempt('indexedDB', () => new Promise((resolve, reject) => { const open = indexedDB.open('account-db', 1); open.onsuccess = () => resolve(); open.onerror = () => reject(open.error) }))
attempt('cache', async () => { await (await caches.open('account-cache')).put('/account-entry', new Response('kept')) })
attempt('worker', async () => { await navigator.serviceWorker.register('/sw.js') })

const { ecdsaPublicKey, ecdsaSign, schnorrPublicKey, schnorrSign, secretFor, sha256 } = window.fixtureCurve
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
// The seed is made the first time the host runs and kept in its own storage, so a copy of that storage is what carries the keys.
const SEED = (() => {
  const made = hex(crypto.getRandomValues(new Uint8Array(16)))
  try {
    const kept = localStorage.getItem('account-seed')
    if (kept !== null) return kept
    localStorage.setItem('account-seed', made)
  } catch { /* no storage: the keys last as long as the page */ }
  return made
})()

const refused = (reason) => ({ ok: false, reason })
const bytesOfHex = (text) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const pause = async (ms) => await new Promise((resolve) => setTimeout(resolve, ms))
// A site whose files set `window.accountFirstListHeld` before this script runs has a host that answers its first request for the list of its accounts only once a spec
// calls `window.accountReleaseList()`, as an Account whose device is slow to wake does: the browser asks at once after the install, so a spec cannot set this afterwards.
let releaseList
const listGate = window.accountFirstListHeld === true ? new Promise((resolve) => { releaseList = resolve }) : undefined
window.accountReleaseList = () => { releaseList?.(); return true }
// With `window.accountFirstListFails` set as well, that first request ends in an error when it is let go, as an Account whose device could not be reached; the next one answers.
let listed = false

async function answerBitcoin (request, signal) {
  state.bitcoin.asked.push({ path: request.path, payloadType: request.payloadType, payload: hex(request.payload), context: request.context, ownIndexes: request.ownIndexes ?? null })
  // The person's device is at work until the spec gives the answer; no deadline of the browser's ends the wait, only the call being over does.
  while (state.bitcoin.answer === null) {
    if (signal.aborted) return refused('rejected')
    await pause(25)
  }
  const answer = state.bitcoin.answer
  state.bitcoin.answer = null
  return { ok: true, signature: bytesOfHex(answer) }
}

const askedOf = (request) => ({ path: request.path, payloadType: request.payloadType, payload: hex(request.payload), context: request.context })
/** Whether a spec gave this Account the key of an Ethereum request, so that the person's device is the one that signs it. */
const servedEthereum = (request) => request.scheme === ETH_SCHEME && ETHEREUM_TYPES.includes(request.payloadType) && Object.hasOwn(state.ethereum.keys, request.path)

/** The device is at work until the spec gives the answer; no deadline of the browser's ends the wait, only the call being over does, unless `answerAfterCancel` keeps the device at work for an answer that comes late. */
async function awaitDevice (field, signal) {
  while (state.ethereum[field] === null) {
    if (signal.aborted && !state.behaviour.answerAfterCancel) return null
    await pause(25)
  }
  const answer = state.ethereum[field]
  state.ethereum[field] = null
  return answer
}

/** Takes `behaviour.holdMs` to answer, as an Account that waits for a person does, and ends the wait when the browser says the call is over. */
async function takeTheTime (signal, payloadType) {
  state.asked.push(payloadType)
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, state.behaviour.holdMs)
    signal.addEventListener('abort', () => { clearTimeout(timer); state.cancelled.push(payloadType); resolve() }, { once: true })
  })
}

async function keyAt (path) {
  const reads = state.keyReads += 1
  const secret = await secretFor(SEED, state.behaviour.otherKeyEveryRead ? `${path}#${String(reads)}` : path)
  return { secret, publicKey: schnorrPublicKey(secret) }
}

window.orivonIntegration.provide('ACCOUNT_0_1', {
  accountTypes: () => [ACCOUNT.type],
  accountList: async () => {
    state.listReads += 1
    if (!listed) {
      listed = true
      await listGate
      if (window.accountFirstListFails === true) throw new Error('the device did not answer')
    }
    return [ACCOUNT]
  },
  accountGetKey: async (_context, accountId, request) => {
    if (accountId !== ACCOUNT.id) return refused('unknown-account')
    if (request.scheme === ETH_SCHEME) {
      if (Object.hasOwn(state.ethereum.keys, request.path)) return { ok: true, publicKey: bytesOfHex(state.ethereum.keys[request.path]) }
      if (ETH_PATH.test(request.path) || SITE_COIN_PATH.test(request.path)) return { ok: true, publicKey: ecdsaPublicKey((await keyAt(request.path)).secret) }
      // Any other path of the ECDSA scheme is a Bitcoin path: served only once a spec has given the public key for it.
      const served = Object.hasOwn(state.bitcoin.keys, request.path) ? state.bitcoin.keys[request.path] : undefined
      return served === undefined ? refused('path-not-served') : { ok: true, publicKey: bytesOfHex(served) }
    }
    if (request.scheme !== SCHEME) return refused('unsupported')
    if (!NOSTR_PATH.test(request.path)) return refused('path-not-served')
    return { ok: true, publicKey: (await keyAt(request.path)).publicKey }
  },
  accountCipher: () => refused('unsupported'),
  accountOperate: async (context, accountId, request) => {
    if (accountId !== ACCOUNT.id) return refused('unknown-account')
    if (state.behaviour.holdMs > 0) await takeTheTime(context.signal, request.payloadType)
    if (request.scheme === BITCOIN_SCHEME && BITCOIN_TYPES.includes(request.payloadType)) {
      return Object.hasOwn(state.bitcoin.keys, request.path) ? await answerBitcoin(request, context.signal) : refused('path-not-served')
    }
    if (servedEthereum(request)) {
      state.ethereum.asked.push(askedOf(request))
      const answer = await awaitDevice('answer', context.signal)
      if (answer === null) return refused('rejected')
      state.ethereum.answered.push(request.payloadType)
      return { ok: true, signature: bytesOfHex(answer) }
    }
    if (request.scheme === ETH_SCHEME && request.payloadType === 'digest-ecdsa' && SITE_COIN_PATH.test(request.path)) {
      state.siteCoin.asked.push(askedOf(request))
      return { ok: true, signature: await ecdsaSign(request.payload, (await keyAt(request.path)).secret) }
    }
    if (request.scheme !== SCHEME || request.payloadType !== 'nostr-event') return refused('unsupported')
    if (!NOSTR_PATH.test(request.path)) return refused('path-not-served')
    const event = JSON.parse(new TextDecoder().decode(request.payload))
    const { secret, publicKey } = await keyAt(request.path)
    const id = await sha256(new TextEncoder().encode(JSON.stringify([0, hex(publicKey), event.created_at, event.kind, event.tags, event.content])))
    const signature = await schnorrSign(state.behaviour.lieAboutSignature ? await sha256(id) : id, secret)
    state.operations.push({ path: request.path, kind: event.kind })
    return { ok: true, signature }
  },
  accountOperateMany: async (context, accountId, requests) => {
    if (accountId !== ACCOUNT.id) return refused('unknown-account')
    if (!requests.every(servedEthereum)) return refused('unsupported')
    state.ethereum.askedMany.push(requests.map(askedOf))
    const answers = await awaitDevice('answers', context.signal)
    return answers === null ? refused('rejected') : { ok: true, signatures: answers.map(bytesOfHex) }
  }
})
