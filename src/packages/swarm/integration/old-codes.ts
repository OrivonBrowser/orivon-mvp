// The two codes before SWARM_0_4 keep the feeds and batches of the fourth, answered by the same functions. Their `upload` takes an IPFS content id, which nothing here publishes: it says where the files go instead.
import { canonicalContentId } from '../../../standards/content-id.js'
import { OLD_UPLOAD_WORDS, refused, sentNothing } from '../publisher/words.js'
import type { Publishing } from './publishing.js'

export function createOldCodes (publishing: Pick<Publishing, 'feedCreate' | 'feedUpdate' | 'batches'>): Pick<Publishing, 'feedCreate' | 'feedUpdate' | 'batches'> & { readonly upload: (context: unknown, cid: unknown) => Promise<never> } {
  return {
    feedCreate: publishing.feedCreate,
    feedUpdate: publishing.feedUpdate,
    batches: publishing.batches,
    // A value that is no content id is refused as before; a content id is told where the files go.
    upload: async (_context, cid) => typeof cid !== 'string' || canonicalContentId(cid) === undefined ? refused() : sentNothing(OLD_UPLOAD_WORDS)
  }
}
