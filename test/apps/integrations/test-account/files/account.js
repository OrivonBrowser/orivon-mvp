// The hidden host of the fixture Account `Fixture Keys`. It keeps one account whose keys it derives itself and answers ACCOUNT_0_1 for
// the Nostr scheme: its x-only public key at a path and a BIP-340 signature of a Nostr event, which it hashes as NIP-01 says. What a
// spec varies is read from `window.accountBehaviour` (a lie about the key, or about the signature), so the browser's checks can be
// watched; the default is an honest Account. The page keeps a counter in storage, so a spec can tell that two Accounts of one
// origin share nothing.
const SCHEME = 'secp256k1-schnorr'
const ACCOUNT = { id: 'main', type: 'fixture', label: 'Fixture Keys', createdAt: 1, backedUp: true, state: 'ready' }
const NOSTR_PATH = /^m\/44'\/1237'\/\d+'?(\/\d+'?)*$/

const state = { keyReads: 0, operations: [], behaviour: { lieAboutSignature: false, otherKeyEveryRead: false } }
window.accountState = () => state
window.accountBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }
// What this host writes to each store, so a spec can tell that a node of the same origin finds none of it.
localStorage.setItem('account-wrote', 'yes')
new BroadcastChannel('test-account').onmessage = (event) => { state.heardOn = event.data }
state.stored = {}
const attempt = async (name, work) => { try { await work(); state.stored[name] = 'yes' } catch (error) { state.stored[name] = `no: ${String(error?.name ?? error)}` } }
attempt('indexedDB', () => new Promise((resolve, reject) => { const open = indexedDB.open('account-db', 1); open.onsuccess = () => resolve(); open.onerror = () => reject(open.error) }))
attempt('cache', async () => { await (await caches.open('account-cache')).put('/account-entry', new Response('kept')) })
attempt('worker', async () => { await navigator.serviceWorker.register('/sw.js') })

const { schnorrPublicKey, schnorrSign, secretFor, sha256 } = window.fixtureCurve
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

async function keyAt (path) {
  const reads = state.keyReads += 1
  const secret = await secretFor(SEED, state.behaviour.otherKeyEveryRead ? `${path}#${String(reads)}` : path)
  return { secret, publicKey: schnorrPublicKey(secret) }
}

window.orivonIntegration.provide('ACCOUNT_0_1', {
  accountTypes: () => [ACCOUNT.type],
  accountList: () => [ACCOUNT],
  accountGetKey: async (_context, accountId, request) => {
    if (accountId !== ACCOUNT.id) return refused('unknown-account')
    if (request.scheme !== SCHEME) return refused('unsupported')
    if (!NOSTR_PATH.test(request.path)) return refused('path-not-served')
    return { ok: true, publicKey: (await keyAt(request.path)).publicKey }
  },
  accountCipher: () => refused('unsupported'),
  accountOperate: async (_context, accountId, request) => {
    if (accountId !== ACCOUNT.id) return refused('unknown-account')
    if (request.scheme !== SCHEME || request.payloadType !== 'nostr-event') return refused('unsupported')
    if (!NOSTR_PATH.test(request.path)) return refused('path-not-served')
    const event = JSON.parse(new TextDecoder().decode(request.payload))
    const { secret, publicKey } = await keyAt(request.path)
    const id = await sha256(new TextEncoder().encode(JSON.stringify([0, hex(publicKey), event.created_at, event.kind, event.tags, event.content])))
    const signature = await schnorrSign(state.behaviour.lieAboutSignature ? await sha256(id) : id, secret)
    state.operations.push({ path: request.path, kind: event.kind })
    return { ok: true, signature }
  }
})
