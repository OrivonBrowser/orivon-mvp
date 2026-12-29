// A page that answers NOTES_0_1@notes.eth and keeps a record of every call it was asked, so a spec can tell a call the browser refused
// from one it sent here: `window.notesState()` lists the functions asked.
const state = { asked: [], notes: [] }
window.notesState = () => state
window.resetNotesState = () => { state.asked.length = 0; state.notes.length = 0; return true }

window.orivonIntegration.provide('NOTES_0_1@notes.eth', {
  list: () => {
    state.asked.push('list')
    return state.notes.length
  },
  add: (context, text) => {
    state.asked.push('add')
    state.notes.push(text)
    return state.notes.length
  }
})
