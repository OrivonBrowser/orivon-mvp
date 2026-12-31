# Privacy notice

Notice version: 7

Orivon Browser keeps your browsing history on your computer. This page says what leaves it, why, and
what you can do about it. It is written for the person using the browser; the engineering list
behind it is [`outbound-requests.md`](outbound-requests.md), and an Italian version is
[`notice.it.md`](notice.it.md).

> **In five lines**
>
> - Telemetry is **your choice**: a window asks as you enter, with two equal buttons, and Settings has
>   a switch. Off means nothing is measured and nothing is sent.
> - It counts **time**: how long the browser is in use, and how long on Web3, Web2.5 and other
>   sites. It names a site only when the site is a public Web3 or Web2.5 one. For integration
>   packages you added through a Featured site, it also counts which are installed and on how many days each was used.
> - Its reports hold **no page addresses, no search text, no history, and your IP address is never written
>   to disk**. The one place searches are sent from is **Orivon Search**, our search engine: with telemetry on, that site
>   turns its own statistics on, and they hold the words searched there.
> - It goes to **our own server** (`telemetry.orivonstack.com`), run by us, with no analytics
>   company in between.
> - You can **see exactly what is sent**, **turn it off at any time**, and **delete what we hold**
>   with one button.

Bug reports are separate from telemetry: one leaves only when you write it and press Send. See
[Bug reports you send](#bug-reports-you-send).

## Who is responsible

The controller of the telemetry data and of the bug reports you send is Davide Martinico, a
natural person, the owner of the project. Write to privacy@orivonstack.com for anything in this notice.

## What telemetry sends

Two messages leave: when you turn telemetry on, when you start and when you quit the browser, about once a day in between, and once more at the start of a month to close the previous month's totals. A third, the packages report, leaves with them only when you have added an integration package through a site that Orivon lists as Featured. One more message leaves when you ask us to delete your data.
Settings > Privacy shows the literal text of each before and after it is sent.

| Field | Message | What it is |
|---|---|---|
| `schema` | all | The version of the message layout, a number |
| `installId` | usage report, site report, packages report, erase request | An identifier for this computer, 32 characters. It comes from the operating system's machine ID run through a one-way hash, so it cannot be turned back into the machine ID. It is the same for every profile of the browser on this computer, and for a build run from source and an installed one. It is made only after you turn telemetry on. The site report carries it too, so that reports a program forged can be told from yours |
| `stream` | usage report, site report, packages report | A random value made once for each browser profile. Two profiles open at the same time are each counted, and added up as one computer by the install ID, so they are not two people |
| `country` | usage report | The country of your computer's time zone, as a two-letter code such as `IT` or `US`, worked out on your computer from the time zone setting; `unknown` when the time zone names no country, such as `UTC`. It is the time zone's country, not proof of where you are, and it is never taken from your IP address |
| `flavour` | usage report | If you installed Orivon from an installer named for an app, which app (for example `freetube`); otherwise `null`. Nothing else about the installer is sent: not its file name, not where it came from |
| `version` | usage report, site report, packages report | The version of Orivon Browser |
| `period` | usage report, site report, packages report | The month, such as `2026-10`. The message is a total for the month so far, sent again with a larger total on later days |
| `activeSec` | usage report | Seconds in the month you were using the browser: the window focused and you active |
| `backgroundSec` | usage report | Seconds in the month the browser was running without you using it |
| `classes.web3` | usage report | Of the active seconds, those on Web3 sites (fully verified, no server that can change what you get) |
| `classes.web25` | usage report | Of the active seconds, those on Web2.5 sites (partly verified) |
| `classes.web2` | usage report | Of the active seconds, those on ordinary Web2 sites. A total only; no site is named |
| `sites` | site report | For each Web3 or Web2.5 site that has a public name, the active seconds in the month |
| `packages` | packages report | For each integration package you added through a site that Orivon lists as Featured, whether it is still installed and on how many days of the month it was used so far |

How `sites` is written. Each key is `web3:<name>` or `web25:<name>`, such as `web3:vitalik.eth`
or `web25:app.example.org`, and its value is a number of seconds. `<name>` is sent only when it is
public: a domain name, an ENS name, or a site the Web3 Score provider has judged at that name. A site that has
only a raw content identifier, an IPNS key, or a local or private network address, and no judged
name, is added to its class total and listed as `(unlisted)`. Whether a name is public is judged
by its form, not looked up: a Web2.5 site at an internal name under a public domain, such as
`intranet.example.com`, would be named. A page counts as a site whichever scheme its address has: an
ordinary web address, or the address of a scheme an integration serves (an `ipfs://` address, for example);
a page of a scheme no integration serves counts as one of the browser's own pages. A page of such a
scheme is shown at an address of Orivon's own, ending in `.orivon`, whose first label is the content
identifier or key you opened: that label is never a public name, so unless a Web3 Score provider has
judged the site it is listed `(unlisted)`. Ordinary Web2 sites are never
written down, even on your computer: they exist only inside the `classes.web2` total.

How `packages` is written. Each key is the name of a package, such as `org.example.tool`, and its value says `installed` (true or false) and `daysUsed`
(a number of days). Only a package you added when a page of an app in Orivon's own Featured row asked Orivon to add it, and you pressed Add on the window Orivon showed, is named: a package you
added any other way (by typing its address, with Add from a site, or one that comes with Orivon) is never named, nor kept for this. A package is used on a day (UTC) when one of its integrations
answered a call Orivon asked of it, or when its package page was opened; a day counts once however often that happens, and a package with no integration that is ever asked a call counts only by
its page. A package you remove stays in that month's report as not installed.

What stays out of the reports, said plainly. No page addresses, no paths, no search text, no page titles, no
bookmarks, no passwords, no file names, no list of the order or the times of your visits, no
advertising identifier. The site report does name public Web3 and Web2.5 sites and the seconds
spent on each over a month; it is the closest thing to browsing information we send. It is sent under your install ID, so
the sites you spend time on are linked to that ID for the month and the month after, and then
kept only as per-site totals with no ID, as the next section says.

A site you allow can get an id for this computer. While telemetry is on, a site that asks for it and that you allow (the row
"Recognise this computer on this site") can get an id for this computer on that site alone, made from your install ID with a one-way keyed
hash. It is different for every site, the same in every profile on this computer, and the site cannot work out your install ID from it. Our
server, which receives your install ID, can make the same id, to confirm that an id belongs to an install that sends usage statistics. With
telemetry off, no site gets one. Orivon Search (`search.orivon.eth`) is allowed this from the start, without asking you, but
gets an id only if you accepted this version of the notice. It uses it for one thing, to tell that you did, and neither keeps nor sends the id: the row
is under the key in the address bar when you are on that site, and switching it off there stops it.

**Orivon Search's own statistics.** Orivon Search is the search engine Orivon starts with for Web3, a site we publish. When it can tell that you accepted this version of
the notice, it turns its own usage statistics on without asking you a second time. It then sends our server for them (`search-api.orivonstack.com`), for each search made on it: the
words typed and a code made from them, the tab and the filters used, codes of the results shown, how long the search took and how much it downloaded; for each result opened, which one
and at what place; and that you came back to the results, or searched again. They go under a random number the site makes, replaced every 30 days, and never under
your install ID, so they are not joined to the reports above and **Delete my data** does not reach them. The server keeps the words only of a search that found nothing, and only when they
look like a name or are one to four plain words. A search made on any other engine is never sent to us. You can turn them off, or see their details, at the foot of any page of Orivon Search and in
its Settings, and your answer there always counts before this one. With telemetry off, or if you refused this part, the site asks you before it sends anything.

Sent when you turn telemetry on, when you start and when you quit the browser, about once a day in between, and at the start of a month once more to close the previous month's totals. Nothing is sent from a development build, from a private window, or
when `ORIVON_TELEMETRY=off` is set. Nothing is sent before you choose. The browser ignores
everything the server answers: the server cannot change settings or send commands.

## Why, and on what basis

**Purpose.** To measure how many people use Orivon actively and on which kinds of site they
spend time. We use it to decide what to build and to judge the project. We do not use it for
advertising, profiling or sale, and we give it to nobody.

**Legal basis.** Your consent: GDPR Article 6(1)(a). Reading the machine ID from your computer
and keeping an identifier on it also needs your consent under Article 5(3) of the ePrivacy
Directive, and the same answer gives it. When you press **Enter Orivon** on the first screen, a
window titled **Support us for free through telemetry** opens over the browser, with two buttons
of the same look and size, **Accept** and **Deny**. Neither is preselected, and you must press one
to enter; so your answer is a clear act, not a box left as it was found. The window is shown only
while you have not answered. You can
change your mind at any time with the switch in Settings; withdrawing is as easy as agreeing,
and nothing in the browser gets worse for it. If you answered no, nothing asks you again for six
months. If you agreed and this notice later changes, what it adds is not sent until you answer again: the next time Orivon starts, the same window
asks you, with a line saying what changed. If what is added is apart from the reports, as Orivon Search's statistics are, a no there refuses that alone, and
you are not asked about it again: what you had agreed to goes on as it was, before and after you answer, until you turn telemetry off in Settings. If the reports themselves
come to hold more than you agreed to, nothing at all is sent until you answer.

**Is an identifier personal data?** Yes, we treat it so. We cannot tell who you are from it, but
with it we can find your rows, which is why it is protected like personal data and why you can ask
us to delete them.

## What we keep, and for how long

- **Usage rows**, one per computer and profile and month, and one more for each day a report
  arrives: the last report of that day, so we can see how use changes from day to day. They show
  on which days the browser was used and for how long, not at what time of day and not on which
  site. 12 months, then only totals that cannot be traced to a computer remain (the number of
  active users per day and per month, the split by country and class).
- **Site reports**: a list of sites with seconds, with your install ID, kept for the month, then,
  one month after the month closes, folded into totals per site for all users together, and the
  individual reports deleted. Until then each row carries your install ID; afterwards no ID.
- **Packages reports**: a list of packages with whether each is installed and how many days of the month it was used, with your install ID, kept for the month, then, one month after the month
  closes, folded into totals per package for all users together, and the individual reports deleted. Until then each row carries your install ID; afterwards no ID. A package's counts are shown only
  when at least five installs stand behind them.
- **Reports that look forged**: site seconds that a usage report does not account for are not
  counted. An install ID found sending forged reports is deleted and refused for 12 months, then
  taken off the list. Our legitimate interest in accurate statistics, Article 6(1)(f), is the
  basis.
- **Your IP address and User-Agent**: not written to disk. The web front end that terminates the
  encrypted connection keeps no access log. Your address is held in memory only, to limit each
  address to 30 requests in 10 minutes, and is lost on restart.
- **Time of receipt**: only the UTC day is stored with a row, not the time.

## Who gets it, and where it goes

Nobody but us. There is no processor and no analytics company. The server is ours, at
`telemetry.orivonstack.com`, on a virtual server rented from OVH SAS in Strasbourg, France. Its
rows are in a database on that server. Telemetry data never leaves the EU (a bug report you send
can: see [Bug reports you send](#bug-reports-you-send)). If that changes this notice changes
first, and the version number above goes up, so your earlier consent stops counting until you
answer again. The server's source code is not published; this notice is the description of what it
stores and for how long.

## Your rights

- **See what is sent.** Settings > Privacy shows each message and a list of what has been sent.
- **Access** the rows we hold: write to privacy@orivonstack.com with the install ID shown in Settings.
- **Erase.** Press **Delete my data** in Settings: it asks the server to delete every usage row,
  every site report and every packages report for your install ID, turns telemetry off, and says whether it worked. You
  can also write to privacy@orivonstack.com with your install ID. Per-site totals already folded
  together for all users carry no ID, so yours cannot be found among them.
- **Withdraw consent** at any time in Settings.
- **Object, correct, restrict, move.** Write to privacy@orivonstack.com; the data is only counters, so
  correction and moving have little to act on, but we will answer.
- **Complain** to a data protection authority. In Italy that is the Garante per la protezione dei
  dati personali, `garanteprivacy.it`; you may choose the authority of the country where you
  live or work.

## Bug reports you send

A bug report is separate from telemetry. It leaves only when you write one and press **Send**,
with telemetry on or off, and pressing Send once sends that one report and nothing later. You open
the form with **Report a problem** in the menu, with the **Report** button on a tab that crashed,
or from the bar Orivon shows after it closed unexpectedly. The form shows the literal text of the
report before you send it, and a box for each part you can leave out.

| Field | What it is |
|---|---|
| `schema` | The version of the message layout, a number |
| `reportId` | A random identifier made with the report, shown in the form's preview and again after sending so you can refer to the report. It is not linked to the telemetry install ID or to anything else on your computer |
| `description` | What you wrote about the problem. When you tick **The AI agent's last task** (never ticked when the form opens, and only offered when the agent that comes with Orivon has run a task), it also holds, after your words and between two marked lines (`--- AI agent task, included by you ---` and `--- end of the AI agent task ---`), what you asked the agent in its latest task, what it answered, and each of its steps as the tokens it used and the calls it made (the code, the function and how each ended), at most 4 KB. It never holds what a tool answered or the words the agent wrote between steps. The form shows it in full before anything is sent. An AI agent you installed keeps its conversation in its own session, and Orivon never reads it. An integration may offer a few words about itself (**Details from** its name, never ticked when the form opens): when you tick its box, they are added after your words between two marked lines, at most 4 KB each; the integration wrote them, and the form shows them in full before anything is sent |
| `contact` | How to reach you, if you wrote it: an email address, or a name on GitHub or Matrix. Empty if you did not |
| `version` | The version of Orivon Browser |
| `crash.kind` | When the report is about a problem Orivon recorded: whether Orivon itself hit an error, a page or another part of Orivon stopped, or Orivon closed unexpectedly. The whole `crash` part is empty when you choose no recorded problem |
| `crash.at` | When that happened, to the second, in UTC |
| `crash.process` | Which part stopped, such as `main`, `tab` or `GPU` |
| `crash.reason` | The reason the system gave, such as `crashed` or `oom` (out of memory), or `display-lost` when your desktop's display server ended Orivon's window |
| `crash.exitCode` | The exit code of the process that stopped, a number |
| `crash.message` | The error message, if there was one |
| `crash.stack` | Where in Orivon's code the error happened (the call stack) |
| `diagnostics` | Technical details, sent when **Technical details** is ticked, as it is when the form opens. What it holds is listed below |
| `log` | The last lines Orivon wrote to its own log, at most 1,000, sent when **Recent log** is ticked, as it is when the form opens, except in a private window, where it starts unticked. A line can name a file Orivon was working with. An address written as `scheme://` in a line is cut to its scheme and the kind of its site (`https://••••.org/••••`, `ipfs://••••`, `file:///••••`), so no site name, path, query or fragment of a page is sent; this computer's own address, Orivon's own pages and the name a folder is served under while a developer has loaded it as an integration (`https://<folder name>-<eight digits>.unpacked.invalid`, which names a folder on this computer and no site you visited, and the id of the integration after it) keep their names. A line about a call to an installed integration that failed, or about a connection a tunnel integration would not open, names the integration and the call (or the kind of address asked for) and says how it ended, and for a folder a developer has loaded for testing it also carries the message the integration gave (cut to one line of 2,048 characters), which is the integration's own text: Orivon cuts an address in it as in any line and reads it for nothing else. For any other integration the line holds no text of the integration's, only Orivon's own words (the call ran past its deadline, the code was not provided), because the message of a name resolver or a tunnel can hold the name you looked up. A line about how long a page took to load says the stages of the load, when each began and ended, and who did each, only in words Orivon itself wrote (`installed` for anyone else): never what was opened. Each problem Orivon noticed is one line of it, and when you report a problem its line comes first |
| `page` | The address of the page that crashed, sent only if you tick **The crashed page's address**. Never offered for a private window |
| `dump.base64` | The crash dump, sent only if you tick **The crash dump**: a snapshot of the memory of the process that crashed, at most 5 MB. It can hold fragments of the pages that were open, including what you typed into them. Unlike the rest, the form cannot show its contents |
| `dump.bytes` | The size of the crash dump |

What `diagnostics` holds: the build of Orivon (its source revision and how it was installed), the
Electron, Chromium, Node.js and V8 versions, and how long Orivon had been running; the operating
system and its version, the processor type and count, the memory installed and free, the
language, and the desktop session (X11 or Wayland, and the desktop's name); the graphics card's
vendor and device numbers, its driver version, which graphics features are on, and whether WebGPU is off and why, as a fixed word such as `x11` or `software-only`; whether the setting that gives an X11 session WebGPU was on when Orivon started, and when Orivon last turned it off by itself and why (a fixed word such as `gpu-crash`); whether a website is asked before it gets WebGPU or blocked from it by default, and how many sites you allowed and how many you blocked (three values, never which sites); the size and
scaling of each screen; how much memory each kind of Orivon process uses; how many windows and
tabs are open, how many of them are set to a tunnel and which one (a count, never an address),
and whether the window is private; how long this start of Orivon took, step by step (whole milliseconds from the moment the system created the process to the first window, the first page and each of Orivon's own parts starting, under their fixed names, and whether it was the first start of a new profile); how many times Chromium's network service restarted, in how many of those the settings Orivon gives it were not back within five seconds, and how the latest one ended (two numbers and a fixed word such as `reapplied`); how many times Orivon's main process stopped answering for a second or more in this run, how many of those for five seconds or more, and the longest, in milliseconds (three numbers); for how many address schemes served by an installed integration your computer opens links with Orivon, however that came about (one number, never which scheme or program); whether your system's proxy settings are copied into Orivon's own sessions and, if not, a fixed word for why, with the kind of settings it read (words such as `gnome`, `manual` and `script`, never an address or an exception); your installed extensions (name, identifier,
version, on or off); for each of the eight apps holding the most network connections, how many it
holds and how many it may (numbers only, never the app's name or address); for each of the eight
metered groups used or refused most today (for now the groups that spend your AI model), who holds
the grant (a site, an installed integration or an extension), the group's name, how much it has used today,
the daily budget it holds, or the words "no limit" for an installed integration (the AI agent that comes with Orivon included) while you have set none, whether you set that budget or it is the default for that kind of holder, and how many of its calls were refused (numbers and the group's
public name, never the site or integration, and never what a call asked or answered); how many
times you set a daily budget this session, as a count for each kind of holder (a site, an installed
integration or an extension), never which one or what number; for the AI agent, whether you switched AI agents on, the short id the
agent's site gave it when one is in use, whether its panel is open, and how its work last ended (Stop or the switch, how many calls that cut off and how
many seconds ago), and how each question Orivon asked you about an agent's plan or one of its calls ended (you allowed it, refused it, or the call ended first), counted by the kind of call, never which call, what it carried or what the agent wrote; for the agent that comes with Orivon, whether its files are the ones Orivon was built with, how many conversations it keeps and how many bytes they take, and how its calls of the codes you allowed it and its plans ended, counted by code and by outcome (counts only); and whether the agent in use comes with Orivon or is one you installed; never what it was asked or answered, what a call carried or returned, and never what a conversation says; how many sessions sites opened through the browser's `LanguageModel`, how many times a site could not open one because you said no or the page had no click, and how many of their prompts were answered, were too long for the model, ran into the daily limit you set, failed or were stopped, with each of these counts given again for ordinary websites alone (counts only, never which site, which model or what was asked or answered); for each of the eight secure listeners
(`listenSecure`) failing the most handshakes, its port, whether it listens on this computer only or on the network, the subject and the
expiry date of the certificate the app serves, how many handshakes failed and the system's code for the last failure (the certificate's own
words, cut to one short line, never a key, a passphrase, the certificate itself or the app's name); the values of a few settings that change how Orivon behaves (theme, which picture the new tab page shows, Orivon's, none or your own, never the file, and how bright it is drawn, cookies,
Global Privacy Control, Do Not Track, HTTPS-only, the secure DNS mode, which DNS answers lookups now (Quad9, Cloudflare, the one your computer is set to or one Chromium picks), since how long and after how many failed tries, how many certificate roots your system trusts that Orivon's own list lacks, whether site addresses are looked up in Orivon behind a proxy your system sets, memory and energy saver, the WebGPU choice for X11,
start-up mode, spell checking, developer tools, whether integrations may be loaded from a folder on this computer, extension developer mode, update checks, automatic updates and whether GitHub may serve them, whether a site rated Level 4 has its high-risk requests shown in amber and whether it is connected to your wallet without a question,  whether every Web3 Score provider that is on is asked or only the first,
whether an earlier version's switch of the light clients was carried into the rows that took it over, opening `.eth.limo` addresses as `.eth` names, which tunnel is chosen, and whether everything goes through the tunnel), never an address or a folder; for each of the nodes
and tunnels Orivon shows a card for (Helios, the Ethereum light client, the IPFS node, the Swarm node, a tunnel in use), the word its card shows in the
Available networks list (`Running`, `Starting`, `Syncing`, `Asleep`, `Off` or `Not running`), whether that counts as working, still
starting, failed or none of these, and whether you switched the node on, never an address or a message; for each tunnel, a name (the one Orivon knows it by when it comes with Orivon, `proxy` for your own SOCKS5 address, `installed` for any other), whether it is on, its state in one fixed word, how many connections it carries and, while it is failing, how many in a row it did not carry, never the site it came from or an address; for each integration (a built-in or one a site added to Orivon), its type (for example catalogue or search), whether a Web3 Score provider judged it,
the level, which provider in your order gave the verdict shown (first, second and so on, never its name), what the integration is filed under (a bundle, a file, a declaration or a built-in row), and when the answer came, or the reason there is no verdict (not answered yet, no score,
no provider reached, no provider on, or nothing to file it under), naming the integration only when it is one every Orivon has built in, never the site that added it or its name; how many times Orivon asked you about a function it asks about each time, or a yes you gave before let the call through, ended each way, by the code and the group of the standard that defines it, for the sixteen asked about most and the rest together (you allowed it, a yes you gave before let it through, the mode you chose for an AI agent answered, or it was declined: counts only, never the site, the address or the folder, and the code and group of a standard an integration brought are counted together as one); how many of the hosts integrations run in (an integration's own, and one for each tunnel it was used on) have still to be told to let go of what they kept for a site you deleted or whose data you cleared, or to forget the identifier they were handed for a site you deleted, and how many retired spaces are owed to them one by one (two counts, never which integration, site, identifier or space); for each program an integration asked to run on this computer, the name its declaration gives it, how many run now and why the last start was refused, as a fixed word (never a path, an argument or a line it wrote); where the one-time rewrite of the records Orivon keeps of your installed apps stands when you update from an earlier version (not started, running, done, or not finished, how many times it was tried, one fixed word for why a try did not finish, how many files it rewrote, how many it left as they are because this version reads them in no form and how many it read in the earlier form in this run, and, for a try that stopped on records that fit no form, how many there were of each of four kinds (an app's record, a consent waiting, a record of an integration's files, one of its earlier files): counts only, never which app, address or folder); how many of the apps you installed follow the latest version their address's source found, how many are fixed to the content's own hash, and how many one report left out because it reads at most 256 of them (three counts, never which app, address or content); how many websites you allowed integrations to read pages from, how many sites you told Orivon to refuse every website for in this run (a count, never which), and for each website an integration read in this run, the integration's declaration id (never the address of the site that offered it), the website (its scheme, name and port), how many reads ended each way and how many bytes came, never an address past the website or a word of a page, and how many reads of the run took each road (straight to the website, through a proxy, through a tunnel, refused because of a proxy on your computer or network, or made to the address Orivon looked up), as counts with no website or address; how many times a site announced a folder to the IPFS network, stopped announcing it, made a name or pointed one at a folder, how each ended, whether you have set a relay to publish through, whether the IPFS node may ask your router for a port (its router permission is given or taken back), where the router stands on it (off, searching, mapped, none or not public), how the node was last started to be reached (through the port, by punching a hole, or neither) and why it was sent back from punching to listening, whether the IPFS node is off, starting, ready or failed, why as one fixed word (switched off, a test build, not installed, turned off, its port held by another, or another reason) and how many peers it counts, whether the IPFS node is being kept running because something is published, how many folders and names it holds, how many times the re-sending ended each way, whether the keys of your published sites are sealed on this computer, whether a key is still stored plain, whether you have a pinning service set (set, none, or unknown until its page has run) and how many times connecting it and forgetting it ended each way (`kept`, `forgotten`, a refused address, token or gateway, one not kept, or the kind of failure), as fixed words and whole counts, never a content id, a key, a name, the relay's address, the service's address or the token; for each of the last twenty loads of a name that finished, the kind of name it was (`.eth`, `ipfs:`, `ipns:`, `bzz:` or installed, never the name or the page), whether it loaded or failed, how long it took, and for each of its steps the part of the load it belongs to, what it ended as and how long it took, with who did it only when it is something every Orivon has built in, never a line a step said, and how many files the page asked for after its document, how many of them came, how many failed, how many bytes came and how long after the start the last one ended, as counts and never a file name or a path; and the last ten problems Orivon recorded (kind, time, process, reason,
exit code), without their messages or addresses; for each package that comes with Orivon and adds a section of its own, under the package's name, counts, switches and fixed words about its own work (today how many reads of logs on Ethereum and on Gnosis Chain ended each of a few fixed ways: answered, checked in pieces, refused for the range, or failed; for the servers of each of Ethereum's and Gnosis Chain's light clients, whether it was started on Orivon's servers or on ones you named (or has not started in this run), how many execution servers and whether a beacon server are yours, how many attempts at an execution server ended, how many of them failed (a read may take two, and a server a faster one outran counts as not answering in time) and a fixed word for how the last failure went (no answer in time, not reached, rate limited, a server error, a refusal by status, not JSON-RPC, a JSON-RPC error, or another way), never a server's address, key or words, and, for Ethereum (why `.eth` names do or do not open) and, the same way, for Gnosis Chain: the light client's state, a fixed word for why it last failed to start, how often it failed and how long it took to sync first; where the checkpoint it starts from came from, its age in hours and a fixed word for what is wrong with it or with the last fetch of one; whether this computer's clock was measured against the servers' and by how many seconds it is off; and, for each of Orivon's default execution, beacon and checkpoint servers, by its place in the shipped list, how many requests it answered, refused, left unanswered, could not be found by name or could not be reached (a server you set yourself is only said to be in use, and nothing is counted for it), and whether you had switched the light clients off in an earlier version and whether that switch was carried into the package's rows, in one of four fixed words (none, when no earlier switch was found; pending, when one was found and waits until the package has a row to switch off; carried; or refused, when one was found and the list of integrations would not switch the row off); for the IPFS node, how many reads of a block, of who provides a content id and of the signed record of a name it made for a site or an integration you allowed were started and how each ended (answered, refused, not found, over a limit, did not check out, the node did not answer in time or the read could not be made, or another way), how many copies of a folder a site keeps, which the site then opens as a page, were asked for and how each ended (made, the folder not kept by that site, refused, over a limit, no answer or failed), how many such copies this computer holds now and how many it let go of, counted by why (the site let the folder go, its data was deleted, you cleared the cache, a newer copy took its place, or the browser started), never a content id, a key, a name or the address of a copy, and whether the port it needs on this computer is held by its own page, held by another integration, or held by none of the integrations of Orivon (which does not say that no program outside Orivon holds it: Orivon cannot see one), as a fixed word, never the port or what holds it; and, for the Swarm node, the same word for its port, whether its key is kept or lives for the session, whether a plain key of an earlier version is left, how its calls for Gnosis Chain ended, counted by function and fixed outcome, how many transactions it tried to send were refused, by fixed reason (none is sent), and its best batch's state in a fixed word, how each feed it made or updated ended, which node publishes (the one Orivon runs or one you named), how the last check of a node you named ended, and how each check of a node, each upload (and each one through the node you named), each reading of uploaded files back and each check of the files before publishing ended, as fixed words and whole counts), never an address, a name, a topic, a reference, a token, a block or anything a site asked; for each integration that says something about itself, its name and what it stated: counts, switches and single words the integration chose (the AI models integration states, for each connection you added, the kind of service, whether you pay by plan, by request or not at all, its state, how many models it lists, how many of its calls ended each way with the tokens they used, whether a model you chose is still listed and how much signed thinking is held for it, and whether calls that cost money are allowed and keys are kept, never a name, an address or a key; the Claude Code integration states how the program's sign-in read as a fixed word, its version and your plan, how many sessions are open, whether calls that cost money are allowed, and counts of its calls, tokens, endings, efforts, retries and refused sessions, never a folder, an account or what was said); and the problems Orivon noticed since it started
that are not crashes, up to 30 (a node that did not start, files of a site that could not be
checked): for each, the part of Orivon it concerns, the words Orivon showed you, a short reason
code such as `exit-1` or `ERR_NAME_NOT_RESOLVED`, when it first and last happened, and how many
times, and, if you chose one in the form, which of them the report is about. What else a problem
said, such as an error's text, is not in this part: it is one line of the log, which has its own
box. In every part of a report, the path of your home folder is replaced by `~`.

**Why, and on what basis.** To find and fix the problem you report. Your consent, GDPR Article
6(1)(a): you write the report, see what it holds, and press Send; without that nothing leaves.

**Who reads it.** The maintainers. To find the cause, they may give a report to an AI coding
assistant, today Claude, made by Anthropic PBC in the United States, which then processes it on
our behalf. That is a transfer outside the EU; the form says so next to the Send button, and
pressing Send is your explicit agreement to it (GDPR Article 49(1)(a)). The risk is the one of
any transfer to the United States: its authorities may have access to data held there, under
rules that differ from the EU's. Nobody else receives a report.

**What we keep, and for how long.** The report as sent, on the same server as telemetry, 90 days
from the day it arrives, then deleted with its crash dump. Only the UTC day is stored with it. Your
IP address is not written to disk; it is held in memory only, to limit each address to 6 reports
an hour. The browser reads nothing of the server's answer except whether the report arrived.

**Your rights.** The form lists the reports you sent, each with **Delete from server**, which
deletes it and its crash dump at once. You can also write to privacy@orivonstack.com with the
report ID, for access, deletion or anything else; the rights and the complaint route in
[Your rights](#your-rights) apply to reports too.

**What stays on your computer.** So that a report can say what went wrong, Orivon keeps, in its
own profile folder: its log of this run and of the previous one, a record of the last 30
problems (from the last 30 days), and up to 10 crash dumps from the last 30 days. The record of
a crashed page holds its address, or only its site while History is off; clearing history takes
those addresses out. The
other problems it noticed since it started, which are not crashes, are held in memory and are gone
when it quits. The log names the site, never the full address, of a page that failed to load or stopped
responding, also while history is off; in a private window it names no site. None of it leaves unless you send a report
that includes it. A private window's records go when it closes.
Orivon also writes a CPU profile of its start, which lists the names of the functions it ran and
the paths of its own program files (the path of your home folder among them), only when you start
it with the environment variable `ORIVON_STARTUP_PROFILE` naming a file, and only to that file: it
is never part of a report, and it is not sent anywhere.

## Everything else the browser sends by itself

Telemetry, and the bug reports you choose to send, are the only things that reach a server of
ours. The browser also makes requests of its own to other servers, which we do not operate and
from which we receive nothing. Each one below is in [`outbound-requests.md`](outbound-requests.md) with the file that makes it.

| What | To whom | Why, and the basis | You can |
|---|---|---|---|
| Check for a new release | `api.github.com`, and the servers that prove and serve `latest.orivonstack.eth` (the Ethereum servers and IPFS below) | To tell you an update exists and to fetch it. Our legitimate interest, Article 6(1)(f), in keeping the browser current and safe; on by default, and it sends nothing about you but the request itself. GitHub and the servers or peers that send the file see your network address | Switch it off |
| Download a new version | `latest.orivonstack.eth` (IPFS peers or gateways), or `github.com` once you allow it | To update the browser by itself, installed only when signed by Orivon's key. The same basis; the package downloads in the background. GitHub and IPFS peers see your network address | Settings > About, "Update Orivon automatically" |
| Ask for a fresh Ethereum checkpoint | `ethereum-beacon-api.publicnode.com`, `lodestar-mainnet.chainsafe.io`, `mainnet-checkpoint-sync.stakely.io`, and the beacon server you name in Settings > Web3, if you name one | To start the light client when the checkpoint it came with and the one it stored are both over 14 days old, or when the beacon server will not start the light client from the one in use, so a `.eth` name can be verified. Needed for the feature you asked for when you open a `.eth` or `ipfs://` address; after a failure it is tried again after a wait, or when you ask for the page again (at most once every 10 seconds), and only in those two cases. Our legitimate interest, Article 6(1)(f), in the feature working. The servers see that a request was made from your address, and no name or site | Switch the light client off in Settings > Web3 (then no `.eth` name loads) |
| Follow Ethereum and prove `.eth` names | `eth.rpc.blxrbdn.com`, `ethereum-rpc.publicnode.com`, `api.zan.top`, `ethereum-json-rpc.stakely.io`, for the history of a `.og` name `public-eth.nownodes.io` and `eth.api.pocket.network`, and `ethereum-beacon-api.publicnode.com` (`lodestar-mainnet.chainsafe.io` when a request to that one fails); if you choose Your own servers in Settings > Web3, the servers you name instead | To verify a name instead of trusting a server. Needed for the feature you asked for when you open a `.eth` or `ipfs://` address; two minutes after launch it also renews a checkpoint more than a week old (our legitimate interest, Article 6(1)(f), in the feature working). Every RPC asked sees which `.eth` or `.og` name you open, or a site you allowed looks up, and more than one may be asked for the same name, and, when a site you allowed asks for the price of ether or bitcoin, or you open the wallet, that someone read Chainlink's price feed of that coin. When you open the wallet, the RPC also sees the balance of each of your main Ethereum addresses being asked for. The addresses you type are kept in your settings file on this computer, and Orivon shows and records them with any key hidden: never in a report or a log, and a private window held to a tunnel uses Orivon's servers and copies none | Switch the light client off in Settings > Web3 (then no `.eth` name loads), or choose Orivon's servers there |
| Send a transaction a site signed | One of the Ethereum servers above, once: the first that answered in the last minute, else the first on your list; never a second one for the same transaction | To send the transaction you asked a site to send, after you let that site send transactions. Performing what you asked, Article 6(1)(b). The server sees the transaction, which includes the address it comes from, your address as a connection and the time, before the network does; it is not told which site asked. A transaction is public once it is mined. A site in a tunnel's profile sends through that tunnel | Do not let a site send transactions, or switch the light client off in Settings > Web3 |
| Fetch the content of an `ipfs://` address or a `.eth` site, and look up `ipns://` keys and DNSLink names | `ipfs.orbitor.dev`, `ipfs.filebase.io`, `trustless-gateway.link`, `name.web3.storage`, `cloudflare-dns.com`, `dns.google`, and for some names a server that the name's own record chooses | To open the address you asked for. Performing what you asked, Article 6(1)(b). The server sees which content you open. Every block is checked against its hash. With the IPFS node as the source, the node on this computer asks the servers that gave a site's earlier blocks first for its later ones, so such a server learns which blocks of the site you read and when; and, with the lookup service switch on, it connects to `delegated-ipfs.dev` and `cid.contact` as soon as it starts, before anything is looked up, sending no content identifier and no name | Not opening such addresses |
| Load a `.eth` site from the web server its owner named | The server named by the name's `content.https` record, or by its `content.http` record when you turned the HTTP row on | To open the site you asked for, from the place its owner published it. Performing what you asked, Article 6(1)(b). The server sees which files you open, your address and the time, as any website you visit does, and for `content.http` so does anyone on the connection. Orivon sends it none of your cookies and none of your page's headers | Set the `https` or `http` row to Off, or to Ask, in Settings under Web3, Load sites from |
| Fetch the content of a `bzz://` address, of a `.eth` site on Swarm, or of what a site reads from Swarm | Swarm peers, through the Swarm node Orivon runs on this computer; never a public gateway | To open the address you asked for, or to let a site you opened read the Swarm content it names. Performing what you asked, Article 6(1)(b). The peers see your address and the reference of the content you ask for, which names the site or the content. Every chunk is checked against its address | Switch the Swarm node off in Settings under Web3, or do not open such addresses |
| Fetch the content of an address or a `.eth` site from a source an integration you installed added | The one server that integration named as its IPFS or Swarm source | To open the address you asked for through a source you chose to add. Performing what you asked, Article 6(1)(b). The server sees the identifier of each block of the content you open, your address and the time. Every block is checked against its hash, so it can fail to answer but cannot change what you see | Set its row to Off or Ask in Settings under Web3, Load sites from, or remove the integration |
| Fetch the content of an address or a `.eth` site through a source an integration you installed runs as a page | That source, a page of the integration you added, which reaches the network over its own connection | To open the address you asked for through a source you chose to add. Performing what you asked, Article 6(1)(b). The source sees the identifier of the record (a transaction, an info-hash, a content identifier), every file the page asks for and the time; what it passes on, and to whom, is the source's own doing, which Orivon does not see. Orivon checks that what the source says it loaded is what the record names, and tells you in the site's information when it cannot check the rest. In a profile that uses a tunnel, such a source is asked only while the whole browser is on that tunnel | Set its row to Off or Ask in Settings under Web3, Load sites from, or remove the integration |
| Read the Bitcoin chain for a site you allowed or for your wallet, and send a transaction a site signed | `mempool.space`, and `blockstream.info` when the first cannot answer a read. A transaction you send goes to `mempool.space` once | To answer the Bitcoin balances, history and fees a site asks for, to show the Bitcoin balance in the wallet when you open it, and to send what a site signed. These servers learn the addresses and transactions asked about, and so the balance and history of those addresses; they do not learn the site's name. Performing what you asked, Article 6(1)(b), and only for a site you allowed or when you open the wallet. They are reached through your tunnel when the whole browser is on it and "Use tunnel to run network nodes" is on | Do not allow a site the Bitcoin network, switch off the Bitcoin row under Nodes in Integrations, or put a node of your own before it |
| Price a payment that may go through THORChain, and follow it once you pay | `thornode.ninerealms.com` (Nine Realms) and `gateway.liquify.com` (Liquify) | To show what a swap through THORChain would cost when a payment is planned, and to carry it out and follow it once you pay. Both servers are asked for the addresses a swap is paid to, which carries nothing of your payment: a swap is paid only to an address both name. The quote and the follow-up go to Nine Realms, and to Liquify only when Nine Realms cannot answer. The server that gets them learns the pair and amount of every quote asked, including routes you never pick, and, once you have paid, the destination address, the memo and the transaction id of the deposit; it does not learn the site's name. Performing what you asked, Article 6(1)(b), and only for a payment you started. It is reached by the route you chose for the whole browser, so the servers see your tunnel's exit while the whole browser is on one | Do not pay through THORChain, or switch off the THORNode row under Nodes in Integrations |
| Price a Lightning payment made from your Bitcoin, and carry it out once you pay | `api.boltz.exchange` | To show what paying a Lightning invoice from Bitcoin would cost when a payment is planned, and to carry it out and follow it once you pay. The server learns the fees and limits every quote asked reads, including for routes you never pick, and, once you have paid, the invoice (so who is paid and how much), the key a refund will be signed with and the address your coins are locked at; it does not learn the site's name. Performing what you asked, Article 6(1)(b), and only for a payment you started. It is reached on the route you chose for the whole browser, through your tunnel when the whole browser is on one | Do not pay a Lightning invoice, or switch off or remove the Boltz row under Nodes in Integrations |
| Fetch the list of a catalogue you added, and look up the entries a sheet offers | The servers of the IPFS row above for the list, and the Web3 Score provider and the name lookups above for the entries a sheet considers | To keep the suggestions of a catalogue you added ready, so that nothing is asked of its publisher when a site needs something. Needed for the feature you asked for; our legitimate interest, Article 6(1)(f), in the suggestions being ready and ranked by their Web3 Score. The servers see the hash of the list file, which names the catalogue, and, when a sheet is shown, the names of the entries it may list; never the site that asked or what it asked for. Every block is checked against its hash. Never in a private window | Remove the catalogue you added; with none added nothing is fetched |
| Ask a name resolver you installed about a name you open | The name resolver you installed, which runs on this computer, and the servers it asks through the other services it is allowed to use (the Ethereum, IPFS and name servers above) | To open a name in the namespace that resolver serves, such as a `.sol` name. Performing what you asked, Article 6(1)(b). The resolver sees every name of its namespace you open or a site asks about, and what it asks of other servers is seen by them as above. What it answers is shown as not proven. A page can tell, by timing, whether you opened a name of that namespace lately | Turn the resolver off or remove it in Integrations |
| Ask og.limo where the site of a `.og` name is | `og.limo` | To open a `.og` name that og.limo publishes a site for and that has no site on Ethereum that Orivon could open. Performing what you asked, Article 6(1)(b). It is asked only about names held by one of the two `.og` wrappers, only after the Ethereum lookup found nothing, and never from a tunnel's tab. It learns the name and your address, and its answer is shown as not proven | Turn `OG.LIMO websites` off in Integrations |
| Check an installed app for a new version while its tab is open | The same servers, every 5 minutes | To tell you when an app you installed has a new version. Our legitimate interest, Article 6(1)(f), in keeping apps current and safe; it repeats the lookups of the row above | Close the app's tab |
| Ask the Web3 Score providers about the page you are on, an integration you installed or one listed in Integrations, or the contract an operation you are asked to confirm calls | Each provider you have on in Integrations, under Scores (by default one chosen by Orivon, at an ENS name) | To show a trust level in the site shield, how well an installed integration is connected where its prompt or page shows it, and the verdict on each integration listed in Integrations, and the level of the contract in the confirmation of a signature or a payment, and of each contract a leg of a composed payment route names, before the payment sheet is drawn and whichever route is picked. Legitimate interest, Article 6(1)(f); on by default. Each provider learns a bucket, 1 of 16 or 256, that the page's content identifier (or, for an integration, the identifier of the content it was installed from, or, for an operation, the contract's account) falls in, never the identifier, the address or the account. A provider that knows few sites can guess which one a bucket means | Turn a provider off in Integrations, under Scores |
| Ask a language model you connected for a site or an integration you allowed | The service you added as a connection, at the address you gave (for a ChatGPT plan you signed in to, `auth.openai.com` and `chatgpt.com`); or a server on this computer or on your home network, at the address you gave | To answer what the site or the integration asked, through a model you chose to connect. Performing what you asked, Article 6(1)(b). The service sees the conversation the site or the integration sent (its instructions, messages, tools and images), the model's name and your key, and your address and the time; it does not see which site asked. It is asked only when something asks for a language model and your order reaches that connection; a call never moves from a model you pay for by plan to one you pay for by request unless you turned that on, with one exception: when the plan cannot be asked at all (the Claude Code integration has crashed or been set aside, the call serves a website on a tunnel, or Claude Code has never listed its models), a connection you pay for by request can answer | Remove the connection or switch it off on the AI models page, or switch the AI models row off in Integrations |
| Ask the Claude Code you connected for a site or an integration you allowed | Nothing of Orivon's own: Orivon starts the Claude Code program you installed and signed in on this computer, and that program contacts Anthropic itself, with your own login, under your plan | To answer what the site or the integration asked, through a plan you chose to connect. Performing what you asked, Article 6(1)(b). The program receives the conversation the site or the integration sent (its instructions, messages and tools), and sends it to Anthropic; Orivon does not see that request or its route, and does not tunnel it. Orivon never reads or keeps the program's credentials, and starts it only with the settings it needs and a short list of your environment's variables. It keeps no record of a call beyond the counts a bug report states | Remove Claude Code, or switch its row off in Integrations |
| Read a web page for a website you opened or an integration you installed | The website at the address the website you opened or the integration asked for, and the websites its redirects lead to (at most five), each one you were asked about | To give the website you opened, or the integration, the text of a page it needs, such as an assistant you asked a question that depends on a page. Performing what you asked, Article 6(1)(b), and only after you allowed it to read web pages and said Allow to that website for it: the question shows the address in full. What the website you opened or the integration reads, it can send out in the addresses it asks for. The website sees the address asked for (the website, the path and the query), your network address (the tunnel's exit while the whole browser is on a tunnel) and the time; it sees no cookie of yours, nothing you are signed in to and nothing of the caller. The caller sees the page as text, up to 2 MiB read and 100,000 characters kept. An address that is not https, that names this computer, a home or office network or any address Orivon refuses to connect an app to, or that a name leads to, is refused before a request is made, and so is a redirect to one; a read through a proxy on your computer or network is refused too, unless "Look up site addresses in Orivon, not in your proxy" is on, when Orivon looks the name up itself, through the proxy and with your Secure DNS provider, checks the address, and asks the proxy to connect to that address and never for the name. If the website you opened is not a Web3site, the question says so in stronger words, that its code is whatever its server sends, and asks you to press twice. An extension is never offered this | Say no when asked, take the website's use away in its information, switch the integration off or remove it in Integrations, or clear the website's data in Settings, which forgets your answer |
| Announce a folder a site kept on this computer, and give it a name | The peers of the public IPFS network that the IPFS node on this computer reaches, your own router (to open one port), and the relay you set on the IPFS package's page under Relay for publishing your sites, if you set one | To make a folder you chose to publish reachable by anyone who has its address. Performing what you asked, Article 6(1)(b), and only after the folder passed the check for secrets, photo positions and source maps and you pressed Publish on a sheet that names the site and the folder and says it cannot be taken back; with neither the router's port nor a relay as a way to be reached, nothing is announced. Before the node announces, Orivon asks your router, on your local network, to forward one port to this computer (UPnP and NAT-PMP), and removes it when nothing is published and when Orivon quits; the sheet you press Publish on says that visitors and the network will see this computer's public internet address. What leaves is the folder's content identifier, which says this computer holds it and how to reach it (at this computer's address, or through your relay), and, when the site names the folder, a signed record that points a name at it. Both are sent again while the node runs, the first every 12 hours and the name every 4. The peers, and the relay if you set one, see your network address (the tunnel's exit while the node follows a tunnel); visitors dial this computer at its public address when the router's port is the way. Every site you publish from this browser is announced under one node identity, so they can be linked to each other, and a relay you set sees the traffic of every visitor who comes through it. To stay reachable the IPFS node keeps running in the background while a site is published, also with no tab open, and starts when Orivon starts if it held something the last time; that costs about 180 MiB received in a day for one site, mostly the hourly refresh of its routing table. A private window holds nothing. Copies other people fetch stay with them | Press Not now, take back the IPFS node's router permission on the IPFS package's page and clear the relay there, turn off Keep published sites announced on that page (it stops the announcing, the re-sending and the background running, and forgets nothing), or stop announcing the folder from the site that announced it |
| Keep findable a name a site read | The peers of the public IPFS network that the IPFS node on this computer reaches, and the relay you set in Settings > Web3, if you set one | To keep a name a site read from vanishing about two days after the computer that published it went off. Our legitimate interest, Article 6(1)(f), in the sites you use staying reachable. What leaves is the signed record of the name, exactly as the name's key signed it and as Orivon checked it, put again every 12 hours while the node runs and the record is valid, for at most eight names of one site and twenty-four in all; Orivon signs nothing of its own. The peers see your network address and that this computer holds a record of that name. Only a node that keeps records somebody else signed does it, and never for a read through a tunnel whose sites the node may not serve | Turn off Keep the names pages read findable on the IPFS package page (Integrations), which lets go of every name at once |
| Read, for a site you allowed, a block, who holds a content, or the record of a name | The IPFS node on this computer, and through it the peers of the public IPFS network | To answer a site you allowed to read through IPFS, which asked for one block of content, for the peers that hold a content, or for the signed record of a name. Performing what you asked, Article 6(1)(b). The peers the node asks see which content identifier or name was asked for, and your network address; never the site that asked. Every block is checked against its hash and every record against its name's signature. A lookup of who holds a content runs for one site at a time and for at most 30 seconds | Do not allow the site to read through IPFS, or choose public gateways in Settings > Web3, which these reads never use |
| Check which integrations Orivon has turned off | The servers that prove and serve a `.eth` name (the Ethereum and IPFS servers above) | To stop an integration that was found to be harmful from running in your browser. Our legitimate interest, Article 6(1)(f), in keeping you safe; on by default. It asks for one file that is the same for everyone, once a day, and sends nothing about you or the sites you visit. A private window asks for nothing | Switch the light client off in Settings > Web3 (then the list the browser came with stays in force) |
| Fetch the block lists of the Web3 Score providers | Each provider you have on in Integrations, under Scores (by default one chosen by Orivon, at an ENS name) | To cancel the trackers, ads and known-bad scripts a provider lists when a page asks for them. Legitimate interest, Article 6(1)(f); on by default for a provider that publishes a list. The file is the same for everyone and is matched on your computer, so the request names no page and no site; the provider sees your address and that your browser keeps its list. Asked after the browser starts and then about once a day | Turn "Use its block list" off on the provider's row in Integrations, under Scores, or turn the provider off |
| Look up the address of each site you open | Quad9 (`dns.quad9.net`) by default, or the provider you pick in Settings > Privacy | So the network you are on cannot see or change the lookups. Legitimate interest, Article 6(1)(f), in the connection being private and intact; on by default. Quad9 learns the name of every site you open, never the page, and has its own privacy policy. If Quad9 cannot be reached, the lookup goes to this computer's own DNS. A site you send through a tunnel is looked up at the tunnel's far end instead | Choose Off or another provider in Settings > Privacy |
| Fetch a page's icon | The site's own host, or a host the site names | To draw the tab icon. Performing what you asked, Article 6(1)(b); the same host that served the page | Not possible |
| Check Web Store extensions for updates | `update.googleapis.com` | To keep extensions you installed current and safe. Legitimate interest, Article 6(1)(f), and only if you installed one. It sends their identifiers, the Chromium version, your operating system, and two random identifiers. Never in a private window | Remove the extension |
| An extension's own downloads, such as filter lists | The hosts that extension names | Decided by the extension you installed | Settings of the extension, or remove it |
| Download a spell-check dictionary, once per language | Chromium's dictionary host | To check your spelling. Performing what you asked, Article 6(1)(b), and Settings says so | Switch spell checking off |

Search suggestions as you type send nothing until you switch them on in Settings (your typed
text goes to your search engine; never in a private window). Checking a site against a second
source sends nothing until you switch it on for that site: Orivon then reads each file of the page
again from the next source in your order that is On, never one set to Ask, so that source learns
which site you opened. Opening the wallet sends your first 20 addresses per chain to your Bitcoin and Ethereum nodes, through your route. A payment sheet sends fewer: the one
address a payment would be paid from, for its Ether and once for each token Orivon names (USDC, USDT, DAI and WETH), and, for Bitcoin, that address, its change address and the
addresses kept for refunds; a payment's reads are made for the site that asked and leave by that site's route. The same sheet asks your Ethereum node what the network fee is; when a way to
pay ends in a plain transfer of Ether, what code is at the address the site asks to be paid at (the payee's address alone); and, when the site accepts a token or Ether that a swap on Uniswap
could pay it with, what that swap would cost, which names the two tokens and the amount the site asks for. No one of these requests carries the paying address together with the payee or
the amount, and the gas of the payment itself is never estimated before you press Pay; but they leave in one burst, and the node that answers them (one server, with the built-in light client)
can put them together: this address, looking at a payment of that amount to that site. Addresses kept separate for a site are not sent. Ethereum test networks (Sepolia and Hoodi) in the wallet send nothing until you
switch them on in Settings, Developer; Orivon then reads those networks from their own public servers,
which see the accounts your wallet reads and the transactions you send on them, and nothing about the sites you visit. The Do Not Track
and Global Privacy Control signals send no data of their own; Global Privacy Control is on by default.

The Windows setup program, `Orivon-Setup.exe`, is not the browser: while you run it, it asks `latest.orivon.eth.limo`,
`github.com` and `orivonstack.com` for the newest version and downloads it, sending nothing but the request itself. It
keeps a log on your computer, in your temporary folder, and sends it nowhere.

We do not control what those servers do with the connection. They see your IP address, as any
server you connect to does, and they have their own privacy policies.

## Do Not Track and Global Privacy Control

Orivon Browser does not track you across sites and runs no advertising. **Global Privacy
Control** is on unless you turn it off in Settings: every site you visit gets `Sec-GPC: 1` on its
requests and reads `navigator.globalPrivacyControl` as `true`, which asks it not to sell or share
your data. **Do Not Track** is off unless you turn it on; then the browser adds `DNT: 1`. Orivon's own
telemetry does not look at those signals: it follows the telemetry choice you make in the
browser, which is stricter, because it is always your explicit answer.

## Changes

When a telemetry message changes, or something is added, the notice version at the top goes up and you are asked again. If a message
comes to hold more, a consent given under an earlier version stops counting: nothing is sent until you answer. If what is added is
apart from the messages, your earlier consent goes on for them, and only what was added waits for your answer. A bug report is not under that consent: you give it for each report, with
the whole report in front of you, so a change to what a report holds is written here and shown
in the form, without the version going up.
