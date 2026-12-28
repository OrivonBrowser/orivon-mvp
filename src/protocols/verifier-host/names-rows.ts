// The rows every name loads from, held by one protocol that serves no namespace: a website's own server (`https`, `http`), the page a contract serves (the Web3 row) and the
// sources installed integrations brought that run as pages. A name's records may come from any resolver, so these rows belong to none of them, and a name a resolver
// installed while the browser runs answers keeps every one.

import { defineProtocol, describeProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'

export const NAMES = describeProtocol({ id: 'names', schemes: [], topLevelDomains: [], rowsOnly: true })

/** The protocol of the rows every name loads from, holding none yet: `withRecordSources` and `withGatherSources` add them. */
export const namesRows = (): Protocol => defineProtocol(NAMES, {})
