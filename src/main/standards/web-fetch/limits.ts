import { MAX_ADDRESS_LENGTH } from '../../route/public-read/address-fence.js'

/** The most bytes of a page read from the network; the rest is dropped and the answer says it was cut. */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024

/** The most characters of text one answer carries: the bound `web-fetch-0-1.json` states for `text`. */
export const MAX_PAGE_TEXT = 100_000

/** The longest address a call names, and a redirect's address: the bound `web-fetch-0-1.json` states for `url`, and the one every read of a public page keeps. */
export const MAX_URL_LENGTH = MAX_ADDRESS_LENGTH

/** Redirects followed in one read, each to an address that passes every check again. */
export const MAX_REDIRECTS = 5

/** The reads the in-memory record keeps; the oldest go first. */
export const MAX_RECORDED_READS = 200

/** The answers the file keeps; the oldest go first. */
export const MAX_KEPT_ANSWERS = 2000

/** The port an https address may name, beside the scheme's own default. */
export const WEB_PORTS: readonly string[] = ['443']
