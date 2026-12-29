# Design notes

**Two tables of handlers, one for extensions and one for the toolbar.** An extension's call and the toolbar's call arrive on
their own channels and are looked up in their own table, so no name an extension sends can reach a toolbar handler, and a
toolbar handler never has to ask which extension it serves.

**Every check refuses until the browser answers it.** `policy.ts` starts closed, so a part that runs before the shell exists,
or a question the shell forgets to answer, gives nothing away.

**Details are kept whole and stripped on the way out.** A tab's record holds its address, title and icon; each reader gets a
copy filtered for the extension that receives it. One record can then serve every extension, and a permission that changes
needs no rebuild.

**The record tells, the parts send.** The tab and window record announces what changed (`RecordNotices`), and each API turns
a notice into the events of its own namespace. No part has to watch the shell, and the order of events is the record's.
