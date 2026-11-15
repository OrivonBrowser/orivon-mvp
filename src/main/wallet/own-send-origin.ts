// The origin the payments name as the one they pay for when the person's own send is the payment: the wallet page, which is no site and no principal anyone else can be.
// Alone in a file so that the payments' stored records can name it without reading the send book.
//
// The gate takes a send under this bare origin. The payer the payments carry through the runner and the executors to the wallet's signature is that origin and a token main made
// for the one send (`ownSendPayer`): a site's origin never holds a `#`, so no site is such a payer, and the wallet finds a send's entry by the token, never by what its bytes pay alone.
export const OWN_SEND_ORIGIN = 'orivon://wallet'

const MARK = '#'

/** What a send's token is made of: main writes it, and a stored payment of an earlier launch is read back only when it still reads so. */
const TOKEN = /^[A-Za-z0-9_-]{1,64}$/

/** The payer of one send's payment: the wallet page and the send's token. */
export const ownSendPayer = (token: string): string => `${OWN_SEND_ORIGIN}${MARK}${token}`

/** The token a payer carries; undefined for the bare origin, for a token that is not one main writes, and for any other root. */
export function ownSendTokenOf (root: string): string | undefined {
  const mark = `${OWN_SEND_ORIGIN}${MARK}`
  const token = root.startsWith(mark) ? root.slice(mark.length) : ''
  return TOKEN.test(token) ? token : undefined
}

/** Whether `root` is the wallet page's own send, bare (the gate's origin) or with a send's token (the payer). */
export const isOwnSendRoot = (root: string): boolean => root === OWN_SEND_ORIGIN || ownSendTokenOf(root) !== undefined

/** The wallet page's bare origin for a payer that carries a send's token, and any other root as it is: what places, grants and the sheet name is the page, never one send. */
export const ownSendRootOf = (root: string): string => isOwnSendRoot(root) ? OWN_SEND_ORIGIN : root
