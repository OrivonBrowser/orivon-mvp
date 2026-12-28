// What both pages of this site keep of the ids the browser handed them: `heard` is each call with the label the asker named and the `siteId` of its context (null when the context had none), `told`
// is each message the browser sent to `onForget` (how many stamps it named, whether it was a clear, and the site ids a Delete ended). `window.nodeState()` is read with the host seam's `call`.
const state = { heard: [], told: [] }
window.nodeState = () => state
window.resetNodeState = () => { state.heard.length = 0; state.told.length = 0; return true }

/** Notes one call: the function, the label its asker gave, and the id its context carried. */
window.noteCall = (fn, label, context) => { state.heard.push({ fn, label, siteId: context.siteId ?? null }) }

window.orivonIntegration.onForget((partitions, cleared, siteIds) => {
  state.told.push({ partitions: partitions.length, cleared, siteIds: [...siteIds] })
})
