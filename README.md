# Andrea · Coach

Web app personale (PWA per iPhone): decisione del giorno, piano adattivo verso la mezza, analisi delle corse, recupero, agenda, alimentazione e Coach AI.

> Il repository contiene dati di salute (`api/_seed.js`): deve restare **privato**.

## Struttura
- `public/` — app statica (index.html, service worker, icone, foto, promemoria.ics)
- `public/motore.js` e `public/piano.js` — tutta la logica del coach: gli stessi file girano nell'app e sul server
- `api/coach.js` — chat: chiama l'API di Anthropic, risponde solo con il codice di sincronizzazione
- `vercel.json` — output in `public/`, header per .ics e service worker

## Deploy
1. Carica il repository su GitHub.
2. Su Vercel: Add New → Project → importa il repository. Framework: Other. Nessun comando di build.
3. Settings → Environment Variables: `ANTHROPIC_API_KEY` = la tua chiave. Facoltativa: `ANTHROPIC_MODEL` (default `claude-sonnet-5-6`, riserva `claude-sonnet-5-5`).
4. Redeploy.

## Su iPhone
- Apri l'indirizzo in Safari → Condividi → Aggiungi alla schermata Home.
- In «Impostazioni», in fondo alla scheda Oggi, tocca «Aggiungi al Calendario» per le notifiche ricorrenti (anche su Apple Watch).

I dati restano nel browser dell'iPhone (localStorage); quelli di Salute e le scelte del piano sono anche nell'archivio Redis, protetti dal codice.

## Quando si cambia l'app
Aumentare insieme `V` in `public/sw.js` e i due `?v=` degli script in `index.html`: la pagina nuova non deve mai usare moduli vecchi rimasti in memoria.

## Le schermate
- **Oggi**: una sola decisione in testata (`MOTORE.decidi`, la stessa frase della notifica), la seduta con ritmo e Watch, poi recupero, settimana a striscia, punto su cui lavorare (domenica sera e lunedì: la revisione), abitudini, impostazioni. Dopo la corsa la scheda della seduta diventa la sua analisi.
- **Analisi**: stima contro le 2 ore e cosa manca (`MOTORE.limiti`), ritmo a 140 battiti, km fatti contro previsti, ogni corsa con il suo giudizio, revisione della settimana, zone e test, HRV, peso.

## Sincronizzazione automatica con Apple Salute
1. Vercel → progetto → Storage → Create → Upstash Redis (piano gratuito) → collega al progetto e fai Redeploy.
2. Health Auto Export → Automazioni → REST API: URL `https://<app>/api/health`, header `Authorization: Bearer <codice>`, formato JSON v2, aggregazione per giorno.
3. Nell'app: scheda Oggi → «Impostazioni» → incolla lo stesso codice.

## Comando Rapido (gratuito, senza Health Auto Export)
Ogni mattina un Comando Rapido di iPhone legge Apple Salute e fa `POST /api/health` con header `Authorization: Bearer <codice>` e corpo JSON:

```json
{ "fonte": "comando-rapido", "data": "2026-12-09",
  "hrv_notte": [42, 48, 39], "hrv_mattino": 55, "fc_riposo": 52, "fc_sonno": 56, "resp": 14.5,
  "sonno_min": 384, "profondo_min": 48, "rem_min": 80, "sveglio_min": 35,
  "passi": 9512, "esercizio_min": 35,
  "allenamenti": [{ "tipo": "Running", "data": "2026-12-08", "durata_min": 47, "km": 7.6, "fc_media": 149 }] }
```
Tutti i campi sono facoltativi; i numeri possono arrivare come testo con la virgola. Passi ed esercizio vengono assegnati a ieri.
`hrv_mattino` è la misura con Respira 1' sull'Apple Watch: dopo 5 mattine in 2 settimane diventa l'HRV di riferimento (le due serie non si mescolano).

**Sonno.** Sull'iPhone la prima azione «Sonno» del comando ha perso il filtro «Core», quindi manda tutte le fasi, con un limite (40 pezzi nella versione installata; meglio toglierlo e rimettere il filtro Valore = Principale). Se il limite è raggiunto le prime ore mancano: il server le ricostruisce dall'inizio della respirazione notturna e dai minuti da sveglio, e segna `sleepStima` = 1. Se arrivano tutte le fasi ma non la veglia, il totale è in eccesso: `sleepStima` = 2, e non sostituisce mai un dato esatto. «A letto» non conta come sonno. La FC a riposo si salva nel giorno in cui Apple l'ha calcolata.

**Controlli a qualsiasi ora.** Ogni avvio di «Coach» salva un controllo in `checks` con l'ora vera della misura (`{ t, hrv, fc }`), senza toccare la notte. È «misura del mattino» (`hrvMat`, `hrvMatT`) solo tra le 4 e le 11, entro 3 ore dal risveglio e prima di allenarsi; vale la prima. «Prima», «dopo» e «durante» li ricava `MOTORE.controlli` dagli allenamenti del Watch (finestra di 3 ore). Il vecchio campo `hrvAM`, senza ora, non è più usato. Il comando riceve un testo breve; con `?json=1` il dettaglio tecnico.
Controllo dell'ultimo invio (solo nomi delle metriche, nessun valore): `/api/health?check=1`.

## Piano mezza maratona
`public/piano.js` è l'unica fonte del piano (22 settimane dal 14 dicembre 2026, Moonlight Half Marathon di Jesolo sabato 15 maggio 2027, obiettivo circa 2:00). Lo stesso file gira nell'app e sul server (`api/_plan.js` è solo un ponte), quindi app, Watch, notifiche e chat mostrano la stessa seduta.

- `sedute(settimana, ctx)`: contenuto delle sedute. Il lungo non supera mai di oltre 2 km il più lungo degli ultimi 28 giorni.
- `pianifica(...)`: mette le sedute nei giorni usando agenda, vincoli e recupero. Regole fisse, nessuna IA: ciò che è fatto resta bloccato, a parità di dati il risultato è identico.
- `adatta(...)`: versione della seduta di oggi secondo recupero, energia e fastidi. Dolore medio o forte: niente corsa. Dopo le 18, con recupero parziale e il lungo domani, una corsa facile si può saltare.
- `api/stato.js`: salva scelte, test e testi delle sedute (Redis `coach:stato`), letti da `api/notify.js` e `api/health.js`.
- La chat può solo chiedere spostamenti con lo strumento `modifica_piano`; li applica l'app.

## Strava
1. strava.com/settings/api → crea un'applicazione (gratuita). "Dominio di callback per l'autorizzazione": `personal-weld-mu.vercel.app`.
2. Vercel → progetto → Settings → Environment Variables: `STRAVA_CLIENT_ID` e `STRAVA_CLIENT_SECRET`, poi Redeploy.
3. App → scheda Oggi → «Impostazioni» → «Collega Strava». Le attività degli ultimi 21 giorni vengono importate a ogni aggiornamento (al massimo ogni 20 minuti) nel campo `strava` di ogni giorno.

## Analisi degli allenamenti e Apple Watch

- `MOTORE.stato`: carico seduta = ore × (FC/soglia)² × 100 (forza: dalla fatica 1–10); fitness 42 gg, fatica 7 gg, forma; confronto con la settimana più pesante dell'ultimo mese; intensità; stima della mezza.
- `MOTORE.analizza`: giudizio di una corsa contro ciò che era previsto (zona facile, distanza, ritmo, regolarità, tenuta, ritmo a 140 battiti) e una sola cosa da fare la prossima volta. I km con una fermata restano fuori: fermo visto dal Watch (terzo valore di `sp`), km più lento della mediana di oltre l'8%, o punto del percorso dove si rallenta quasi sempre (`kmLento`).
- `MOTORE.passoRif`: ritmo riportato a 140 battiti con la riserva cardiaca (riposo 50). Si guarda la mediana, non la singola corsa.
- `MOTORE.recupero`: HRV (ln, 7 giorni contro 60), battiti a riposo e sonno; la zona nasce da segnali concordi.
- Il comando «Allenamento» riceve subito l'analisi in testo; con `?json=1` il dettaglio tecnico.
- `api/workout.js` + `api/_watchfile.js`: creano il file `.workout` della corsa del giorno, da aprire sull'iPhone e aggiungere al Watch. Il link vale 24 ore e non contiene dati personali.
- `api/_seed.js`: storico da Apple Salute, unito una volta per versione.
