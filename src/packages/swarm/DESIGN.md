# Design notes: Swarm package

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A floors database of another shape is deleted with the floors in it, and made again.** [`reader/floor-database.ts`](reader/floor-database.ts)'s `connect` opens `swarm-feed-floors` and checks that it has the `spaces` and `meta` stores and the `at` and `room` indexes that the bounds are judged by. A database that exists without them was made by something else, and rows of a shape this store did not write are no floors to trust: the counts and the clock they would be judged by were never kept. So the database is deleted and made again, and the floors it held are lost once; a feed that was followed is then read from the newest update the network gives, until it is followed again. The other page of the origin closes its connection when it is asked to (`onversionchange`), so the delete is not held up by it, and opens the database again at its next use.

Only a database found to lack them is deleted: when the browser fails while the shape is looked at (a full quota, a connection that is closing), or the open fails or is blocked, nothing is known of the shape, so the database stays as it is and the feed read ends as unavailable until it can be looked at.

A later change to the shape raises the database version and migrates the rows in `onupgradeneeded`, so that no floor is lost to it; deleting is for a database this store cannot read, never for one it made.

**A database a newer build made is never deleted.** After a downgrade the open at version 1 fails with a version error, which says the database is newer, not that its shape is another: it is left as it is, with its floors, every feed read ends as unavailable, and one line in the log says that a newer build made it, naming no site. Deleting it would drop every floor that build kept, and a feed that was followed would be read from the newest update the network gives. Running the build that made it again, or removing the page's stored data (the floors are lost once, as for a database of another shape), is the way out.
