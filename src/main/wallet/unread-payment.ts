// The words that end a payment of the browser's own whose bytes the active Crypto did not read, and how the payments read them back out of the refusal: the router hands a
// provider's words to its caller as the message of the error, so the sentence is the one thing that carries which Crypto it was. Pure.
const TAIL = ' could not read this payment, so nothing was signed.'

export const unreadPaymentWords = (crypto: string): string => `${crypto}${TAIL}`

/** The Crypto `words` name, when they are the words of an unread payment. */
export const cryptoThatDidNotRead = (words: string): string | undefined => words.endsWith(TAIL) && words.length > TAIL.length ? words.slice(0, -TAIL.length) : undefined
