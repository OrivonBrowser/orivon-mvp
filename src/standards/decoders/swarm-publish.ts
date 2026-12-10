// The facts shown when a site asks to publish to Swarm through SWARM_0_2's publish group (docs/architecture/standard-boundary-module.md, section
// Decoder ids). A payload starts with one byte for the action:
//   3 feed make   the label as ASCII, 1 to 64 characters
// The other calls of the group are confirmed with the facts the Swarm node's page puts to the person itself, so no other action has a payload here.

import type { BuiltinDecoder } from './types.js'

const FEED_MAKE = 3
const LABEL = /^[A-Za-z0-9._-]{1,64}$/

function makeFacts (payload: Uint8Array): string | null {
  const label = String.fromCharCode(...payload.subarray(1, 66))
  return payload.byteLength > 1 && payload.byteLength <= 65 && LABEL.test(label) ? `Make a feed named ${JSON.stringify(label)} for this site on Swarm` : null
}

export const decodeSwarmPublish: BuiltinDecoder = (payload) => payload[0] === FEED_MAKE ? makeFacts(payload) : null
