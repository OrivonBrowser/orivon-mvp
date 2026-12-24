// The words for one capability grant, as one row: `describeCapabilityGrant` is the one place a capability kind
// becomes a summary (warning, headline, explanation), and every dialog and the settings list render rows through it.
// Split out of ./grant-prompt-render.ts (docs/development/code-guidelines.md Rule 2). Pure and I/O-free, like that file.

import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import type { CapabilityGrantSummary } from './grant-prompt-connect.js'
import { cappedRows, describeConnectCapability, portsPhrase, WARNING_MARK } from './grant-prompt-connect.js'
import { describeEmbedGrant } from './grant-prompt-embed.js'
import { describeDevicesGrant } from './grant-prompt-devices.js'
import { describeDiscoveryGrant } from './grant-prompt-discovery.js'
import { describeMediaGrant } from './grant-prompt-media.js'
import { describeResourcesGrant } from './grant-prompt-resources.js'
import { BARE_WORKER_EXPLANATION, BARE_WORKER_ROW_SENTENCE } from './bare-worker-words.js'

/**
 * ADR-0019's `web.context`. AT THE WARNING LEVEL A LISTEN/BIND GRANT CARRIES
 * (unconditional, never folded into a count): every granted origin gets its
 * OWN LINE, literally -- never "site.example and N others". Unlike an
 * ordinary `https.connect` host a person can skim past, "this app can act
 * AS this site" is exactly the fact A197's own sensitive-address handling
 * (grant-prompt-connect.ts) already argues cannot be folded away, applied
 * here to every origin this capability ever names. Wording is the ADR's own
 * (its Reasoning section: "The prompt can say it honestly and plainly").
 */
function describeWebContextGrant (patterns: readonly Pattern[]): CapabilityGrantSummary {
  const hosts = patterns.map((origin) => {
    try {
      return new URL(origin).host
    } catch {
      // Never reached for a genuinely granted pattern -- manifest-
      // capabilities.ts's readWeb already rejects anything that is not a
      // real URL before a grant naming it can exist. The raw string is the
      // safe fallback for a hand-edited or corrupted persisted grant
      // (permissions.ts's own buildPersistedAppPermissions reads these off
      // disk without re-validating them).
      return origin
    }
  })
  // Decision 10: still one line per origin (never folded into a bare count
  // -- "this app can act as this site" is exactly the fact this row's own
  // header argues cannot be skimmed past), but capped at MAX_LISTED_ROWS:
  // a manifest can declare up to MAX_PATTERNS (256) web.context origins,
  // and a native dialog has no scrollbar for the rest.
  const { shown, more } = cappedRows(hosts)
  const lines = shown.map((host) => `${WARNING_MARK}Run code as ${host}, in a private, empty session.`)
  if (more > 0) lines.push(`${WARNING_MARK}...and run code as ${String(more)} more site${more === 1 ? '' : 's'} this way.`)
  return {
    warning: true,
    message: lines.join('\n'),
    explanation: 'It cannot see your account or anything you keep there.'
  }
}

export function describeCapabilityGrant (capability: CapabilityKind, patterns: readonly Pattern[]): CapabilityGrantSummary {
  switch (capability) {
    case 'tcp.connect':
      return describeConnectCapability(
        'Connect to', 'computer', 'computers',
        'open direct connections to any computer on the internet',
        'This Web3site can connect to any computer on the internet, not just specific ones.',
        patterns
      )
    case 'https.connect':
      return describeConnectCapability(
        'Connect to', 'site', 'sites',
        'load anything from any website, without the browser\'s usual limits',
        'This Web3site can connect to any website, not just specific ones.',
        patterns
      )
    case 'udp.send':
      return describeConnectCapability(
        'Send data to', 'computer', 'computers',
        'send data directly to any computer (used for peer-to-peer transfers and calls)',
        'This Web3site can send data to any computer on the internet, not just specific ones.',
        patterns
      )
    case 'udp.discovery':
      return describeDiscoveryGrant()
    // ADR-0034: two scopes per direction, each its own capability kind and
    // its own wording -- "another program on this computer" is a materially
    // narrower, less alarming claim than "any computer that can reach this
    // port", and collapsing them into one sentence would either overstate
    // the first or understate the second, the same reasoning `tcp.connect`
    // and `https.connect` already keep separate for outbound reach. Every
    // case here stays a warning unconditionally: an inbound grant has no
    // "narrow enough to skip the warning" reading, whatever its scope.
    case 'tcp.listen.local':
      return {
        warning: true,
        message: `${WARNING_MARK}Accept connections from other programs on this device on ${portsPhrase(patterns)}`,
        explanation: 'Any other program on this computer -- including another Orivon site -- can connect to this site on this port. Not reachable from your network or the internet.'
      }
    case 'udp.bind.local':
      return {
        warning: true,
        message: `${WARNING_MARK}Receive data from other programs on this device on ${portsPhrase(patterns)}`,
        explanation: 'Any other program on this computer -- including another Orivon site -- can send this site data on this port. Not reachable from your network or the internet.'
      }
    case 'tcp.listen.network':
      return {
        warning: true,
        message: `${WARNING_MARK}Accept incoming connections on ${portsPhrase(patterns)}`,
        explanation: 'This opens a door into your device: any other computer that can reach this port -- on your network, or the internet if your router lets it in -- can connect to this site, not only computers it reached out to first. It can also see the addresses of this computer on its networks.'
      }
    // Beside the two network kinds, not inside them: a router port is its own door. It asks the router in the person's home to forward the port to this computer for as
    // long as the holder asks, so anyone on the internet can dial it, and the holder may dial from the same ports, which is how two computers behind routers meet.
    case 'tcp.router':
      return {
        warning: true,
        message: `${WARNING_MARK}Open ${portsPhrase(patterns)} on your router to the internet`,
        explanation: 'This asks your router to forward each port to this computer, so any computer on the internet can connect to what listens on it, and lets it connect to other computers from the same ports. It opens nothing until it asks.'
      }
    case 'udp.bind.network':
      return {
        warning: true,
        message: `${WARNING_MARK}Receive data on ${portsPhrase(patterns)}`,
        explanation: 'This opens a door into your device: any other computer that can reach this port -- on your network, or the internet if your router lets it in -- can send this site data, not only computers it contacted first. It can also see the addresses of this computer on its networks.'
      }
    // Not merged with udp.bind.network here -- that merge only makes sense
    // when a single request names BOTH (a real P2P app's normal shape: one
    // port range, two protocols), and this function renders exactly one
    // capability at a time, including for the settings permissions list
    // (../permissions.ts), where each live grant is its own revocable row
    // and must stay that way. describeCapabilitySet's own mergeInboundRows
    // is where the combined case lives, for the `.network` pair only.
    // The words of a declaration's own programs, with their titles, are the install row's (../integrations/planned-grants.ts).
    case 'native.run':
      return {
        warning: true,
        message: `${WARNING_MARK}Run ${patterns.join(', ')} on this computer`,
        explanation: 'A program runs as you, with everything you can open.'
      }
    case 'fs':
      // AR-04: what an `fs` grant gives is an app-private directory the
      // broker roots and confines -- say that, not a mechanism ("a folder
      // you choose") it does not give, which creates a specific false
      // expectation.
      return { warning: false, message: 'Store files in a private folder for this site on this device' }
    case 'id':
      return { warning: false, message: 'Create a digital identity for you to use with this site' }
    case 'web.context':
      return describeWebContextGrant(patterns)
    case 'web.embed':
      return describeEmbedGrant(patterns)
    case 'secrets':
      // ADR-0033: the app never sees the identity seed, only ciphertext its
      // own key produced -- say what the grant actually gives, not "your
      // identity" or "the keyring" itself, either of which would overstate
      // what crosses the boundary.
      return { warning: false, message: 'Encrypt its own data with a key your system keyring protects' }
    case 'trust.score':
      return {
        warning: false,
        message: 'See what your Web3 Score provider says about other sites',
        explanation: 'The Web3 Score providers you have on in Integrations are asked about sites this Web3site names. They see which group of sites each one falls in, as when Orivon checks a site for you. With none on, nothing is asked.'
      }
    case 'fetch':
      return {
        warning: false,
        message: 'Read any public site or Web3 address through your browser',
        explanation: 'Reads leave from your connection, never with your cookies or logins, and ignore the limits sites set on being read by other sites. They never reach this computer or your local network. The site can tell which names your resolvers answer.'
      }
    case 'integrations.list':
      return {
        warning: false,
        message: 'See which integrations you have installed',
        explanation: 'This site can read, for each package of integrations installed in this browser (the built-in ones included), its name, its exact version and the site it came from. Two sites given this can tell, from the list, that they see the same person.'
      }
    case 'install.id':
      return {
        warning: false,
        message: 'Recognise this computer on this site',
        explanation: 'This site gets an id for this computer that no other site is given. It is the same in every profile on this computer, and clearing site data does not change it. It exists only while usage statistics are on; with them off the site gets nothing.'
      }
    case 'devices.hid':
      return describeDevicesGrant(capability, patterns)
    case 'resources':
      return describeResourcesGrant(patterns)
    case 'bare.worker':
      // No score level softens it (`./grant-level.ts`): the program runs as the person, whoever the site is.
      return { warning: true, message: `${WARNING_MARK}${BARE_WORKER_ROW_SENTENCE}`, explanation: BARE_WORKER_EXPLANATION, keepsWarning: true }
    case 'media.camera':
    case 'media.microphone':
    case 'media.screen':
      return describeMediaGrant(capability)
    case 'clipboard.read':
      // ADR-0032: no app door yet, so no live grant reaches this switch; thrown until one gives it copy.
      throw new Error(`grant-prompt-render: ${capability} is not renderable yet (ADR-0032)`)
    default: {
      // Exhaustiveness guard, matching app-install.ts's own pattern: a new
      // CapabilityKind added without a case here fails to compile.
      const exhaustive: never = capability
      throw new Error(`grant-prompt-render: unhandled capability kind ${JSON.stringify(exhaustive)}`)
    }
  }
}
