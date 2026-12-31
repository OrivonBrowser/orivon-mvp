# Informativa sulla privacy

Versione dell'informativa: 7

Orivon Browser tiene la cronologia della tua navigazione sul tuo computer. Questa pagina dice che cosa ne esce,
perché, e che cosa puoi fare. È scritta per chi usa il browser; l'elenco tecnico che la sostiene
è [`outbound-requests.md`](outbound-requests.md) (in inglese), e la versione in inglese di questa
informativa è [`notice.md`](notice.md), che è il testo di riferimento se le due differiscono.

> **In cinque righe**
>
> - La telemetria è **una tua scelta**: all'ingresso una finestra chiede con due pulsanti uguali, e le
>   Impostazioni hanno un interruttore. Se è spenta, non si misura e non si invia nulla.
> - Conta il **tempo**: per quanto usi il browser, e per quanto su siti Web3, Web2.5 e altri. Nomina
>   un sito solo se è un sito Web3 o Web2.5 con un nome pubblico. Per i pacchetti di integrazioni aggiunti
>   tramite un sito Featured, conta anche quali sono installati e in quanti giorni ciascuno è stato usato.
> - **I suoi rapporti non contengono indirizzi di pagine, testi cercati o cronologia, e il tuo indirizzo IP non viene
>   mai scritto su disco.** L'unico posto da cui partono delle ricerche è **Orivon Search**, il nostro motore di ricerca: con la
>   telemetria attiva, quel sito accende le proprie statistiche, che contengono le parole cercate lì.
> - Va al **nostro server** (`telemetry.orivonstack.com`), gestito da noi, senza società di analisi
>   di mezzo.
> - Puoi **vedere esattamente che cosa viene inviato**, **spegnerla quando vuoi** e **cancellare
>   ciò che conserviamo** con un pulsante.

Le segnalazioni di problemi sono separate dalla telemetria: una parte solo quando la scrivi e
premi Invia. Vedi [Le segnalazioni di problemi che invii](#le-segnalazioni-di-problemi-che-invii).

## Chi è responsabile

Il titolare del trattamento dei dati di telemetria e delle segnalazioni di problemi che invii è Davide Martinico, una persona fisica, il
proprietario del progetto. Per qualsiasi cosa in questa informativa scrivi a
privacy@orivonstack.com.

## Cosa invia la telemetria

Partono due messaggi: quando attivi la telemetria, quando apri e quando chiudi il browser, circa
una volta al giorno nel frattempo, e una volta in più all'inizio del mese per chiudere i totali del mese
precedente. Un terzo, il rapporto sui pacchetti, parte insieme a loro solo se hai aggiunto un pacchetto di integrazioni
tramite un sito che Orivon elenca tra i Featured. Un altro messaggio parte quando chiedi di cancellare i tuoi dati. In Impostazioni > Privacy vedi il testo esatto di ciascuno, prima e dopo
l'invio.

| Campo | Messaggio | Che cos'è |
|---|---|---|
| `schema` | tutti | La versione del formato del messaggio, un numero |
| `installId` | rapporto d'uso, rapporto sui siti, rapporto sui pacchetti, richiesta di cancellazione | Un identificativo di questo computer, di 32 caratteri. Deriva dall'ID macchina del sistema operativo passato in una funzione di hash a senso unico, quindi non si può risalire all'ID macchina. È lo stesso per tutti i profili del browser su questo computer, e per una versione avviata dai sorgenti e una installata. Viene creato solo dopo che attivi la telemetria. Lo porta anche il rapporto sui siti, così i rapporti falsificati da un programma si distinguono dai tuoi |
| `stream` | rapporto d'uso, rapporto sui siti, rapporto sui pacchetti | Un valore casuale creato una volta per ogni profilo del browser. Due profili aperti insieme vengono contati entrambi e sommati come un solo computer grazie all'ID di installazione, quindi non sono due persone |
| `country` | rapporto d'uso | Il paese del fuso orario del tuo computer, come codice di due lettere quale `IT` o `US`, ricavato sul tuo computer dall'impostazione del fuso orario; `unknown` quando il fuso orario non indica un paese, come `UTC`. È il paese del fuso orario, non la prova di dove ti trovi, e non viene mai preso dal tuo indirizzo IP |
| `flavour` | rapporto d'uso | Se hai installato Orivon da un installatore con il nome di un'app, quale app (per esempio `freetube`); altrimenti `null`. Non si invia nient'altro sull'installatore: né il nome del file, né da dove proviene |
| `version` | rapporto d'uso, rapporto sui siti, rapporto sui pacchetti | La versione di Orivon Browser |
| `period` | rapporto d'uso, rapporto sui siti, rapporto sui pacchetti | Il mese, per esempio `2026-10`. Il messaggio è un totale del mese finora, inviato di nuovo con un totale più grande nei giorni seguenti |
| `activeSec` | rapporto d'uso | Secondi del mese in cui usavi il browser: finestra in primo piano e tu attivo |
| `backgroundSec` | rapporto d'uso | Secondi del mese in cui il browser era in esecuzione senza che lo usassi |
| `classes.web3` | rapporto d'uso | Dei secondi attivi, quelli su siti Web3 (verificati per intero, senza un server che possa cambiare ciò che ricevi) |
| `classes.web25` | rapporto d'uso | Dei secondi attivi, quelli su siti Web2.5 (verificati in parte) |
| `classes.web2` | rapporto d'uso | Dei secondi attivi, quelli su normali siti Web2. Solo un totale: nessun sito viene nominato |
| `sites` | rapporto sui siti | Per ogni sito Web3 o Web2.5 con un nome pubblico, i secondi attivi nel mese |
| `packages` | rapporto sui pacchetti | Per ogni pacchetto di integrazioni aggiunto tramite un sito che Orivon elenca tra i Featured, se è ancora installato e in quanti giorni del mese è stato usato finora |

Come è scritto `sites`. Ogni chiave è `web3:<nome>` o `web25:<nome>`, per esempio
`web3:vitalik.eth` o `web25:app.example.org`, e il suo valore è un numero di secondi. `<nome>`
viene inviato solo se è pubblico: un nome di dominio, un nome ENS, o un sito che il fornitore del
Web3 Score ha valutato. Un sito che ha solo un identificativo di contenuto grezzo, una chiave IPNS
o un indirizzo di rete locale o privata, senza un nome valutato, viene sommato al totale della sua
classe ed elencato come `(unlisted)`. Se un nome è pubblico si giudica dalla sua forma, senza
cercarlo: un sito Web2.5 con un nome interno sotto un dominio pubblico, come
`intranet.example.com`, verrebbe nominato. Una pagina conta come un sito qualunque sia lo schema del suo
indirizzo: un normale indirizzo web, o l'indirizzo di uno schema servito da un'integrazione (per esempio
un indirizzo `ipfs://`); una pagina di uno schema che nessuna integrazione serve conta come una pagina del
browser stesso. Una pagina di uno schema servito viene mostrata a un indirizzo proprio di Orivon, che finisce
in `.orivon`, la cui prima etichetta è l'identificativo di contenuto o la chiave che hai aperto: quell'etichetta
non è mai un nome pubblico, perciò, se il sito non è stato valutato da un fornitore del Web3 Score, viene
elencato come `(unlisted)`. I normali siti Web2 non vengono mai annotati, nemmeno sul
tuo computer: esistono solo dentro il totale `classes.web2`.

Come è scritto `packages`. Ogni chiave è il nome di un pacchetto, per esempio `org.example.tool`, e il suo valore dice `installed` (vero o falso) e
`daysUsed` (un numero di giorni). Viene nominato solo un pacchetto che hai aggiunto quando la pagina di un'app della riga Featured di Orivon ha chiesto a Orivon di aggiungerlo e
tu hai premuto Aggiungi nella finestra mostrata da Orivon: un pacchetto aggiunto in un altro modo (scrivendo il suo indirizzo, con Aggiungi da un sito, o uno che arriva con Orivon) non viene mai
nominato, né conservato per questo. Un pacchetto è usato in un giorno (UTC) quando una delle sue integrazioni ha risposto a una chiamata che Orivon le ha fatto, o quando la
pagina del pacchetto è stata aperta; un giorno conta una volta sola per quanto spesso accada, e un pacchetto senza alcuna integrazione a cui si fanno chiamate conta solo tramite la sua
pagina. Un pacchetto che rimuovi resta nel rapporto di quel mese come non installato.

Che cosa resta fuori dai rapporti, detto chiaramente. Nessun indirizzo di pagina, nessun percorso, nessun testo
cercato, nessun titolo di pagina, nessun segnalibro, nessuna password, nessun nome di file,
nessun elenco dell'ordine o degli orari delle tue visite, nessun identificativo pubblicitario. Il
rapporto sui siti nomina siti Web3 e Web2.5 pubblici e i secondi trascorsi su ciascuno in un
mese: è la cosa più vicina a un'informazione di navigazione che inviamo. Viene inviato con il tuo ID
di installazione: i siti in cui passi il tempo sono quindi collegati a quell'ID per il mese e per
il mese dopo, e poi restano solo come totali per sito senza ID, come dice la sezione seguente.

Un sito che permetti può ottenere un id per questo computer. Finché la telemetria è attiva, un sito che lo chiede e che tu permetti (la
riga "Riconosci questo computer su questo sito") può ottenere un id per questo computer su quel solo sito, ricavato dal tuo ID di
installazione con una funzione di hash a senso unico con chiave. È diverso per ogni sito, uguale in ogni profilo di questo computer, e il
sito non può risalire al tuo ID di installazione. Il nostro server, che riceve il tuo ID di installazione, può ricavare lo stesso id, per
confermare che appartiene a un'installazione che invia statistiche d'uso. Con la telemetria spenta, nessun sito ne ottiene uno. A Orivon Search
(`search.orivon.eth`) questo è permesso fin dall'inizio, senza chiedertelo, ma riceve un id solo se hai accettato questa versione
dell'informativa. Gli serve a una cosa sola, sapere che l'hai accettata, e non conserva né invia l'id: la riga è sotto la chiave nella barra degli
indirizzi quando sei su quel sito, e spegnendola lì il permesso finisce.

**Le statistiche di Orivon Search.** Orivon Search è il motore di ricerca con cui Orivon parte per il Web3, un sito pubblicato da noi. Quando può sapere che hai accettato questa versione
dell'informativa, accende le proprie statistiche d'uso senza chiedertelo una seconda volta. Invia allora al nostro server che le riceve (`search-api.orivonstack.com`), per ogni ricerca fatta lì: le
parole scritte e un codice ricavato da esse, la scheda e i filtri usati, i codici dei risultati mostrati, quanto è durata la ricerca e quanto ha scaricato; per ogni risultato aperto, quale
e in che posizione; e che sei tornato ai risultati, o che hai cercato di nuovo. Partono con un numero casuale creato dal sito, sostituito ogni 30 giorni, e mai con il tuo
ID di installazione: non vengono quindi unite ai rapporti qui sopra, e il pulsante che cancella i tuoi dati non le raggiunge. Il server conserva le parole solo di una ricerca che non ha trovato nulla, e solo se
sembrano un nome o sono da una a quattro parole semplici. Una ricerca fatta su qualsiasi altro motore non ci viene mai inviata. Puoi spegnerle, o vederne i dettagli, in fondo a ogni pagina di Orivon Search e
nelle sue impostazioni, e la tua risposta lì vale sempre prima di questa. Con la telemetria spenta, o se hai rifiutato questa parte, il sito ti chiede prima di inviare qualsiasi cosa.

Inviato quando attivi la telemetria, quando apri e quando chiudi il browser, circa una volta al
giorno nel frattempo, e una volta in più all'inizio del mese per chiudere i totali del mese precedente. Non si invia nulla da una versione di sviluppo, da una
finestra privata, o quando è impostato `ORIVON_TELEMETRY=off`. Non si invia nulla prima che tu
scelga. Il browser ignora tutto ciò che il server risponde: il server non può cambiare
impostazioni né inviare comandi.

## Perché, e con quale base giuridica

**Finalità.** Misurare quante persone usano Orivon in modo attivo e su quali tipi di sito passano il
tempo. Lo usiamo per decidere che cosa costruire e per valutare il progetto. Non lo usiamo per
pubblicità, profilazione o vendita, e non lo diamo a nessuno.

**Base giuridica.** Il tuo consenso: articolo 6, paragrafo 1, lettera a) del GDPR. Leggere l'ID
macchina dal tuo computer e conservarvi un identificativo richiede il tuo consenso anche ai sensi
dell'articolo 5, paragrafo 3 della direttiva ePrivacy, e la stessa risposta lo dà. Quando premi
**Enter Orivon** nella prima schermata, sopra il browser si apre una finestra intitolata
**Support us for free through telemetry** ("sostienici gratis con la telemetria") con due
pulsanti uguali per aspetto e dimensione, **Accept** (accetta) e **Deny** (rifiuta). Nessuno è
preselezionato e per entrare devi premerne uno: la tua risposta è quindi un atto chiaro, non una
casella lasciata com'era. La finestra compare solo finché non hai risposto. Puoi cambiare idea in
qualsiasi momento con l'interruttore nelle Impostazioni; revocare è facile quanto acconsentire, e
il browser non peggiora in nulla. Se hai risposto di no, nulla te lo richiede per sei mesi. Se
hai acconsentito e questa informativa poi cambia, ciò che aggiunge non viene inviato finché non rispondi di nuovo: al successivo avvio di Orivon la stessa
finestra te lo chiede, con una riga che dice che cosa è cambiato. Se ciò che si aggiunge è separato dai rapporti, come le statistiche di Orivon Search, un no rifiuta solo
quello, e non ti viene richiesto: ciò che avevi accettato continua com'era, prima e dopo la tua risposta, finché non spegni la telemetria nelle Impostazioni. Se sono i rapporti
stessi a contenere più di quanto avevi accettato, non si invia proprio nulla finché non rispondi.

**Un identificativo è un dato personale?** Sì, lo trattiamo come tale. Da esso non possiamo sapere
chi sei, ma con esso possiamo ritrovare le tue righe: per questo è protetto come un dato personale
e per questo puoi chiederci di cancellarle.

## Che cosa conserviamo, e per quanto tempo

- **Righe d'uso**, una per computer, profilo e mese, e una in più per ogni giorno in cui arriva
  un rapporto: l'ultimo rapporto di quel giorno, così vediamo come cambia l'uso da un giorno
  all'altro. Mostrano in quali giorni il browser è stato usato e per quanto tempo, non a che ora
  del giorno e non su quale sito. 12 mesi, poi restano solo totali che non si possono ricondurre a
  un computer (il numero di utenti attivi per giorno e per mese, la ripartizione per paese e per
  classe).
- **Rapporti sui siti**: un elenco di siti con i secondi, con il tuo ID di installazione,
  conservato per il mese; un mese dopo la chiusura del mese viene ridotto a totali per sito per
  tutti gli utenti insieme, e i singoli rapporti vengono cancellati. Fino ad allora ogni riga
  porta il tuo ID di installazione; dopo, nessun ID.
- **Rapporti sui pacchetti**: un elenco di pacchetti con se ciascuno è installato e in quanti giorni del mese è stato usato, con il tuo ID di installazione, conservato per il mese;
  un mese dopo la chiusura del mese viene ridotto a totali per pacchetto per tutti gli utenti insieme, e i singoli rapporti vengono cancellati. Fino ad allora ogni riga porta il tuo ID di
  installazione; dopo, nessun ID. I conteggi di un pacchetto vengono mostrati solo quando dietro ci sono almeno cinque installazioni.
- **Rapporti che sembrano falsificati**: i secondi sui siti che un rapporto d'uso non giustifica
  non vengono contati. Un ID di installazione che invia rapporti falsificati viene cancellato e
  rifiutato per 12 mesi, poi tolto dall'elenco. La base è il nostro legittimo interesse a
  statistiche accurate, articolo 6(1)(f).
- **Il tuo indirizzo IP e lo User-Agent**: non vengono scritti su disco. Il front end web che
  chiude la connessione cifrata non tiene alcun registro degli accessi. L'indirizzo resta solo in
  memoria, per limitare ogni indirizzo a 30 richieste in 10 minuti, e si perde al riavvio.
- **Momento di ricezione**: con una riga si conserva solo il giorno UTC, non l'ora.

## Chi lo riceve, e dove va

Solo noi. Non c'è un responsabile del trattamento né una società di analisi. Il server è nostro,
su `telemetry.orivonstack.com`, su un server virtuale preso in affitto da OVH SAS a Strasburgo,
in Francia. Le righe stanno in un database su quel server. I dati di telemetria non escono mai dall'UE (una segnalazione di problemi che invii può uscirne:
vedi [Le segnalazioni di problemi che invii](#le-segnalazioni-di-problemi-che-invii)). Se cambia,
cambia prima questa informativa e il numero di versione in alto aumenta: il consenso dato prima
smette di valere finché non rispondi di nuovo. Il codice sorgente del server non è pubblicato;
questa informativa è la descrizione di ciò che conserva e per quanto tempo.

## I tuoi diritti

- **Vedere che cosa viene inviato.** Impostazioni > Privacy mostra ogni messaggio e un
  elenco di ciò che è stato inviato.
- **Accesso** alle righe che conserviamo: scrivi a privacy@orivonstack.com indicando l'ID di installazione
  mostrato nelle Impostazioni.
- **Cancellazione.** Premi **Cancella i miei dati** nelle Impostazioni: chiede al server di
  cancellare ogni riga d'uso, ogni rapporto sui siti e ogni rapporto sui pacchetti per il tuo ID di installazione, spegne la
  telemetria e dice se è riuscito. Puoi anche scrivere a privacy@orivonstack.com indicando il tuo
  ID. I totali per sito già riuniti per tutti gli utenti non portano alcun ID, quindi il tuo non si
  può trovare tra quelli.
- **Revocare il consenso** in qualsiasi momento nelle Impostazioni.
- **Opposizione, rettifica, limitazione, portabilità.** Scrivi a privacy@orivonstack.com; i dati sono solo
  contatori, quindi rettifica e portabilità hanno poco su cui agire, ma risponderemo.
- **Reclamo** a un'autorità per la protezione dei dati. In Italia è il Garante per la protezione
  dei dati personali, `garanteprivacy.it`; puoi scegliere l'autorità del paese in cui vivi o
  lavori.

## Le segnalazioni di problemi che invii

Una segnalazione di problemi è separata dalla telemetria. Parte solo quando ne scrivi una e premi
**Invia**, con la telemetria accesa o spenta, e premere Invia una volta invia quella segnalazione e
nient'altro dopo. Apri il modulo con **Segnala un problema** nel menu, con il pulsante **Segnala**
su una scheda che si è bloccata, o dalla barra che Orivon mostra dopo essersi chiuso in modo
inatteso. Il modulo mostra il testo letterale della segnalazione prima che tu la invii, e una
casella per ogni parte che puoi lasciare fuori.

| Campo | Che cos'è |
|---|---|
| `schema` | La versione della struttura del messaggio, un numero |
| `reportId` | Un identificativo casuale creato con la segnalazione, mostrato nell'anteprima del modulo e di nuovo dopo l'invio perché tu possa citarla. Non è collegato all'ID di installazione della telemetria né ad altro sul tuo computer |
| `description` | Ciò che hai scritto sul problema. Se spunti **L'ultima attività dell'agente IA** (mai spuntata all'apertura del modulo, e offerta solo quando l'agente incluso in Orivon ha svolto un'attività), contiene anche, dopo le tue parole e tra due righe di segno (`--- AI agent task, included by you ---` e `--- end of the AI agent task ---`), ciò che hai chiesto all'agente nella sua ultima attività, ciò che ha risposto e ciascun passo come token usati e chiamate fatte (il codice, la funzione e come è finita ognuna), al massimo 4 KB. Non contiene mai ciò che ha risposto uno strumento né le parole scritte dall'agente tra i passi. Il modulo la mostra per intero prima di inviare qualsiasi cosa. Un agente IA che hai installato tiene la sua conversazione nella sua sessione, e Orivon non la legge mai. Un'integrazione può offrire qualche parola su di sé (**Details from** seguito dal suo nome, mai spuntata all'apertura del modulo): se spunti la sua casella, le parole vengono aggiunte dopo le tue fra due righe che le delimitano, al massimo 4 KB ciascuna; le ha scritte l'integrazione, e il modulo le mostra per intero prima di qualsiasi invio |
| `contact` | Come raggiungerti, se l'hai scritto: un indirizzo email, o un nome su GitHub o Matrix. Vuoto se non l'hai scritto |
| `version` | La versione di Orivon Browser |
| `crash.kind` | Quando la segnalazione riguarda un problema registrato da Orivon: se Orivon stesso ha incontrato un errore, se una pagina o un'altra parte di Orivon si è fermata, o se Orivon si è chiuso in modo inatteso. L'intera parte `crash` è vuota quando non scegli un problema registrato |
| `crash.at` | Quando è successo, al secondo, in UTC |
| `crash.process` | Quale parte si è fermata, ad esempio `main`, `tab` o `GPU` |
| `crash.reason` | Il motivo indicato dal sistema, ad esempio `crashed` o `oom` (memoria esaurita) |
| `crash.exitCode` | Il codice di uscita del processo che si è fermato, un numero |
| `crash.message` | Il messaggio d'errore, se c'era |
| `crash.stack` | In quale punto del codice di Orivon è avvenuto l'errore (lo stack delle chiamate) |
| `diagnostics` | Dettagli tecnici, inviati quando **Dettagli tecnici** è spuntato, come è all'apertura del modulo. Che cosa contiene è elencato sotto |
| `log` | Le ultime righe che Orivon ha scritto nel proprio registro, al massimo 1.000, inviate quando **Registro recente** è spuntato, come è all'apertura del modulo, tranne in una finestra privata, dove parte non spuntato. Una riga può nominare una pagina o un file su cui Orivon stava lavorando. Una riga su una chiamata a un'integrazione installata che non è riuscita, o su una connessione che un'integrazione tunnel non ha aperto, nomina l'integrazione e la chiamata (o il tipo di indirizzo richiesto) e dice come è finita; solo per una cartella che uno sviluppatore ha caricato per provarla porta anche il messaggio dato dall'integrazione (tagliato a una riga di 2.048 caratteri), che è testo dell'integrazione stessa. Per ogni altra integrazione la riga non contiene testo dell'integrazione, solo parole di Orivon (la chiamata ha superato il termine, il codice non è stato fornito), perché il messaggio di un risolutore di nomi o di un tunnel può contenere il nome che hai cercato. Una riga su quanto ha impiegato una pagina a caricarsi dice le fasi del caricamento, quando ognuna è iniziata e finita, e chi le ha svolte, solo con parole scritte da Orivon (`installed` per chiunque altro): mai che cosa è stato aperto |
| `page` | L'indirizzo della pagina che si è bloccata, inviato solo se spunti **L'indirizzo della pagina bloccata**. Mai offerto per una finestra privata |
| `dump.base64` | Il dump del crash, inviato solo se spunti **Il dump del crash**: un'istantanea della memoria del processo che si è bloccato, al massimo 5 MB. Può contenere frammenti delle pagine aperte, compreso ciò che vi avevi scritto. A differenza del resto, il modulo non può mostrarne il contenuto |
| `dump.bytes` | La dimensione del dump del crash |

Che cosa contiene `diagnostics`: la build di Orivon (la sua revisione del codice sorgente e come è
stato installato), le versioni di Electron, Chromium, Node.js e V8, e da quanto tempo Orivon era in
esecuzione; il sistema operativo e la sua versione, il tipo e il numero di processori, la memoria
installata e libera, la lingua, e la sessione del desktop (X11 o Wayland, e il nome del desktop); i
numeri del produttore e del modello della scheda grafica, la versione del suo driver, quali
funzioni grafiche sono attive, e se WebGPU è disattivato e perché, come una parola fissa quale `x11` o `software-only`; se l'impostazione che dà WebGPU a una sessione X11 era attiva all'avvio di Orivon, e quando Orivon l'ha disattivata da solo l'ultima volta e perché (una parola fissa quale `gpu-crash`); se a un sito web si chiede il permesso prima di dargli WebGPU o glielo si blocca per impostazione predefinita, e quanti siti hai consentito e quanti hai bloccato (tre valori, mai quali siti); le dimensioni e la scala di ogni schermo; quanta memoria usa ogni
tipo di processo di Orivon; quante finestre e schede sono aperte, quante di esse usano un tunnel e quale (un conteggio, mai un indirizzo), e se la finestra è privata; quanto è durato questo avvio di Orivon, passo per passo (millisecondi interi dal momento in cui il sistema ha creato il processo fino alla prima finestra, alla prima pagina e all'avvio di ciascuna parte di Orivon, con i loro nomi fissi, e se era il primo avvio di un profilo nuovo); quante volte il servizio di rete di Chromium si è riavviato, in quante di queste le impostazioni che Orivon gli dà non erano tornate entro cinque secondi, e come è finito l'ultimo riavvio (due numeri e una parola fissa quale `reapplied`); le
estensioni installate (nome, identificativo, versione, attiva o no); per ciascuna delle otto app con più
connessioni di rete, quante ne tiene aperte e quante ne può tenere (solo numeri, mai il nome o l'indirizzo dell'app); per ciascuno degli otto
ascoltatori sicuri (`listenSecure`) con più handshake falliti, la porta, se ascolta solo su questo computer o sulla rete, il soggetto e la data di scadenza
del certificato che l'app presenta, quanti handshake sono falliti e il codice del sistema per l'ultimo errore (le parole del certificato, ridotte a una riga breve,
mai una chiave, una passphrase, il certificato stesso o il nome dell'app); i valori di alcune
impostazioni che cambiano il comportamento di Orivon (tema, cookie, Global Privacy Control, Do Not
Track, solo HTTPS, la modalità del DNS sicuro, quale DNS risponde ora alle ricerche (Quad9, Cloudflare, quello impostato sul computer o uno scelto da Chromium), da quanto tempo e dopo quanti tentativi falliti, quanti certificati radice di cui il tuo sistema si fida mancano all'elenco di Orivon, risparmio di memoria ed energia, la scelta di WebGPU su X11, modalità di avvio,
controllo ortografico, strumenti per sviluppatori, modalità sviluppatore delle estensioni, controllo
degli aggiornamenti, aggiornamenti automatici e se GitHub può fornirli, il light client di Ethereum e se interroga i server di Orivon o i tuoi, da dove arrivano i contenuti
`ipfs://` (il tuo nodo IPFS o i gateway pubblici), se il servizio di ricerca IPFS e il nodo Swarm
sono attivi, l'apertura degli indirizzi `.eth.limo` come nomi `.eth`, quale tunnel è scelto, e se tutto passa dal tunnel), mai un indirizzo o una
cartella; per ciascuno dei nodi e dei tunnel per cui Orivon mostra una scheda (il light client di Ethereum, il nodo IPFS, il nodo Swarm, un
tunnel in uso), la parola che la sua scheda mostra nell'elenco delle reti disponibili (`Running`, `Starting`, `Syncing`, `Asleep`, `Off` o
`Not running`), se conta come funzionante, ancora in avvio, in errore o nessuno di questi, e se hai attivato il nodo (per il nodo IPFS anche se è spento, in avvio, pronto o in errore, il motivo come parola fissa, cioè disattivato, build di prova, non installato, spento in Integrazioni, porta occupata da altri o altro, e quanti peer conta), mai un indirizzo o un
messaggio; per ogni tunnel, un nome (quello con cui Orivon lo conosce quando arriva con Orivon, `proxy` per il tuo indirizzo SOCKS5, `installed` per ogni altro), se è attivo, il suo stato in una parola fissa, quante connessioni trasporta e, mentre è in errore, quante di seguito non ne ha trasportate, mai il sito da cui proviene né un indirizzo; quanti siti web hai consentito alle integrazioni di leggere, e per ogni sito web che un'integrazione ha letto in questa esecuzione, l'id di dichiarazione dell'integrazione (mai l'indirizzo del sito che l'ha offerta), il sito web (schema, nome e porta), quante letture sono finite in ciascun modo e quanti byte sono arrivati, mai un indirizzo oltre il sito web né una parola di una pagina; per ciascuno degli ultimi venti caricamenti di un nome terminati, il tipo di nome (`.eth`, `ipfs:`, `ipns:`, `bzz:` o installato, mai il nome o la pagina), se è riuscito o fallito, quanto è durato e, per ciascun passaggio, la parte del caricamento a cui appartiene, come è finito e quanto è durato, con chi lo ha eseguito solo quando è qualcosa che ogni Orivon ha già integrato, mai una riga detta da un passaggio, e quanti file la pagina ha chiesto dopo il suo documento, quanti sono arrivati, quanti sono falliti, quanti byte sono arrivati e quanto tempo dopo l'inizio è finito l'ultimo, come numeri e mai un nome di file o un percorso; e gli ultimi dieci problemi registrati da
Orivon (tipo, ora, processo, motivo, codice di uscita), senza i loro messaggi o indirizzi; per ogni pacchetto che arriva con Orivon e aggiunge una sezione propria, sotto il nome del pacchetto, conteggi, interruttori e parole fisse sul suo lavoro (oggi: quante letture dei log su Ethereum e su Gnosis Chain sono finite in ciascuno di pochi modi fissi, cioè risposta, controllo a pezzi, rifiuto per l'intervallo o errore; per Ethereum (perché i nomi `.eth` si aprono o no) e, allo stesso modo, per Gnosis Chain: lo stato del light client, una parola fissa per il motivo dell'ultimo avvio fallito, quante volte è fallito e quanto ha impiegato per la prima sincronizzazione; da dove viene il checkpoint di partenza, la sua età in ore e una parola fissa per ciò che non va in esso o nell'ultimo tentativo di scaricarne uno; se l'orologio del computer è stato confrontato con quello dei server e di quanti secondi differisce; per ciascuno dei server di esecuzione, beacon e checkpoint predefiniti di Orivon, secondo il posto nell'elenco distribuito, quante richieste ha soddisfatto, rifiutato, lasciato senza risposta, quante volte il suo nome non è stato trovato o non è stato raggiungibile (di un server impostato da te si dice solo che è in uso, senza contare nulla); e, per il nodo Swarm, se la sua chiave è conservata o dura solo per la sessione, se resta una chiave in chiaro di una versione precedente, come sono finite le sue chiamate a Gnosis Chain, contate per funzione e per esito fisso, quante transazioni ha provato a inviare e sono state rifiutate, per motivo fisso (nessuna viene inviata), lo stato del suo lotto migliore in una parola fissa, come è finito ogni feed che ha creato o aggiornato, quale nodo pubblica (quello che Orivon esegue o uno che hai indicato), come è finito l'ultimo controllo di un nodo che hai indicato, e come sono finiti ogni controllo di un nodo, ogni caricamento (e ognuno attraverso il nodo che hai indicato), ogni rilettura dei file caricati e ogni controllo dei file prima della pubblicazione, come parole fisse e conteggi interi), mai un indirizzo, un nome, un argomento, un riferimento, un token, un blocco o qualcosa che un sito ha chiesto; per ogni integrazione che dice qualcosa di sé, il suo nome e quello che ha dichiarato: conteggi, interruttori e singole parole scelti dall'integrazione (l'integrazione dei modelli di IA dichiara, per ogni connessione che hai aggiunto, il tipo di servizio, se paghi a piano, a richiesta o per niente, il suo stato, quanti modelli elenca, quante delle sue chiamate sono finite in ciascun modo con i token usati, se un modello che hai scelto è ancora in elenco e quanto ragionamento firmato ne è conservato, e se le chiamate a pagamento sono consentite e le chiavi conservate, mai un nome, un indirizzo o una chiave; l'integrazione di Claude Code dichiara come è risultato l'accesso del programma come parola fissa, la sua versione e il tuo piano, quante sessioni sono aperte, se le chiamate a pagamento sono consentite e i conteggi di chiamate, token, esiti, livelli di impegno, nuovi tentativi e sessioni rifiutate, mai una cartella, un account o ciò che è stato detto); e i problemi
che Orivon ha notato da quando si è avviato e che non sono arresti anomali, fino a 30 (un nodo che non si
è avviato, i file di un sito che non è stato possibile verificare): per ciascuno, la parte di Orivon che
riguarda, le parole che Orivon ti ha mostrato, un breve codice del motivo come `exit-1` o
`ERR_NAME_NOT_RESOLVED`, quando è accaduto la prima e l'ultima volta e quante volte, e, se ne hai
scelto uno nel modulo, quale di essi è l'oggetto della segnalazione. Il resto di ciò che un problema ha
detto, come il testo di un errore, non è in questa parte: è una riga del registro, che ha la sua
casella. In ogni parte di una segnalazione, il percorso della tua cartella home è sostituito da `~`.

**Perché, e con quale base giuridica.** Per trovare e correggere il problema che segnali. Il tuo
consenso, articolo 6(1)(a) del GDPR: scrivi la segnalazione, vedi che cosa contiene, e premi Invia;
senza questo non parte nulla.

**Chi la legge.** I manutentori. Per trovarne la causa, possono dare una segnalazione a un
assistente di programmazione basato su IA, oggi Claude, prodotto da Anthropic PBC negli Stati
Uniti, che la tratta per nostro conto. È un trasferimento fuori dall'UE; il modulo lo dice accanto al
pulsante Invia, e premere Invia è il tuo consenso esplicito (articolo 49(1)(a) del GDPR). Il rischio
è quello di ogni trasferimento negli Stati Uniti: le loro autorità possono avere accesso ai dati
che vi sono conservati, con regole diverse da quelle dell'UE. Nessun altro riceve una segnalazione.

**Che cosa conserviamo, e per quanto tempo.** La segnalazione così come è stata inviata, sullo
stesso server della telemetria, per 90 giorni dal giorno in cui arriva, poi cancellata con il suo
dump. Con essa si conserva solo il giorno UTC. Il tuo indirizzo IP non viene scritto su disco; è
tenuto solo in memoria, per limitare ogni indirizzo a 6 segnalazioni l'ora. Della risposta del
server il browser legge solo se la segnalazione è arrivata.

**I tuoi diritti.** Il modulo elenca le segnalazioni che hai inviato, ciascuna con **Cancella dal
server**, che la cancella subito insieme al suo dump. Puoi anche scrivere a privacy@orivonstack.com
indicando l'ID della segnalazione, per l'accesso, la cancellazione o altro; i diritti e la via del
reclamo in [I tuoi diritti](#i-tuoi-diritti) valgono anche per le segnalazioni.

**Che cosa resta sul tuo computer.** Perché una segnalazione possa dire che cosa è andato storto,
Orivon conserva, nella cartella del proprio profilo: il suo registro di questa esecuzione e della
precedente, una traccia degli ultimi 30 problemi (degli ultimi 30 giorni), e fino a 10 dump degli
ultimi 30 giorni. Gli altri problemi notati da quando si è avviato, che non sono arresti anomali, sono
tenuti in memoria e spariscono quando Orivon si chiude. Il registro nomina il sito, mai l'indirizzo completo, di una
pagina che non si è caricata o ha smesso di rispondere, anche con la cronologia spenta; in una finestra privata non
nomina alcun sito. Nulla di questo esce se non invii una segnalazione che lo include. Le tracce di
una finestra privata se ne vanno quando si chiude. Orivon scrive anche un profilo della CPU del
proprio avvio, che elenca i nomi delle funzioni eseguite e i percorsi dei propri file di programma
(tra cui quello della tua cartella personale), solo se lo avvii con la variabile d'ambiente
`ORIVON_STARTUP_PROFILE` che indica un file, e solo in quel file: non fa mai parte di una
segnalazione e non viene inviato da nessuna parte.

## Tutto il resto che il browser invia da solo

La telemetria, e le segnalazioni di problemi che scegli di inviare, sono le sole cose che arrivano
a un nostro server. Il browser fa anche richieste proprie
ad altri server, che non gestiamo e da cui non riceviamo nulla. Ciascuna è in
[`outbound-requests.md`](outbound-requests.md) con il file che la effettua.

| Che cosa | A chi | Perché, e base giuridica | Puoi |
|---|---|---|---|
| Controllare se c'è una nuova versione | `api.github.com`, e i server che verificano e forniscono `latest.orivonstack.eth` (i server Ethereum e IPFS qui sotto) | Per dirti che esiste un aggiornamento e scaricarlo. Nostro legittimo interesse, art. 6(1)(f), a tenere il browser aggiornato e sicuro; è attivo in modo predefinito e non invia nulla su di te oltre alla richiesta stessa. GitHub e i server o i peer che inviano il file vedono il tuo indirizzo di rete | Spegnerlo |
| Scaricare una nuova versione | `latest.orivonstack.eth` (peer o gateway IPFS), oppure `github.com` dopo il tuo consenso | Per aggiornare da solo il browser, installando solo ciò che è firmato con la chiave di Orivon. Stessa base giuridica; il pacchetto si scarica in secondo piano. GitHub e i peer IPFS vedono il tuo indirizzo di rete | Impostazioni > Informazioni, "Update Orivon automatically" |
| Chiedere un checkpoint Ethereum aggiornato | `ethereum-beacon-api.publicnode.com`, `lodestar-mainnet.chainsafe.io`, `mainnet-checkpoint-sync.stakely.io`, e il server beacon che indichi in Impostazioni > Web3, se ne indichi uno | Per avviare il light client quando il checkpoint con cui è arrivato e quello salvato hanno entrambi più di 14 giorni, o quando il server beacon non vuole avviare il light client da quello in uso, così un nome `.eth` può essere verificato. Serve alla funzione che hai chiesto aprendo un indirizzo `.eth` o `ipfs://`; dopo un errore viene ritentato dopo un'attesa, o quando richiedi di nuovo la pagina (al massimo una volta ogni 10 secondi), e solo in quei due casi. Nostro legittimo interesse, art. 6(1)(f), che la funzione lavori. I server vedono che una richiesta è partita dal tuo indirizzo, e nessun nome né sito | Spegnere il light client in Impostazioni > Web3 (poi nessun nome `.eth` si carica) |
| Seguire Ethereum e dimostrare i nomi `.eth` | `eth.rpc.blxrbdn.com`, `ethereum-rpc.publicnode.com`, `api.zan.top`, `ethereum-json-rpc.stakely.io`, per la storia di un nome `.og` `public-eth.nownodes.io` e `eth.api.pocket.network`, e `ethereum-beacon-api.publicnode.com` (`lodestar-mainnet.chainsafe.io` quando una richiesta a quello fallisce); se scegli i tuoi server in Impostazioni > Web3, al loro posto i server che indichi | Per verificare un nome invece di fidarsi di un server. Serve alla funzione che hai chiesto aprendo un indirizzo `.eth` o `ipfs://`; due minuti dopo l'avvio rinnova anche un checkpoint più vecchio di una settimana (nostro legittimo interesse, art. 6(1)(f), che la funzione lavori). Ogni RPC interrogato vede quale nome `.eth` o `.og` apri, e per lo stesso nome ne può essere interrogato più di uno. Gli indirizzi che scrivi restano nel file delle impostazioni su questo computer, e Orivon li mostra e li registra con l'eventuale chiave nascosta: mai in una segnalazione o in un registro, e una finestra privata vincolata a un tunnel usa i server di Orivon e non ne copia nessuno | Spegnere il light client in Impostazioni > Web3 (poi nessun nome `.eth` si carica), o scegliere lì i server di Orivon |
| Scaricare il contenuto di un indirizzo `ipfs://` o di un sito `.eth`, e cercare chiavi `ipns://` e nomi DNSLink | `ipfs.orbitor.dev`, `ipfs.filebase.io`, `trustless-gateway.link`, `name.web3.storage`, `cloudflare-dns.com`, `dns.google`, e per alcuni nomi un server scelto dal record del nome stesso | Per aprire l'indirizzo che hai chiesto. Esecuzione di ciò che hai chiesto, art. 6(1)(b). Il server vede quale contenuto apri. Ogni blocco è verificato contro il suo hash. Quando la fonte è il nodo IPFS, il nodo su questo computer chiede i blocchi successivi di un sito prima ai server che hanno dato quelli precedenti, quindi quel server viene a sapere quali blocchi del sito leggi e quando; e, con l'interruttore del servizio di ricerca attivo, si collega a `delegated-ipfs.dev` e `cid.contact` appena si avvia, prima di cercare qualsiasi cosa, senza inviare nessun identificatore di contenuto né nome | Non aprire tali indirizzi |
| Chiedere a un risolutore di nomi che hai installato di un nome che apri | Il risolutore di nomi che hai installato, che gira su questo computer, e i server che interroga tramite gli altri servizi che può usare (i server Ethereum, IPFS e dei nomi sopra) | Per aprire un nome nello spazio di nomi che quel risolutore serve, per esempio un nome `.sol`. Esecuzione di ciò che hai chiesto, art. 6(1)(b). Il risolutore vede ogni nome del suo spazio di nomi che apri o su cui un sito chiede, e ciò che chiede ad altri server lo vedono quei server come sopra. Ciò che risponde è mostrato come non dimostrato. Una pagina può capire, misurando i tempi, se hai aperto da poco un nome di quello spazio di nomi | Spegnere il risolutore o rimuoverlo in Integrazioni |
| Chiedere a og.limo dove si trova il sito di un nome `.og` | `og.limo` | Per aprire un nome `.og` per cui og.limo pubblica un sito e che su Ethereum non ha un sito che Orivon possa aprire. Eseguire ciò che hai chiesto, art. 6(1)(b). Viene interrogato solo sui nomi detenuti da uno dei due wrapper `.og`, solo dopo che la ricerca su Ethereum non ha trovato nulla, e mai dalla scheda di un tunnel. Viene a sapere il nome e il tuo indirizzo, e la sua risposta è mostrata come non dimostrata | Disattivare `OG.LIMO websites` nelle Integrazioni |
| Controllare se un'app installata ha una nuova versione mentre la sua scheda è aperta | Gli stessi server, ogni 5 minuti | Per dirti quando un'app che hai installato ha una nuova versione. Nostro legittimo interesse, art. 6(1)(f), a tenere le app aggiornate e sicure; ripete le richieste della riga precedente | Chiudere la scheda dell'app |
| Interrogare il fornitore del Web3 Score sulla pagina in cui sei | Il fornitore impostato in Impostazioni > Web3 (di default uno scelto da Orivon, a un indirizzo IPNS) | Per mostrare un livello di fiducia nello scudo del sito. Legittimo interesse, art. 6(1)(f); attivo di default. Il fornitore apprende un gruppo (bucket), 1 su 16 o 256, in cui cade l'identificativo di contenuto della pagina, mai l'identificativo né l'indirizzo. Un fornitore che conosce pochi siti può indovinare a quale gruppo si riferisce | Svuotare l'indirizzo del fornitore in Impostazioni > Web3 |
| Scaricare le liste di blocco dei fornitori del Web3 Score | Ogni fornitore che hai attivo in Integrations, sotto Scores (di default uno scelto da Orivon, a un nome ENS) | Per annullare i tracker, le pubblicità e gli script dannosi che un fornitore elenca quando una pagina li chiede. Legittimo interesse, art. 6(1)(f); attivo di default per un fornitore che pubblica una lista. Il file è lo stesso per tutti e viene confrontato sul tuo computer, quindi la richiesta non nomina nessuna pagina né sito; il fornitore vede il tuo indirizzo e che il tuo browser tiene la sua lista. Richiesto dopo l'avvio del browser e poi circa una volta al giorno | Disattivare «Use its block list» sulla riga del fornitore in Integrations, sotto Scores, o disattivare il fornitore |
| Scaricare l'icona di una pagina | L'host del sito stesso, o un host che il sito indica | Per disegnare l'icona della scheda. Esecuzione di ciò che hai chiesto, art. 6(1)(b); lo stesso host che ha servito la pagina | Non è possibile |
| Controllare gli aggiornamenti delle estensioni del Web Store | `update.googleapis.com` | Per tenere aggiornate e sicure le estensioni che hai installato. Legittimo interesse, art. 6(1)(f), e solo se ne hai installata una. Invia i loro identificativi, la versione di Chromium, il tuo sistema operativo e due identificativi casuali. Mai in una finestra privata | Rimuovere l'estensione |
| I download propri di un'estensione, come le liste di filtri | Gli host che l'estensione indica | Deciso dall'estensione che hai installato | Le impostazioni dell'estensione, o rimuoverla |
| Chiedere a un modello linguistico che hai collegato per un sito o un'integrazione che hai consentito | Il servizio che hai aggiunto come connessione, all'indirizzo che hai indicato (per un piano ChatGPT a cui hai effettuato l'accesso, `auth.openai.com` e `chatgpt.com`); oppure un server su questo computer o sulla tua rete domestica, all'indirizzo che hai indicato | Per rispondere a ciò che il sito o l'integrazione ha chiesto, tramite un modello che hai scelto di collegare. Esecuzione di ciò che hai chiesto, art. 6(1)(b). Il servizio vede la conversazione che il sito o l'integrazione ha inviato (istruzioni, messaggi, strumenti e immagini), il nome del modello e la tua chiave, il tuo indirizzo e l'ora; non vede quale sito ha chiesto. Viene interrogato solo quando qualcosa chiede un modello linguistico e il tuo ordine arriva a quella connessione; una chiamata non passa mai da un modello che paghi a piano a uno che paghi a richiesta, a meno che tu non lo abbia attivato, con un'eccezione: quando il piano non può proprio essere interrogato (l'integrazione di Claude Code si è bloccata o è stata messa da parte, la chiamata serve un sito su un tunnel, o Claude Code non ha mai elencato i suoi modelli), una connessione che paghi a richiesta può rispondere | Rimuovere la connessione o spegnerla nella pagina dei modelli di IA, oppure spegnere la riga dei modelli di IA in Integrations |
| Chiedere al Claude Code che hai collegato per un sito o un'integrazione che hai consentito | Nulla di proprio di Orivon: Orivon avvia il programma Claude Code che hai installato e in cui hai effettuato l'accesso su questo computer, e quel programma contatta Anthropic da solo, con il tuo accesso, secondo il tuo piano | Per rispondere a ciò che il sito o l'integrazione ha chiesto, tramite un piano che hai scelto di collegare. Esecuzione di ciò che hai chiesto, art. 6(1)(b). Il programma riceve la conversazione che il sito o l'integrazione ha inviato (istruzioni, messaggi e strumenti) e la invia ad Anthropic; Orivon non vede quella richiesta né il suo percorso, e non la fa passare da un tunnel. Orivon non legge né conserva mai le credenziali del programma, lo avvia solo con le impostazioni che gli servono e un breve elenco delle variabili del tuo ambiente, e di una chiamata non conserva altro che i conteggi dichiarati da una segnalazione | Rimuovere Claude Code, o spegnere la sua riga in Integrations |
| Leggere una pagina web per un sito web che hai aperto o per un'integrazione che hai installato | Il sito web all'indirizzo che il sito web che hai aperto o l'integrazione ha chiesto, e i siti web a cui portano i suoi reindirizzamenti (al massimo cinque), ciascuno dei quali ti è stato chiesto | Per dare al sito web che hai aperto, o all'integrazione, il testo di una pagina di cui ha bisogno, ad esempio un assistente a cui hai fatto una domanda che dipende da una pagina. Esecuzione di ciò che hai chiesto, art. 6(1)(b), e solo dopo che gli hai consentito di leggere pagine web e hai detto Consenti per quel sito web: la domanda mostra l'indirizzo per intero. Ciò che il sito web che hai aperto o l'integrazione legge, lo può inviare fuori negli indirizzi che chiede. Il sito web vede l'indirizzo chiesto (il sito, il percorso e la query), il tuo indirizzo di rete (l'uscita del tunnel mentre l'intero browser è su un tunnel) e l'ora; non vede alcun tuo cookie, nulla a cui hai effettuato l'accesso e nulla di chi legge. Chi legge vede la pagina come testo, fino a 2 MiB letti e 100.000 caratteri conservati. Un indirizzo che non è https, che indica questo computer, una rete domestica o d'ufficio o un indirizzo a cui Orivon rifiuta di collegare un'app, o a cui porta un nome, viene rifiutato prima che sia fatta una richiesta, e così un reindirizzamento verso uno di essi. Se il sito web che hai aperto non è un Web3site, la domanda lo dice con parole più forti, cioè che il suo codice è ciò che il suo server invia, e ti chiede di premere due volte. Un'estensione non se la vede mai offrire | Rispondere di no quando richiesto, togliere l'uso nelle informazioni del sito, spegnere l'integrazione o rimuoverla in Integrations, oppure cancellare i dati del sito web in Impostazioni, il che dimentica la tua risposta |
| Annunciare una cartella che un sito ha conservato su questo computer e darle un nome | I peer della rete IPFS pubblica che il nodo IPFS di questo computer raggiunge, il tuo router (per aprire una porta) e il relay che imposti in Impostazioni > Web3 sotto Relay for publishing your sites, se ne imposti uno | Per rendere raggiungibile da chiunque ne abbia l'indirizzo una cartella che hai scelto di pubblicare. Esecuzione di ciò che hai chiesto, art. 6(1)(b), e solo dopo che la cartella ha superato il controllo di segreti, posizioni delle foto e source map e hai premuto Publish su una scheda che nomina il sito e la cartella e dice che non si può annullare; senza né la porta del router né un relay come modo per essere raggiunti non viene annunciato nulla. Prima che il nodo annunci, Orivon chiede al tuo router, sulla tua rete locale, di inoltrare una porta a questo computer (UPnP e NAT-PMP), e la rimuove quando non c'è nulla di pubblicato e quando Orivon si chiude; la scheda su cui premi Publish dice che i visitatori e la rete vedranno l'indirizzo internet pubblico di questo computer. Ciò che esce è l'identificativo di contenuto della cartella, che dice che questo computer la possiede e come raggiungerla (all'indirizzo di questo computer, o tramite il tuo relay), e, quando il sito dà un nome alla cartella, un record firmato che punta un nome ad essa. Entrambi vengono inviati di nuovo finché il nodo gira, il primo ogni 12 ore e il nome ogni 4. I peer, e il relay se ne imposti uno, vedono il tuo indirizzo di rete (l'uscita del tunnel mentre il nodo segue un tunnel); i visitatori raggiungono questo computer al suo indirizzo pubblico quando la porta del router è il modo. Ogni sito che pubblichi da questo browser è annunciato con una sola identità del nodo, quindi i siti possono essere collegati tra loro, e un relay che imposti vede il traffico di ogni visitatore che passa da lui. Per restare raggiungibile il nodo IPFS resta in esecuzione in background finché un sito è pubblicato, anche senza schede aperte, e parte all'avvio di Orivon se l'ultima volta conteneva qualcosa; costa circa 180 MiB ricevuti al giorno per un sito, per lo più per l'aggiornamento orario della sua tabella di instradamento. Una finestra privata non conserva nulla. Le copie che altri scaricano restano a loro | Premere Not now, disattivare Open a port for published sites in Impostazioni sotto Web3 e cancellare il relay, disattivare Keep published sites announced in Impostazioni sotto Web3 (ferma gli annunci, il nuovo invio e l'esecuzione in background, e non dimentica nulla), oppure smettere di annunciare la cartella dal sito che l'ha annunciata |
| Mantenere raggiungibile un nome che un sito ha letto | I peer della rete pubblica IPFS raggiunti dal nodo IPFS su questo computer, e il relay che hai impostato in Impostazioni > Web3, se ne hai impostato uno | Per evitare che un nome letto da un sito sparisca circa due giorni dopo lo spegnimento del computer che lo ha pubblicato. Interesse legittimo, art. 6(1)(f), a che i siti che usi restino raggiungibili. Ciò che esce è il record firmato del nome, esattamente come lo ha firmato la chiave del nome e come Orivon lo ha verificato, inviato di nuovo ogni 12 ore finché il nodo è in esecuzione e il record è valido, per al massimo otto nomi di un sito e ventiquattro in tutto; Orivon non firma nulla di proprio. I peer vedono il tuo indirizzo di rete e che questo computer conserva un record di quel nome. Lo fa solo un nodo che conserva record firmati da altri, e mai per una lettura passata da un tunnel i cui siti il nodo non può servire | Disattivare Keep the names pages read findable nella pagina del pacchetto IPFS (Integrazioni), che lascia andare ogni nome subito |
| Leggere, per un sito che hai autorizzato, un blocco, chi detiene un contenuto o il record di un nome | Il nodo IPFS di questo computer e, tramite esso, i peer della rete IPFS pubblica | Per rispondere a un sito che hai autorizzato a leggere tramite IPFS e che ha chiesto un blocco di contenuto, i peer che detengono un contenuto o il record firmato di un nome. Eseguire ciò che hai chiesto, articolo 6(1)(b). I peer che il nodo interroga vedono quale identificativo di contenuto o quale nome è stato chiesto e il tuo indirizzo di rete; mai il sito che ha chiesto. Ogni blocco è verificato rispetto al suo hash e ogni record rispetto alla firma del suo nome. La ricerca di chi detiene un contenuto procede per un sito alla volta e dura al massimo 30 secondi | Non autorizzare il sito a leggere tramite IPFS, oppure scegliere i gateway pubblici in Impostazioni > Web3, che queste letture non usano mai |
| Controllare quali integrazioni Orivon ha disattivato | I server che dimostrano e servono un nome `.eth` (quelli di Ethereum e IPFS sopra) | Per impedire che nel tuo browser giri un'integrazione risultata dannosa. Nostro legittimo interesse, art. 6(1)(f), a tenerti al sicuro; attivo di default. Chiede un solo file, uguale per tutti, una volta al giorno, e non invia nulla su di te né sui siti che visiti. Una finestra privata non chiede nulla | Spegnere il light client in Impostazioni > Web3 (resta allora in vigore la lista con cui è arrivato il browser) |
| Cercare l'indirizzo di ogni sito che apri | Quad9 (`dns.quad9.net`) in modo predefinito, o il fornitore che scegli in Impostazioni > Privacy | Perché la rete in cui sei non veda né modifichi le ricerche. Legittimo interesse, art. 6(1)(f), a che la connessione sia privata e integra; attivo in modo predefinito. Quad9 apprende il nome di ogni sito che apri, mai la pagina, e ha una propria informativa. Se Quad9 non è raggiungibile, la ricerca va al DNS di questo computer. Un sito che invii attraverso un tunnel viene cercato all'altra estremità del tunnel | Scegliere Spento o un altro fornitore in Impostazioni > Privacy |
| Scaricare un dizionario del correttore ortografico, una volta per lingua | L'host dei dizionari di Chromium | Per correggere la tua ortografia. Esecuzione di ciò che hai chiesto, art. 6(1)(b), e le Impostazioni lo dicono | Spegnere il correttore ortografico |

I suggerimenti di ricerca mentre digiti non inviano nulla finché non li attivi nelle Impostazioni
(il testo digitato va al tuo motore di ricerca; mai in una finestra privata). I segnali Do Not
Track e Global Privacy Control non inviano dati propri; Global Privacy Control è attivo in modo
predefinito.

Il programma di installazione per Windows, `Orivon-Setup.exe`, non è il browser: mentre lo esegui, chiede a
`latest.orivon.eth.limo`, `github.com` e `orivonstack.com` la versione più recente e la scarica, senza inviare altro che
la richiesta stessa. Tiene un registro sul tuo computer, nella cartella dei file temporanei, e non lo invia a nessuno.

Non controlliamo che cosa facciano quei server con la connessione. Vedono il tuo indirizzo IP,
come ogni server a cui ti colleghi, e hanno proprie informative sulla privacy.

## Do Not Track e Global Privacy Control

Orivon Browser non ti traccia tra un sito e l'altro e non fa pubblicità. **Global Privacy
Control** è attivo finché non lo spegni nelle Impostazioni: ogni sito che visiti riceve `Sec-GPC: 1`
nelle sue richieste e legge `navigator.globalPrivacyControl` come `true`, e questo gli chiede di
non vendere né condividere i tuoi dati. **Do Not Track** è spento finché non lo attivi; allora il
browser aggiunge `DNT: 1`. La telemetria
di Orivon non guarda quei segnali: segue la scelta sulla telemetria che fai nel browser, che è più
rigorosa, perché è sempre la tua risposta esplicita.

## Modifiche

Quando un messaggio della telemetria cambia, o si aggiunge qualcosa, il numero di versione in alto
aumenta e ti viene chiesto di nuovo. Se un messaggio arriva a contenere di più, un consenso dato con una versione precedente smette di valere: non si invia
nulla finché non rispondi. Se ciò che si aggiunge è separato dai messaggi, per quelli il consenso di prima continua, e solo ciò che è stato aggiunto aspetta la tua risposta. Una segnalazione di problemi non dipende da quel
consenso: lo dai per ogni segnalazione, con la segnalazione intera davanti, quindi un cambiamento
in ciò che contiene è scritto qui e mostrato nel modulo, senza che la versione aumenti.
