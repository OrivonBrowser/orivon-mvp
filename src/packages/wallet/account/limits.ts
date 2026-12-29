// The bounds the Account holds a request to, in one place so the declaration (which tells the browser the largest payload it signs) and the code that checks a request read the same numbers.
/** The longest payload a signature is made over, in bytes. */
export const MAX_SIGN_PAYLOAD_BYTES = 262_144
/** The most seeds the host holds at once. */
export const MAX_UNLOCKED_ACCOUNTS = 64
/** The longest key path and the longest chain or network word a request may carry. */
export const MAX_PATH_CHARS = 1024
export const MAX_WORD_CHARS = 64
