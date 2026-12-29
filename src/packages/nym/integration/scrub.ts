// The client names gateways by their keys and its errors carry what it was given: any run of characters long enough to be a key, a token
// or an identity is taken out of a text before it is shown, logged or reported.

const KEY_LIKE = /[A-Za-z0-9+/_-]{32,}={0,2}/g

export const scrubbed = (text: string): string => text.replaceAll(KEY_LIKE, '<key>')
