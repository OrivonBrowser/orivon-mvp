# Catalogue feeds

**Audience: anyone publishing a catalogue, or writing a client that reads one.** This page is the
format precise enough to implement without reading Orivon's code, and the rules by which Orivon
reads it. A catalogue is an integration of the type `catalogue`
([integrations.md](integrations.md)); its feed is the list of integrations it suggests.

The format is `orivon-catalogue/1`.

## What a catalogue is for

A site asks for a standard code that nothing in the browser provides, or a record names a type
that nothing gathers. The browser then offers the person the entries of their catalogues that
provide it: the sheet that follows an Allow, and the same sheet for a code alone (`ctx.catalogue.findOne`, which a Health card's 'Find one' calls). Any Web3site can publish
a catalogue. The browser ships one of its own, Orivon Featured, whose entries are
six of the apps of the new-tab page and are listed from memory, with no feed.

## The feed

One JSON file of at most 1 MiB:

```json
{
  "format": "orivon-catalogue/1",
  "name": "Explore",
  "entries": [
    {
      "address": "bitcoin-node.orivonstack.eth",
      "name": "Bitcoin node",
      "summary": "Reads the Bitcoin network over Esplora.",
      "provides": { "codes": ["BTC_NET_0_1"], "types": ["network-node"] }
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `format` | yes | Exactly `orivon-catalogue/1` |
| `name` | yes | 1 to 80 characters, counted as written (an emoji is one) |
| `entries` | yes | At most 2000 entries; a longer list refuses the whole feed |
| `entries[].address` | yes | The site that offers the integration, as a name under any top-level domain that is not reserved (`bitcoin-node.orivonstack.eth`) or `ipfs://<cid>`. `ipfs://<name>` and `https://<name>` are read as the name. A name is read by the one name rule alone (lower-case labels of letters, digits and inner hyphens that a URL parser reads back as the same host, two to nine of them (provisional, as is the rule that the top-level domain starts with a letter: a real name of more than nine labels, or a name resolver whose namespace starts with a digit, would settle them)); a name that no name resolver the person has on serves is kept in the file but is neither rated nor offered |
| `entries[].name` | yes | 1 to 80 characters, counted as written, one line |
| `entries[].summary` | no | At most 280 characters, counted as written, one line |
| `entries[].provides` | no | What the entry answers. Each list holds at most 16 values and is optional |
| `entries[].package` | no | The name of the package the entry offers, written as a package name is (`com.example.app`, [integrations.md](integrations.md)). A value that is not a package name is dropped, and the entry stays |

`provides` lists: `codes` (standard codes such as `BTC_NET_0_1`, matched by the rules of standard
codes, so an entry that provides `BTC_NET_0_2` serves a request for `BTC_NET_0_1` only where those
rules say so), `recordTypes` (`arw`, `magnet`), `namespaces` (`.sol`), and `types` (an
integration type such as `network-node`). A value of the wrong kind is dropped; an entry that
cannot be read is left out and the rest of the feed stays; a second entry at an address already
listed is left out.

`package` is how the page of a package that is not installed (`orivon://integrations/GUI/<name>`) lists what offers it: the entries whose `package` is that name, in the order of the person's catalogues, each with the
site's address and an Install button that asks the one install question. It is a claim of the catalogue and nothing more: once the site is added, the package is named by the site's own manifest, and when that name is not
the one asked for the page says so. An entry without the field is read as before.

**There is no field for payment.** A reader copies only the fields above, so a feed that carries
`sponsored`, `paid`, `rank` or `weight` carries nothing a match can see. For the same reason there
is no field for an icon: an entry names a site, and the icon an offered integration shows is the one
its own declaration names ([integrations.md](integrations.md), section The icon).

## How it is read

- **By content identifier only.** A catalogue row names its feed as `ipfs://<cid>`, the
  identifier of the file itself. An IPNS key, a web address and a name are refused, both when
  a site offers the catalogue and when the row is read, because each can be made to say something
  else tomorrow. What a person added is what they get, until they add something else.
- **Ahead of any need.** The file is fetched through the verifier, which checks every block
  against the identifier, a while after the browser starts and when the rows change. It is kept in
  the profile as `integrations/feeds/<cid>.json` and used for as long as a row declares that
  identifier; a row that declares another identifier is another file, fetched once. A file no row
  declares any more is deleted. A feed that could not be fetched is asked for again after ten
  minutes at the soonest, on a later read.
- **Kept as written.** A name or a summary is stored as the feed wrote it, with a line break or a tab
  read as a space and runs of white space shrunk, so a stored file reads back as the same feed. The file
  names the reader that kept it: a file an earlier reader kept is offered as it is until the feed is
  fetched again, since that reader left out the entries it could not read. A
  character that draws as nothing or as a blank is spelled `\u{...}` where a name is shown, and a
  long name is cut there with a cut mark.
- **Matched on this computer.** A need is answered from the files already held. Nothing is sent to
  any catalogue or to its publisher when a need arises, so a catalogue never learns what a person
  needed or which site asked.
- **Never in a private window.** A private window reads no feed and offers no candidate, because
  nothing found there could be added.

## How it is offered

Entries are taken catalogue by catalogue in the person's order, and in each feed's own order. Within one catalogue the entry with the higher Web3 Score level comes first,
an entry nobody rates after the rated, ties in the feed's order. A score never moves an entry
ahead of an earlier catalogue, and the order has no input a publisher can pay for. The sheet lists
at most five.

- An entry at a name is offered and rated only while a name resolver the person has on serves that name (`.eth` for one, any other
  top-level domain a resolver declares for another), checked when the need is matched, so adding a resolver brings its names' entries in and turning it off takes them out. A resolver
  serves a name when it is on and asked ahead of the built-in engine in the group the name router routes the name through: the group of the name's own top-level domain when the person has one, else
  the group of every other name. A resolver of every other name never serves a name whose own group has none on, and neither does one that is off, stopped or revoked, so a web address is offered
  only while a resolver the person put there serves it. No resolver serves a special-use name (`localhost`, `.test`, `.invalid`, which holds a developer's folder) or an address, whichever is on. An entry at a name nothing serves is left out before any score is asked for, so the provider is never asked about it. A row
  is checked again when it is chosen, so a resolver turned off since the sheet was drawn adds nothing.
- A row reads 'Add <name> to the browser', with 'from <catalogue> · Score L4' beneath and the
  shield beside it. The catalogue named is the row's name, which the person saw when they added
  it, never the name the feed gives itself.
- Continue opens the install question of the site at that name, which shows what it would be
  given. The catalogue's word decides nothing there.
- The score is read like any other (`web3-score-provider.md`): by the identifier of the site's
  content, in a bucket, as the site the entry names, so the lookup draws on that site's allowance and shares its
  answers with the site's own calls. At most twelve matches are looked up, and one that has not answered in 1.5
  seconds is listed unrated.
- An entry at `ipfs://<cid>` is read and matched but not offered in the sheet: adding a site reads
  its manifest at an https origin, which a content address does not have in this build.

## Neutrality

Sponsored placement is outside the browser: no field, no ranking input and no default belongs to
a catalogue. A catalogue is additive, so turning one on adds suggestions and never replaces what
answers a trust decision.
