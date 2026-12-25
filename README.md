# Andrea · Coach

Web app personale (PWA per iPhone) con check-in giornaliero, piano di allenamento adattivo, alimentazione, progressi e Coach AI.

## Struttura
- `public/` — app statica (index.html, service worker, icone, foto, promemoria.ics)
- `api/coach.js` — funzione serverless Vercel che chiama l'API di Anthropic
- `vercel.json` — output in `public/`, header per .ics e service worker

## Deploy
1. Carica il repository su GitHub.
2. Su Vercel: Add New → Project → importa il repository. Framework: Other. Nessun comando di build.
3. Settings → Environment Variables: `ANTHROPIC_API_KEY` = la tua chiave. Facoltativa: `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`).
4. Redeploy.

## Su iPhone
- Apri l'indirizzo in Safari → Condividi → Aggiungi alla schermata Home.
- Nella card «Promemoria» tocca «Aggiungi al Calendario» per le notifiche ricorrenti (anche su Apple Watch).

I dati restano nel browser dell'iPhone (localStorage).

## Sincronizzazione automatica con Apple Salute
1. Vercel → progetto → Storage → Create → Upstash Redis (piano gratuito) → collega al progetto e fai Redeploy.
2. Health Auto Export → Automazioni → REST API: URL `https://<app>/api/health`, header `Authorization: Bearer <codice>`, formato JSON v2, aggregazione per giorno.
3. Nell'app: card Readiness → «Sincronizzazione automatica» → incolla lo stesso codice.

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
- `adatta(...)`: versione gialla/rossa della seduta di oggi.
- `api/stato.js`: salva scelte, test e testi delle sedute (Redis `coach:stato`), letti da `api/notify.js` e `api/health.js`.
- La chat può solo chiedere spostamenti con lo strumento `modifica_piano`; li applica l'app.

## Strava
1. strava.com/settings/api → crea un'applicazione (gratuita). "Dominio di callback per l'autorizzazione": `personal-weld-mu.vercel.app`.
2. Vercel → progetto → Settings → Environment Variables: `STRAVA_CLIENT_ID` e `STRAVA_CLIENT_SECRET`, poi Redeploy.
3. App → card Readiness → «Collega Strava». Le attività degli ultimi 21 giorni vengono importate a ogni aggiornamento (al massimo ogni 20 minuti) nel campo `strava` di ogni giorno.

## Analisi degli allenamenti e Apple Watch

- `public/motore.js`: motore unico (app e server). Carico seduta = ore × (FC/soglia)² × 100 (forza: dalla fatica 1–10); fitness 42 gg, fatica 7 gg, forma, rapporto acuto/cronico, distribuzione dell'intensità, deriva cardiaca, efficienza, stima della mezza, lettura di ogni seduta.
- `api/workout.js` + `api/_watchfile.js`: creano il file `.workout` della corsa del giorno, da aprire sull'iPhone e aggiungere al Watch. Il link vale 24 ore e non contiene dati personali.
- `api/_seed.js`: storico da Apple Salute, unito una volta per versione.
