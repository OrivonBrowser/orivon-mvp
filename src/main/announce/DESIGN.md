# `src/main/announce/`: why it is as it is

The README is the map; this holds the reasons for the decisions there, to read when changing one.

## The page answers, the browser keeps only what the page cannot

The node's page holds the folders, keys and names of each site under the id the browser hands its calls, so a Clear of a site's data leaves them and a Delete that ends the id takes them, and it keeps the node running
while it announces or names something. The book of yes answers is the gate's (`../standards/confirm-each-call/`): a Delete of a site and a clear of cached data empty it with the others (the gate and the Swarm publisher share it).

## The names a site keeps are the page's alone

A name kept with `every` is a wish of the site, so it outlives a restart: the page's own book keeps it and puts it again while the node runs. The earlier version's file in the profile (`ipfs-kept-names.json`) is read only by the
package's one-time move into that book; the browser neither reads it, hands it to the verifier host, nor writes it again, so a name carried is not put twice and the emptied file stays emptied.
