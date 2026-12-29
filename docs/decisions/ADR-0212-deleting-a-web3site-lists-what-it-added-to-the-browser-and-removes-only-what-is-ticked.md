# ADR-0212: Deleting a Web3site lists what it added to the browser and removes only what the person ticks

- **Status:** proposed
- **Date:** 2026-11-05
- **Type:** product
- **Decided by:** owner (the principle; the row for the lasting IPFS addresses, ticked by default); AI recommendation for the default of each other box, provisional

## Decision

The Delete of a Web3site in Settings > Web3sites always removes the site's own data: its files, browser storage, permissions and
offline copy. What the site added to the browser is the person's to keep or to remove, item by item. The armed Delete lists every
integration installed from the site and every extension its declarations installed, one row each with its own box, and each box starts
unticked. The second press removes the site's data and then only the ticked items, each through the removal its own page uses (the
integration removal of an install, or the Extensions view's removal). An item that is not ticked stays installed and keeps what it holds
under its own name: its record, its code grants, its host, the files it runs from, what it asked the IPFS node to keep, and its wallet
connection and address choices. What it uses that is filed under the site's origin is given back: a dashboard in use keeps the list it
reads, when the site held it before the Delete, and an installed integration that takes a kind of link stays the active row. A library
is no row of the question, since it can be neither kept nor removed alone, but the question names it: it goes when no other row of its
site is left in the browser (a widget counts as a row), with the version of the site the person kept the old one of and the files the
site ran from, and a line under the rows says whether it goes with what is ticked. The Delete releases only the libraries the question
named, so one added after it was shown stays. A site whose only install is a library has it named on the armed line and swept by its Delete. A widget
is the exception, since it runs as the site: the site's permissions, storage and offline copy it used go with the site. An integration the
site ran for itself alone, never added to the browser, still ends with the site, since it never outlived it. A site that added nothing
shows the Delete as before.

The unticked default is **provisional**. The owner's words were that removing what was installed from a site is the person's own choice,
"prompted as optional item-by-item"; that the box starts unticked, so that a press that does not read the rows keeps what the person
installed, is the reading taken of "optional". A first report of someone who deleted a site and found its integrations still running,
or the reverse, would settle it.

That the libraries go with the last integration of their site, named on a line and not ticked one by one, is **provisional** too, and
is put to the owner as an open question: a library has no box because it can be neither kept nor removed alone, and whether it should be
an item of its own, unticked like the rest, is not settled. The owner's answer would settle it; so would a report of someone who wanted
a library kept while deleting the last integration of its site. Only the question, the status and the request change if it is answered
that way: the removal of a library by its id is the one the release already makes.

## Context

Once an integration is installed it is browser-wide: the person added it from the site, and it answers for every site. Deleting the
site it came from removed it with the site, and left an extension the site had carried, so the two kinds of item were treated
differently for no reason a person could see. The owner decided that removing them with the site is a choice, not a consequence.

## Alternatives considered

- **Keep removing every integration and every extension with the site.** Rejected: it takes away something the person may rely on
  everywhere because they no longer want one site's files, and it cannot be undone without finding the site again.
- **Never remove them with the site; send the person to the Integrations page.** Rejected: a person who does want them gone then has
  to find each one after the site's row, and with it the name that said where it came from, has left Settings.
- **One box that removes all of them.** Rejected: the owner asked for item-by-item, and a site that brings a score provider and a
  tunnel does not make them equally easy to give up.
- **A separate question after the second press.** Rejected: a third step on a destructive action whose answer the first press can
  already show.

## Reasoning

The rows answer the only question a person has at this moment, "what else goes?", before the second press, and an unticked box makes
the press that is not read the safe one for what is installed. The data of the site is still removed whatever is ticked, so the Delete
keeps its promise that the next visit is a first visit. Reusing the removal each page already has means a ticked item leaves exactly as
it would from its own page, with nothing of its own running or granted.

## Consequences

- A site's integrations can outlive it in Settings: they are listed in Integrations only, with the site's address as their source.
- The rest of the Delete spares what a kept integration holds, and what a ticked one still holds while its removal has not run: the files
  it asked the IPFS node to keep, and its wallet connection and address choices, are not forgotten with the site's, because forgetting an
  address choice while the grant stays would hand the integration the main address. They are forgotten after the removal that took the
  integration, and a removal the node's refusal left with files is told without a Try again: Orivon's record of which partition each
  principal kept files in is retired even when the node refuses (`partitions.retire`), so a second Delete finds no principal that kept
  anything. Clearing Cached files under Privacy reaches them, and it clears the whole IPFS store, other sites' and integrations' files included.
- The lasting IPFS addresses (IPNS keys) a site and its integrations made in the IPFS node are one more row of the question when the site made any,
  ticked unless the person unticks it, worded with a count and never a name or a label. The sites published under a key stop being updatable
  once it is gone, and a key is the person's, not the site's, so the row is the only way a Delete takes one. Ticked, every key in every scope the
  site's principals made one in is deleted, the shared scope and each profile's, and the principal leaves Orivon's record of who made a key only
  once none remains. Unticked, the keys stay and the site can use them again if it is added again; what the site announced is withdrawn either way.
  An integration that stays installed keeps its own keys. A node that cannot be asked (it is off, announcing is switched off, or its keys are
  locked) keeps the keys and the record, and the Delete is told as not finished, without a Try again: Orivon writes the debt down and deletes the
  keys the next time the node runs. The record is kept beside the verifier's other files and clearing cached data leaves it, since the keys live
  where that clearing does not reach.
- The libraries, the files and the kept version of a site go in a step of their own after the removals (*libraries and files its
  integrations left*). When it could not finish, the person is told Orivon tries again at its next start, except for a site that is not on the list below (a library added after the question stays, the entry could not be saved, or there is no list): the person is then told Orivon does not try again at its start, and that deleting the site again tries once more, but only while the site is still listed in Settings, since a library row is shown nowhere and the site leaves the list unless it is pinned. It does so for the sites written down
  as owed a release (`releases-owed.json`: a release that answered stuck or was cut short, from a Delete or from the Integrations page, and an install that was cut short with its files pinned for a site that held no row; an install writes the site down only when it holds no row and the rows were read whole, and takes the entry back before it adds a row of the site, so a library kept alone is not released by it; the list changes in memory only once its file holds the change, and an install of a site that is on the list and cannot come off it is refused, whatever it holds. A Delete releases the libraries the question named, and leaves one added after the question was shown or while the Delete waited its turn. The one case left is a row that cannot be read and is not kept through a save made by a session that did not read the rows whole: the site then holds only its libraries, and closing it takes keeping unreadable rows through a save), and
  never by looking at what the registry holds, since a library added alone from a site kept offline looks the same as a leftover and a
  registry that did not load looks empty to every site; it does nothing for a site whose rows were not read whole. The words go on the list
  when the first list read after the answer no longer shows the site, since its panel goes with it, and are dropped when it still does.
- A row of `installed.json` this build cannot read (a newer build wrote it, or a hand edit left it) is kept as the file has it and written
  back in its place by every save, however many there are and however large; it does not count against the 1024 rows the file holds of the rows
  this build reads and writes (an install that would write a 1025th row of its own is refused, since the next start would read the newest 1024 and keep the oldest as a row that does not act).
  A row this build can read keeps the keys it does not know until it is written anew, and gets them back if the row it replaced is put back.
  Dropping a row would let the first save of a session that could not read it erase the person's integration for good, and a later start that
  reads whole would judge the releases owed against rows that were gone. The rows are read whole for every site but the ones a kept row names, as
  long as every item left out was kept and names a site; a row that names no site (no origin, an id that gives none, or an origin that parses to
  none) may be anyone's and holds every site. A site with such a row is never released, an install refuses the id such a row holds, and a Delete
  of it names no library, lets go of no shared copy, keeps the files its integrations asked the IPFS node to keep, and forgets no integration principal it
  cannot tell from the row's: the wallet step forgets the site's own choices and leaves its integrations', the Delete is not reported as failed for
  it, and it does not write the site down as owed a release, since no start would make it. The Delete says so in the report (`orivon://report`)
  as one note, and nowhere in its question: the person is not offered a way to remove the kept row in this build.
- A record of `grants.json` this build cannot read is kept the same way, and only holds: nothing is granted by it, so the broker reads no record for
  its principal, but its site is never released, the files and wallet choices of the principal it names are never forgotten by a Delete, an
  install refuses the id it holds, and no second record is written for its principal. It counts against the 1024 records the file holds, the
  keys of a record this build can read come back with it if it is put back, and its site is read whole under the same rule as a site with a kept
  row. The bundle it says it runs from stays among the bundles records name, and an install or update that would pin other files for its site is
  refused. A site never runs on the fly an integration it names, and a Delete does not forget that integration's code grants.
- A record of the Account (specific) grants file this build cannot read is kept in place and grants nothing: it is never listed or found. A record that names a
  principal and a site goes with the grant it stands for: revoking it, a Delete of the site, Clear data, taking back the principal's grants and a changed
  declaration drop it with every readable record of that principal and site (a repeat, one past the limit), so none comes back at the next start, and a new
  grant for that principal and site replaces it. A record that names no principal or site is not dropped by any of them, since nothing says whose it is, and the
  log says how many are kept. The wallet's other files keep what they cannot read in place as well: an account of the keystore (its seal is copied, never
  opened or sealed again; a record of an account the person removes that this build cannot read stays, and the confirmation says so), the pins and flags of
  the keys held for installed Accounts, and the lines of the signing log. The pins and flag of an Account are forgotten when the person removes the Account,
  and otherwise only while nothing may be that Account: the origin is read whole, no row without a name stands at it, no record names it, and no copy of an
  unusable list of installed integrations or grants stands beside the file. The Account whose pins cannot be read is held to no key and is answered by none, so
  it fails closed, and the Integrations page says why.
- A kept widget starts over like the site's next visit, since it runs as the site and the site's data is what the Delete removes.
- The wait for the second press is longer for a site that has rows, and each tick starts it over.
- A kept extension keeps looking at the site it came from for new versions, as it did before; the site's data being gone does not
  stop that.

## Reversibility

- **Cost to reverse:** cheap. The default of each box is a line; removing the rows returns to a Delete that removes everything.
- **What would make us revisit:** a report that people tick nothing and later cannot find what stayed, which would point to ticked as
  the default or to a note on the list after the Delete.
