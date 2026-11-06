// What a scan reads, at most. A site past any of these is a finding of its own, never a pass: a scan that stopped early has not checked the rest.

import { MAX_CODE_READ_BYTES } from '../../protocols/verifier-host/protocol.js'

/** Files visited in one scan, folders and skipped media included. */
export const MAX_SCAN_FILES = 2_000
/** Folders listed in one scan. */
export const MAX_SCAN_FOLDERS = 500
/** How deep a folder may sit below the root. */
export const MAX_SCAN_DEPTH = 16
/** Bytes of file content read in one scan: the most an import takes, with room for a site that was pinned whole. */
export const MAX_SCAN_BYTES = 64 * 1024 * 1024
/** How long a scan may run, reads and rules together. */
export const MAX_SCAN_MS = 120_000
/** The most one file is read to: what the host hands back for one read. A larger file that a rule would read is a finding. */
export const MAX_FILE_BYTES = MAX_CODE_READ_BYTES
/** Files read at the same time. */
export const FILE_READ_CONCURRENCY = 4
/** Findings kept in one scan; past it the scan says how many it left out. */
export const MAX_FINDINGS = 200
/** Other servers listed for one file. */
export const MAX_ORIGINS_PER_FILE = 20
/** The longest path or reason a finding carries. */
export const MAX_FINDING_TEXT = 200
/** How many verdicts for "Publish anyway", "Exclude" and "Ask the agent" the gate remembers; past it the oldest is forgotten and asked about again. */
export const MAX_REMEMBERED_ANSWERS = 200
