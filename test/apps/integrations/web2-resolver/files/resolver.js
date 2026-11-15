// A name resolver that is a page: it answers NAMES_0_3 with the address of a server for the names of a static table that records.js sets
// (name -> address), whatever namespaces the declaration claims. A name not in the table answers no records, as a resolver that does not
// know a name does, so the next row of its group is asked.
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

const table = window.fixtureAddresses ?? {}
/** What the resolver was asked, for a spec to read with the host seam's `call`. */
const asked = []
window.askedNames = () => asked

const refuse = (code, message) => Object.assign(new Error(message), { code })

window.orivonIntegration.provide('NAMES_0_3', {
  resolve: (_context, name) => {
    if (typeof name !== 'string' || name.length > 253 || !NAME.test(name.toLowerCase())) throw refuse('invalid', 'not a name')
    const lowered = name.toLowerCase()
    asked.push(lowered)
    const address = table[lowered]
    return {
      ownerDefault: null,
      records: address === undefined ? [] : [{ type: address.includes(':') ? 'ipv6' : 'ipv4', value: address }],
      provenance: { by: 'Web2 names', proven: false }
    }
  }
})
