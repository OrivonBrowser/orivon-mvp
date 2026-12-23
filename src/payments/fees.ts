// What the browser itself says of a network fee, whatever the coin: the most gas a facilitator's transaction may be given, and how much dearer than the fee read at plan a later leg is reserved. What a
// payment costs, and the bound above which none is made, are the coin's Crypto's to say (`cost`). The figures are *provisional*: a season of real fees would settle them.

/** The most gas each transaction of an installed facilitator's leg may be given, whatever the node estimates or its quote states. */
export const STEP_GAS_LIMIT = 700_000n

/** The dearest a quote or a deposit may say the network must be paid, in the coin's own measure of a rate: the bound of the standard. What the browser pays at all is the Crypto's to say. */
export const MAX_QUOTED_FEE_RATE = 500

/**
 * How much dearer than the fee read at plan a leg after the first is reserved, in percent (*provisional*). The legs before it take from a minute (a transfer) to an hour (a
 * swap held by a network, up to 2 hours at worst), and the leg's fee is read again at its turn, after the earlier legs have moved the funds, so a refusal for the fee there strands them.
 * An Ether fee cap is already twice the base fee, so a rise of half again is a base fee up by half: about four full blocks in a row, and more than the swing of an ordinary hour; a
 * Bitcoin rate that rises by half in an hour is a busy one. Above the margin the leg waits for the person to add to the address or for the fee to fall, and is not ended. The
 * first leg is reserved at the fee as read: it is refused before anything has moved, and it is read again within the minute after Pay. A season of real fees would settle the figure.
 */
export const LATER_LEG_FEE_MARGIN_PERCENT = 50n

/** An amount the network charges, with the margin of a leg after the first, rounded up. */
export const withLaterLegMargin = (amount: bigint): bigint => (amount * (100n + LATER_LEG_FEE_MARGIN_PERCENT) + 99n) / 100n
