import type { AnyFunction, PlatformCrx } from './types.js'

/** `chrome.action` (manifest version 3) or `chrome.browserAction` (version 2). Both speak to main as `browserAction`. */
export function actionsWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  const manifest = crx.manifest as { manifest_version?: number, action?: unknown, browser_action?: unknown }
  const ns = manifest.manifest_version === 3 && manifest.action
    ? 'action'
    : manifest.manifest_version === 2 && manifest.browser_action ? 'browserAction' : undefined
  if (ns === undefined) return

  // Taken now: the page may close off its globals before it first sets an icon.
  const { Object, OffscreenCanvas, Promise, String, Uint8Array, btoa, console, document } = globalThis

  // Image data cannot cross to main: it becomes a PNG data URL here. A page draws it at once, a worker has to wait.
  const toUrl = (image: any): unknown => {
    const canvas: any = typeof document !== 'undefined' && typeof document.createElement === 'function'
      ? document.createElement('canvas')
      : new OffscreenCanvas(image.width, image.height)
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.putImageData(image, 0, 0)
    if (typeof canvas.toDataURL === 'function') return canvas.toDataURL()
    return canvas.convertToBlob({ type: 'image/png' }).then((blob: Blob) => blob.arrayBuffer()).then((buffer: ArrayBuffer) => {
      let binary = ''
      for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte)
      return 'data:image/png;base64,' + btoa(binary)
    })
  }
  const later = (value: any): boolean => typeof value?.then === 'function'

  const withUrls = (details: any): unknown => {
    const image = details?.imageData
    if (!image) return details
    if (typeof image.width === 'number' && image.data !== undefined) {
      const url = toUrl(image)
      return later(url) ? (url as Promise<unknown>).then((value) => ({ ...details, imageData: value })) : { ...details, imageData: url }
    }
    const sizes = Object.keys(image)
    const urls = sizes.map((size) => toUrl(image[size]))
    const assemble = (values: unknown[]): unknown =>
      ({ ...details, imageData: Object.fromEntries(sizes.map((size, index) => [size, values[index]])) })
    return urls.some(later) ? Promise.all(urls).then(assemble) : assemble(urls)
  }

  const send = crx.loose('browserAction.setIcon')
  // While an icon is being converted, later ones wait for it, so the last one asked is the one shown.
  let queue: Promise<unknown> | undefined
  const setIcon = (details: unknown, ...rest: unknown[]): unknown => {
    let converted: any
    try {
      converted = withUrls(details)
    } catch (error) {
      converted = Promise.reject(error)
    }
    if (queue === undefined && !later(converted)) return send(converted, ...rest)
    const result = (queue ?? Promise.resolve()).then(() => converted).then((ready) => send(ready, ...rest), (error: unknown) => {
      console.error(error)
      const callback = rest[0]
      if (typeof callback === 'function') callback()
    })
    const tail: Promise<unknown> = result.then(() => {}, () => {}).then(() => { if (queue === tail) queue = undefined })
    queue = tail
    return result
  }

  const members: Record<string, AnyFunction | object> = { setIcon }
  for (const name of [
    'setTitle', 'getTitle', 'setPopup', 'getPopup', 'setBadgeText', 'getBadgeText', 'setBadgeBackgroundColor',
    'getBadgeBackgroundColor', 'getUserSettings', 'openPopup'
  ]) members[name] = crx.loose('browserAction.' + name)
  for (const name of ['enable', 'disable']) members[name] = crx.inert('browserAction.' + name, undefined)
  members.onClicked = crx.event('browserAction.onClicked')
  crx.define(ns, (base) => ({ ...base, ...members }))
}
