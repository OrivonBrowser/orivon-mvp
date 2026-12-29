// What a feed's label and a Swarm reference must look like: the arguments a call is checked against before anything is done for it, by the browser's own feeds and by the page that answers `SWARM_0_4`.

/** A label of a feed: 1 to 64 letters, digits, dots, hyphens or underscores, starting with a letter or a digit. */
export const FEED_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
/** A Swarm reference: 64 lowercase hexadecimal characters. */
export const FEED_REFERENCE = /^[0-9a-f]{64}$/
