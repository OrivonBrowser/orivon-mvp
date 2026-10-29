// Where a catalogue feed at `ipfs://<cid>` is read from. A request from the main process reaches no `ipfs:` handler, so the
// fetch is made at the address the verifier serves that content identifier at, which redirects to its own origin; the verifier
// then checks every block against the identifier, as for a page.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'

export function servedFeedUrl (address: string): string {
  return BUILTIN_ADDRESSES.servedUrl(address) ?? address
}
