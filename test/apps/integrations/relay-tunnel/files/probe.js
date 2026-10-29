// What a spec asks of the tunnel page: what it was handed and what it was asked to open.

/** What `orivonIntegration` carries, plain data. */
window.probeSurface = () => ({
  keys: Object.keys(window.orivonIntegration ?? {}).sort(),
  netKeys: Object.keys(window.orivonIntegration?.net ?? {}).sort(),
  provideTunnel: typeof window.orivonIntegration?.provideTunnel
})

/** Every stream the browser asked this page to open, in order. */
window.probeTargets = () => window.__relayed ?? []

/** Registering the opener a second time: the code it throws, or null when it did not throw. */
window.probeProvideAgain = () => {
  try {
    window.orivonIntegration.provideTunnel(async () => { throw new Error('never opens') })
    return null
  } catch (error) {
    return typeof error?.code === 'string' ? error.code : `threw ${String(error?.name)}`
  }
}
