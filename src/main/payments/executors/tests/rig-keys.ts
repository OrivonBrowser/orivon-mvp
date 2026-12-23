// The key of the paying Bitcoin address of a rig, which its wallet signs with and its Crypto builds from.
export const BTC_KEY = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
