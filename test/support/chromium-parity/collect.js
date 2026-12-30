// Runs in the page of ./server.mjs, in Chromium (the reference) and in Orivon alike: what a site can read of the browser,
// as groups of name and value. Facts of the machine (cores, memory, screen, voices, GPU, devices) are not read.
(async () => {
  const groups = {}
  const nativeText = /\{\s*\[native code\]\s*\}$/
  // '' native with its name in its source text, '~' native without it (a Proxy's), '!' written in JavaScript.
  const source = (fn) => {
    const text = Function.prototype.toString.call(fn)
    if (!nativeText.test(text)) return '!'
    return text.startsWith(`function ${fn.name}(`) ? '' : '~'
  }
  const named = (fn, expected) => fn.name === expected ? '' : ` named "${fn.name}"`
  const shape = (object, key) => {
    const d = Object.getOwnPropertyDescriptor(object, key)
    if (d === undefined) return '-'
    const flags = `${d.writable ? 'w' : ''}${d.enumerable ? 'e' : ''}${d.configurable ? 'c' : ''}`
    const name = typeof key === 'symbol' ? `[${key.description}]` : key
    if (!('value' in d)) {
      const half = (fn, letter, prefix) => fn === undefined ? '' : `${letter}${source(fn)}${named(fn, `${prefix} ${name}`)}`
      return `${half(d.get, 'g', 'get')}${half(d.set, 's', 'set')} ${flags}`
    }
    const value = d.value
    if (typeof value !== 'function') return `=${value === null ? 'null' : typeof value} ${flags}`
    return `f${value.length}${Object.hasOwn(value, 'prototype') ? 'p' : ''}${source(value)}${named(value, name)} ${flags}`
  }
  const members = (object, skip = []) => Object.fromEntries(Reflect.ownKeys(object).filter((key) => !skip.includes(String(key))).map((key) => [String(key), shape(object, key)]))
  const add = (group, entries) => { if (Object.keys(entries).length > 0) groups[group] = entries }
  const names = (list) => Object.fromEntries(list.map((name) => [name, 'yes']))
  const settled = (promise) => promise.then((value) => value, (error) => error.name)

  add('window', members(window, ['parityDone']))
  for (const name of Object.getOwnPropertyNames(window)) {
    let value
    try { value = window[name] } catch { continue }
    if (typeof value !== 'function' || !value.prototype || !/^[A-Z]/.test(name)) continue
    // The constructor, name and prototype are the same shape on every interface; a difference in the interface shows on `window`.
    add(`interface ${name}`, members(value.prototype, ['constructor', 'Symbol(Symbol.toStringTag)']))
    add(`statics ${name}`, members(value, ['length', 'name', 'prototype']))
  }
  for (const [name, object] of Object.entries({ navigator, document, screen, performance, permissions: navigator.permissions, mediaDevices: navigator.mediaDevices })) {
    add(`own members of ${name}`, members(object))
  }

  const chromeMembers = {}
  const walk = (object, path, depth) => {
    for (const key of Reflect.ownKeys(object)) {
      const at = `${path}${String(key)}`
      chromeMembers[at] = shape(object, key)
      if (depth < 4 && typeof object[key] === 'object' && object[key] !== null) walk(object[key], `${at}.`, depth + 1)
    }
  }
  if (window.chrome) walk(window.chrome, '', 0)
  add('chrome', chromeMembers)

  // `webdriver` is left out: the spec drives the browser it reads, and the reference is read undriven.
  add('navigator values', Object.fromEntries(['userAgent', 'appVersion', 'platform', 'vendor', 'product', 'productSub', 'language', 'languages', 'pdfViewerEnabled', 'cookieEnabled', 'doNotTrack', 'onLine', 'globalPrivacyControl'].map((key) => [key, String(JSON.stringify(navigator[key]))])))
  const hints = await navigator.userAgentData.getHighEntropyValues(['model', 'uaFullVersion', 'fullVersionList', 'wow64', 'formFactors'])
  add('userAgentData', Object.fromEntries(Object.entries(hints).map(([key, value]) => [key, JSON.stringify(value)])))
  add('plugins', names([...navigator.plugins].map((p) => `${p.name}|${p.filename}|${p.length}`)))
  add('mime types', names([...navigator.mimeTypes].map((m) => `${m.type}|${m.suffixes}`)))

  const permissions = {}
  for (const name of ['geolocation', 'notifications', 'camera', 'microphone', 'midi', 'clipboard-read', 'clipboard-write', 'background-sync', 'background-fetch', 'persistent-storage', 'accelerometer', 'gyroscope', 'magnetometer', 'screen-wake-lock', 'storage-access', 'top-level-storage-access', 'local-fonts', 'window-management', 'idle-detection', 'payment-handler', 'periodic-background-sync', 'nfc', 'display-capture', 'captured-surface-control', 'keyboard-lock', 'pointer-lock', 'speaker-selection', 'local-network-access']) {
    permissions[name] = await navigator.permissions.query({ name }).then((status) => status.state, (error) => error.name)
  }
  add('permissions', permissions)
  add('notification permission', { value: String(window.Notification?.permission) })
  add('feature policy', Object.fromEntries((document.featurePolicy?.features() ?? []).map((f) => [f, document.featurePolicy.allowsFeature(f) ? 'allowed' : 'off'])))

  const video = document.createElement('video')
  // H.265 is left out: whether it plays depends on the graphics hardware.
  const types = ['video/mp4; codecs="avc1.42E01E"', 'video/mp4; codecs="avc1.640028"', 'video/mp4; codecs="av01.0.05M.08"', 'video/webm; codecs="vp8"', 'video/webm; codecs="vp9"', 'audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="ec-3"', 'audio/mpeg', 'audio/flac', 'audio/ogg; codecs="opus"', 'application/vnd.apple.mpegurl']
  add('codecs', Object.fromEntries(types.map((type) => [type, `${video.canPlayType(type)}/${MediaSource.isTypeSupported(type)}`])))
  const drm = {}
  for (const system of ['com.widevine.alpha', 'org.w3.clearkey']) {
    drm[system] = await settled(navigator.requestMediaKeySystemAccess(system, [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]).then(() => 'yes'))
  }
  add('encrypted media', drm)
  add('css', Object.fromEntries(['selector(:has(a))', 'app-region: drag', '-webkit-app-region: drag', 'corner-shape: squircle', 'anchor-name: --a'].map((c) => [c, String(CSS.supports(c))])))
  add('error stack', { value: (() => { try { null.x } catch (e) { return `${e.stack.split('\n').length} ${e.message}` } })() })
  if (window.PublicKeyCredential) add('webauthn', { conditional: String(await settled(PublicKeyCredential.isConditionalMediationAvailable())), capabilities: Object.keys(await settled(PublicKeyCredential.getClientCapabilities())).sort().join() })
  add('battery', { value: navigator.getBattery ? String(await settled(navigator.getBattery().then(() => 'yes'))) : 'absent' })

  const look = (frame) => ({
    chrome: frame.chrome ? Object.keys(frame.chrome).sort().join() : 'none',
    'same userAgent': String(frame.navigator.userAgent === navigator.userAgent),
    ...Object.fromEntries(Object.getOwnPropertyNames(window).filter((k) => k !== 'parityDone' && !Object.hasOwn(frame, k)).map((k) => [`without ${k}`, 'yes'])),
    ...Object.fromEntries(Object.getOwnPropertyNames(frame).filter((k) => !Object.hasOwn(window, k)).map((k) => [`with ${k}`, 'yes']))
  })
  const blank = document.createElement('iframe')
  document.body.append(blank)
  add('blank frame at once', look(blank.contentWindow))
  await new Promise((resolve) => setTimeout(resolve, 400))
  add('blank frame later', look(blank.contentWindow))
  blank.remove()

  // A frame's own request, and a part of the page's.
  const served = document.createElement('iframe')
  served.src = '/frame'
  document.body.append(served)
  await new Promise((resolve) => { served.onload = resolve })
  await fetch('/part')
  const worker = await new Promise((resolve, reject) => {
    const made = new Worker('/worker.js')
    made.onmessage = (event) => resolve(event.data)
    made.onerror = (event) => reject(new Error(`worker ${event.message}`))
  })
  add('worker globals', names(worker.names))
  add('worker navigator', names(worker.navigator))
  add('worker values', { userAgent: worker.userAgent, brands: JSON.stringify(worker.brands), languages: JSON.stringify(worker.languages) })

  await fetch('/result', { method: 'POST', body: JSON.stringify({ groups }) })
})().catch((error) => fetch('/result', { method: 'POST', body: JSON.stringify({ failed: String(error && error.stack) }) }))
