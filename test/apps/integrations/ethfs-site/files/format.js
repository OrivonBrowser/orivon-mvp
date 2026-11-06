// How sizes, gas, addresses and times read. Pure.

const CHAINS = { 1: 'Ethereum mainnet', 11155111: 'Sepolia', 17000: 'Holesky' }

/** @param {number} id */
export function chainLabel (id) {
  return Object.hasOwn(CHAINS, id) ? CHAINS[/** @type {keyof typeof CHAINS} */ (id)] : `chain ${id}`
}

/** @param {number} count @returns {string} */
export function bytesLabel (count) {
  if (count < 1024) return `${count} bytes`
  if (count < 1024 * 1024) return `${(count / 1024).toFixed(count < 10 * 1024 ? 1 : 0)} KB`
  return `${(count / (1024 * 1024)).toFixed(1)} MB`
}

/** @param {number} gas @returns {string} */
export function gasLabel (gas) {
  return gas.toLocaleString('en-US')
}

/** `0x1234abcd...ef90`, for a place with little room; the whole pointer stays in the title. @param {string} pointer */
export function shortPointer (pointer) {
  return /^0x[0-9a-fA-F]{40}$/.test(pointer) ? `${pointer.slice(0, 10)}...${pointer.slice(-6)}` : pointer
}

const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu

/** A name from a file the page does not trust, with every control and format character spelled out as \u{...}, so it shows as what it is. @param {string} text */
export function visible (text) {
  return text.replace(UNSAFE, (character) => `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`)
}

/** @param {number} count @param {string} one @param {string} [many] */
export function plural (count, one, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

/** @param {number} ms  a time in milliseconds since 1970 */
export function whenLabel (ms) {
  const date = new Date(ms)
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
