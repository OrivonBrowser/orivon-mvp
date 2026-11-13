// A name resolver that is a page: it answers NAMES_0_1 for the names of a static table that records.js sets (name -> { ownerDefault, records }),
// whatever namespaces the declaration claims. A name not in the table answers no owner default and no records, as a name that does not exist does.
// A name that starts with `slow-` waits `window.fixtureDelayMs` first (records.js sets it; none by default), and the keys of the context
// each call was handed are kept, for a spec to read with the host seam's `call`.
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

const table = window.fixtureRecords ?? {}
/** What the resolver was asked, for a spec to read with the host seam's `call`. */
const asked = []
window.askedNames = () => asked
/** The name and the sorted keys of the context of each call, in the order the calls arrived. */
const contexts = []
window.askedContexts = () => contexts
const delayMs = window.fixtureDelayMs ?? 0

const refuse = (code, message) => Object.assign(new Error(message), { code })

window.orivonIntegration.provide('NAMES_0_1', {
  resolve: async (context, name) => {
    if (typeof name !== 'string' || name.length > 253 || !NAME.test(name.toLowerCase())) throw refuse('invalid', 'not a name')
    const lowered = name.toLowerCase()
    asked.push(lowered)
    contexts.push({ name: lowered, keys: Object.keys(context).sort() })
    if (delayMs > 0 && lowered.startsWith('slow-')) await new Promise((resolve) => { setTimeout(resolve, delayMs) })
    const found = table[lowered]
    return {
      ownerDefault: found?.ownerDefault ?? null,
      records: found?.records ?? [],
      provenance: { by: 'Fixture names', proven: false }
    }
  }
})
