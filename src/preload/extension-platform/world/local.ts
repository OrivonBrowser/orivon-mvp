import type { PlatformCrx } from './types.js'

/** What the page answers by itself: `chrome.privacy`, and `chrome.i18n` where the browser's own object lacks it. */
export function localWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  const manifest = crx.manifest as { manifest_version?: number }
  const { Promise, console } = globalThis

  const answer = (args: unknown[], value: unknown): Promise<unknown> | undefined => {
    const callback = args[args.length - 1]
    const settled = Promise.resolve(value)
    if (typeof callback !== 'function') return settled
    void settled.then((result) => {
      try {
        callback(result)
      } catch (error) {
        console.error(error)
      }
    })
    return undefined
  }
  // No setting here is an extension's to change, and each says so.
  const setting = (value: unknown): object => ({
    get: (...args: unknown[]) => answer(args, { value, levelOfControl: 'not_controllable' }),
    set: (...args: unknown[]) => answer(args, undefined),
    clear: (...args: unknown[]) => answer(args, undefined),
    onChange: { addListener: () => {}, removeListener: () => {}, hasListener: () => false, hasListeners: () => false }
  })
  crx.define('privacy', (base) => ({
    ...base,
    network: { networkPredictionEnabled: setting(true), webRTCIPHandlingPolicy: setting('default') },
    services: { autofillAddressEnabled: setting(true), autofillCreditCardEnabled: setting(true), passwordSavingEnabled: setting(true) },
    websites: { hyperlinkAuditingEnabled: setting(true) }
  }))

  const native = (globalThis as unknown as { chrome?: { i18n?: { getMessage?: unknown } } }).chrome?.i18n
  if (manifest.manifest_version !== 3 || typeof native?.getMessage === 'function') return
  crx.define('i18n', (base) => ({
    ...base,
    getUILanguage: () => 'en-US',
    getAcceptLanguages: (...args: unknown[]) => answer(args, ['en-US']),
    getMessage: (name: unknown) => name
  }))
}
