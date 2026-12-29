// The declaration that draws the package's page: it provides the other code, counts every call that reaches it in window.__pings, and records the surface its own page holds, so a spec can set
// it beside the surface the package's page is given. It uses the quote code, which is what the package's page may call.
window.__pings = 0
window.__surface = Object.keys(window.orivonIntegration).sort()
window.orivonIntegration.provide('__OTHER__', {
  ping: async () => { window.__pings += 1; return 'pong' }
})
