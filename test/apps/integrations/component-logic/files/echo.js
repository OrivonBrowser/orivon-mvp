// A page that answers ECHO_0_1@component-logic.eth: it gives a text back behind a prefix, so a spec can tell the answer came from here,
// and fails the text `refuse`.
window.orivonIntegration.provide('ECHO_0_1@component-logic.eth', {
  echo: (_context, text) => {
    if (text === 'refuse') throw Object.assign(new Error('this text is refused'), { code: 'invalid' })
    return `echo:${text}`
  }
})
