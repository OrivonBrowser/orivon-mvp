// A page that answers CONFIRM_0_1@confirms.eth and keeps a record of every call it was asked, so a spec can tell a call the browser
// withheld from one it sent here: `window.confirmState()` lists the functions asked, each with the address its call named.
const CODE = 'CONFIRM_0_1@confirms.eth'
const state = { asked: [] }
window.confirmState = () => state
window.resetConfirmState = () => { state.asked.length = 0; return true }

window.orivonIntegration.provide(CODE, {
  announce: (context, address) => {
    state.asked.push(`announce ${address}`)
    return true
  },
  ping: () => {
    state.asked.push('ping')
    return true
  },
  listed: () => {
    state.asked.push('listed')
    return []
  }
})
