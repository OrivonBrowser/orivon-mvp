// A Boltz node that is a page: it answers BOLTZ_NET_0_1 from the three routes of a Boltz API (the submarine pair, the making of a
// swap and a swap's status), fetched with the page's own `fetch` (the browser routes it through the node's own connection).
// `NODE_CONFIG.boltz` says where the service is. It refuses what the standard's tests ask it to refuse and sends nothing else.
const INVOICE = /^ln[a-z0-9]{3,4096}$/i
const PUBLIC_KEY = /^0[23][0-9a-f]{64}$/
const HASH = /^[0-9a-f]{64}$/
const SWAP_ID = /^[A-Za-z0-9]{1,32}$/

const refuse = (code, message) => Object.assign(new Error(message), { code })

const service = async (path, init, signal) => {
  try {
    return await fetch(`${window.NODE_CONFIG.boltz}${path}`, { ...init, signal })
  } catch {
    throw refuse('unavailable', 'the service did not answer')
  }
}

window.orivonIntegration.provide('BOLTZ_NET_0_1', {
  pairs: async (context) => {
    const response = await service('/v2/swap/submarine', undefined, context.signal)
    if (!response.ok) throw refuse('unavailable', `the service answered ${String(response.status)}`)
    const pair = (await response.json()).BTC?.BTC
    if (pair === undefined) throw refuse('unavailable', 'the service did not list the pair')
    return { hash: pair.hash, minimalSats: pair.limits.minimal, maximalSats: pair.limits.maximal, feeMilliPercent: Math.round(pair.fees.percentage * 1000), minerFeeSats: pair.fees.minerFees }
  },
  createSubmarine: async (context, request) => {
    const { invoice, refundPublicKey, pairHash } = request ?? {}
    if (typeof invoice !== 'string' || !INVOICE.test(invoice)) throw refuse('invalid', 'not an invoice')
    if (typeof refundPublicKey !== 'string' || !PUBLIC_KEY.test(refundPublicKey)) throw refuse('invalid', 'not a compressed key')
    if (typeof pairHash !== 'string' || !HASH.test(pairHash)) throw refuse('invalid', 'not the hash of the terms')
    const response = await service('/v2/swap/submarine', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: 'BTC', to: 'BTC', invoice, refundPublicKey, pairHash }) }, context.signal)
    if (response.status >= 400 && response.status < 500) throw refuse('invalid', 'the service refused the swap')
    if (!response.ok) throw refuse('timeout', 'the swap may have been made')
    const made = await response.json()
    return { id: made.id, bip21: made.bip21, address: made.address, swapTree: made.swapTree, claimPublicKey: made.claimPublicKey, timeoutBlockHeight: made.timeoutBlockHeight, expectedAmount: made.expectedAmount }
  },
  swapStatus: async (context, id) => {
    if (typeof id !== 'string' || !SWAP_ID.test(id)) throw refuse('invalid', 'not a swap id')
    const response = await service(`/v2/swap/${id}`, undefined, context.signal)
    if (response.status === 404) return null
    if (!response.ok) throw refuse('unavailable', `the service answered ${String(response.status)}`)
    return { status: (await response.json()).status }
  }
})
