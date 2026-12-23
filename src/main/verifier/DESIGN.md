# `src/main/verifier/`: design notes

## The host going away under a load

**A failed renewal restarts nothing.** A running host with no usable checkpoint is kept: the servers are asked from the
shell (`checkpoint-renewal.ts`'s `renewForHost`), a page of a name the light client proves waits for the answer at the
gate (an address does not), and the host is restarted only when that gave it a checkpoint to start from. Otherwise it is
sent the new reason and the time of the next attempt (`light-client-off`), which its error page reloads after. So the
servers are asked on their schedule while a tab shows that page, and not at all with no tab waiting. This also covers a
network that reaches nobody while the system says it is online, which raises no event to act on.

**The gate holds a request already waiting when a hold is taken.** A restarted host is configured only once the old one
has exited, so the renewal it waits on can begin after requests have started counting their bound. A host forked again
after a crash holds them too, for as long as the bound.

**A load the host's going away cut is made again** (`cut-loads.ts`). A tab left on Chromium's own error page, because
the host was put to sleep, restarted or crashed under its load, reloads once for that, and three times in a row at most
until a page loads. It acts only on a load that got no answer. A page of Orivon's own is an answer, and reloads by
its own meta refresh (`serve/reload-schedule.ts` bounds that for content that does not arrive), so one failure is never
reloaded by both; neither count restarts the other while one host stands. Only a `GET` is sent again. A subresource that was cut stays failed, as with any server.

**A beacon server that sends nothing is not waited out.** The bootstrap a checkpoint must have is asked of the next
server when the first has sent nothing for 2 s, and last of one that already gave no head. A first server found
unreachable while another answered is remembered for an hour (`verifier-store.ts`), by the renewal and by the light
client: it is then not waited for once the others have answered, and the light client asks it after them.
