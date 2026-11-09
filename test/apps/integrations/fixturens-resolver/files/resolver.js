// A name resolver that is a page: it answers NAMES_0_1 for the names of a static table that records.js sets (name -> { ownerDefault, records }),
// whatever namespaces the declaration claims. A name not in the table answers no owner default and no records, as a name that does not exist does.
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

const table = window.fixtureRecords ?? {}
/** What the resolver was asked, for a spec to read with the host seam's `call`. */
const asked = []
window.askedNames = () => asked

const refuse = (code, message) => Object.assign(new Error(message), { code })

window.orivonIntegration.provide('NAMES_0_1', {
  resolve: (_context, name) => {
    if (typeof name !== 'string' || name.length > 253 || !NAME.test(name.toLowerCase())) throw refuse('invalid', 'not a name')
    const lowered = name.toLowerCase()
    asked.push(lowered)
    const found = table[lowered]
    return {
      ownerDefault: found?.ownerDefault ?? null,
      records: found?.records ?? [],
      provenance: { by: 'Fixture names', proven: false }
    }
  }
})
