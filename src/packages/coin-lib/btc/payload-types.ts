// The payload types of a Bitcoin signing request, apart from the code that signs them: a reader that only decodes
// declares what it reads by these without taking the signing library in.

export const BTC_PSBT = 'btc-psbt'
export const BTC_BIP322 = 'btc-bip322'
export const BTC_BIP137 = 'btc-bip137'
/** The payload type a refund is asked of an Account with. */
export const BTC_SWAP_REFUND = 'btc-swap-refund'
