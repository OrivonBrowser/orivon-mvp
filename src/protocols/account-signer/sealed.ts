// Imported first by entry.ts, so the seal is in place before any code of the signer's own runs. The packages it uses are
// loaded from node_modules ahead of it; the import-graph test, not this call, is what vouches for those.
import { sealProcess } from './seal.js'

sealProcess()
