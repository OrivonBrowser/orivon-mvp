// What a spec asks of the tunnel page: every stream the browser asked it to open, in order.
window.probeTargets = () => window.__relayed ?? []
