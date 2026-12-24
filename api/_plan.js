// Preparazione Moonlight Half Marathon di Jesolo (sabato 15 maggio 2027, gara serale): unica fonte del piano, usata da coach, notifiche e app (/api/plan).
// Obiettivo: chiudere sulle 2 ore (5'41"/km). Settimane da lunedì 14 dicembre 2026, gara sabato 15 maggio 2027 (data dal sito ufficiale).
// Struttura tipo: mar Forza A · gio Corsa di qualità · ven Corsa facile + core · sab Forza B · dom Lungo.
// Lun–mer Andrea ha poco tempo: si corre da giovedì a domenica. Lun e gio sera pallavolo (lavoro). Qualità e lungo mai in giorni consecutivi.

export const RACE = { date: '2027-05-15', name: 'Moonlight Half Marathon di Jesolo', target: '2:00:00', pace: "5'40\"/km" };
export const START = '2026-12-14';

// Ritmi di riferimento (da ricalibrare con il test dei 5 km della settimana 12)
export const PACES = {
  facile: "6'30\"–7'10\"/km o ritmo di conversazione (zona 2)",
  gara: "5'40\"/km (RG)",
  soglia: "5'15\"–5'25\"/km (comodamente duro, frasi di 2–3 parole)",
  brillante: "più veloce del ritmo gara ma sciolto, senza fare fatica vera"
};

// km = volume indicativo della settimana; q = corsa di qualità; e = corsa facile; l = lungo; f = forza
const W = (fase, km, e, q, l, f, nota) => ({ fase, km, e, q, l, f, nota });
export const WEEKS = [
  W('Base', 17, "30' facili", "30' facili + 4 allunghi da 20\"", '7 km facili', 'A e B complete', 'Si riparte: conta la costanza, non il ritmo.'),
  W('Base', 20, "30' facili", "35' facili + 6 allunghi da 20\"", '8 km facili', 'A e B complete', 'Settimana di Natale: se salta una corsa, salta la facile.'),
  W('Base', 22, "35' facili", "35' facili + 6 allunghi da 20\"", '9 km facili', 'A e B complete', 'Vacanze: buona settimana per mettere il lungo con calma.'),
  W('Base · scarico', 17, "30' facili", "30' facili + 4 allunghi", '7 km facili', 'A e B, 2 serie', 'Scarico: esci con energia.'),
  W('Base', 24, "40' facili", "Fartlek: 10' facili, 6 × 1' brillante / 1' piano, 10' facili", '10 km facili', 'A e B complete', 'Prima intensità vera: brillante, non a tutta.'),
  W('Base', 26, "40' facili", "Fartlek: 10' facili, 8 × 1' brillante / 1' piano, 10' facili", '11 km facili', 'A e B complete', ''),
  W('Base', 27, "40' facili", "Salite: 15' facili, 8 × 30\" in salita forte, rientro camminando, 10' facili", '12 km facili', 'A e B complete', 'Le salite sono forza specifica per la corsa.'),
  W('Base · scarico', 21, "35' facili", "Fartlek: 5 × 2' brillante / 2' piano", '9 km facili', 'A e B, 2 serie', 'Scarico.'),
  W('Sviluppo', 29, "40' facili", "Soglia: 15' facili, 3 × 8' a soglia rec. 2', 10' facili", '13 km facili', 'A completa, B ridotta', 'Entra la soglia: è il lavoro che porta alle 2 ore.'),
  W('Sviluppo', 31, "40' facili", "Soglia: 15' facili, 4 × 8' a soglia rec. 2', 10' facili", '14 km facili', 'A completa, B ridotta', ''),
  W('Sviluppo', 32, "45' facili", "Soglia: 15' facili, 3 × 10' a soglia rec. 2', 10' facili", '15 km facili', 'A completa, B ridotta', ''),
  W('Sviluppo · scarico + test', 24, "35' facili", "TEST 5 km: 15' facili, 5 km a tutta su percorso piatto, 10' facili", '11 km facili', 'A e B, 2 serie', 'Test: sotto 26\' sui 5 km le 2 ore sono realistiche; sopra 27\' puntiamo a 2:05–2:10.'),
  W('Specifico', 33, "45' facili", "Ritmo gara: 15' facili, 5 km a RG, 10' facili", '16 km facili', 'A completa, B mantenimento 20\'', 'Da qui il ritmo gara diventa familiare.'),
  W('Specifico', 35, "45' facili", "Ritmo gara: 15' facili, 2 × 4 km a RG rec. 3', 10' facili", '17 km facili', 'A completa, B mantenimento 20\'', ''),
  W('Specifico', 36, "45' facili", "Ritmo gara: 15' facili, 3 × 3 km a RG rec. 2', 10' facili", '16 km con gli ultimi 4 a RG', 'A completa, B mantenimento 20\'', ''),
  W('Specifico · scarico', 26, "35' facili", "Soglia: 15' facili, 4 × 1 km a soglia rec. 90\", 10' facili", '12 km facili', 'A e B, 2 serie', 'Settimana di Pasquetta: scarico.'),
  W('Specifico', 37, "45' facili", "Ritmo gara: 15' facili, 2 × 5 km a RG rec. 3', 10' facili", '18 km facili', 'A completa, B mantenimento 20\'', ''),
  W('Specifico', 37, "50' facili", "Misto: 15' facili, 3 × 2 km a soglia rec. 2', poi 2 km a RG, 10' facili", '16 km progressivi (ultimi 5 a RG)', 'A completa, B mantenimento 20\'', ''),
  W('Specifico', 38, "45' facili", "Ritmo gara: 15' facili, 8 km continui a RG, 10' facili", '19 km facili', 'A completa, B mantenimento 20\'', 'Settimana più lunga del piano. Domenica è il 25 aprile: lungo con calma. Prova gel e colazione della gara.'),
  W('Specifico', 33, "45' facili", "Ritmo gara: 15' facili, 3 × 3 km a RG rec. 2', 10' facili", '15 km facili', 'A completa, B mantenimento 20\'', ''),
  W('Scarico pre-gara', 26, "40' facili", "Ritmo gara: 15' facili, 2 × 3 km a RG rec. 2', 10' facili", '12 km facili', 'Solo A leggera, 2 serie', 'Meno volume, stessa brillantezza.'),
  W('Settimana gara', 12, "20' facili + 4 allunghi", "15' facili, 3 × 1 km a RG rec. 2', 10' facili", 'SABATO SERA: GARA', 'Niente forza, solo mobilità', 'Martedì l\'ultima brillante, giovedì 20\' facili. Dormi il più possibile fino a venerdì. Sabato si corre di sera: pranzo leggero di carboidrati e spuntino 3 ore prima. Primi 5 km a 5\'45", poi RG.')
];

export function shiftKey(k, n) { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const diffDays = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);

// Settimana del piano (1..22) per un giorno YYYY-MM-DD, null fuori dal piano
export function weekOf(k) {
  const d = diffDays(k, START); if (d < 0) return null;
  const i = Math.floor(d / 7); if (i >= WEEKS.length) return null;
  return { n: i + 1, tot: WEEKS.length, ...WEEKS[i], giorniAllaGara: diffDays(RACE.date, k) };
}

// Seduta prevista dal modello settimanale (wd: 0 = domenica)
export function slotOf(wd) { return { 2: 'A', 4: 'Q', 5: 'RUN', 6: 'B', 0: 'LONG', 1: 'VOLLEY' }[wd]; }
export function sessionText(k, wd) {
  const w = weekOf(k); if (!w) return null;
  if (k === RACE.date) return 'GARA: primi 5 km a 5\'45", poi ritmo gara';
  const s = slotOf(wd);
  if (w.n === WEEKS.length) { // settimana gara
    return { 2: w.q, 4: w.e, 5: "Riposo, solo mobilità 10'" }[wd] || null;
  }
  return { A: 'Forza A (' + w.f + ')', B: 'Forza B (' + w.f + ')', Q: w.q, RUN: w.e + ' + core', LONG: 'Lungo: ' + w.l }[s] || null;
}

// Riassunto per il coach AI
export function planContext(k) {
  const w = weekOf(k);
  const head = `Obiettivo: ${RACE.name} (${RACE.date}), chiudere in circa ${RACE.target} = ${RACE.pace}. Ritmi: facile ${PACES.facile}; soglia ${PACES.soglia}; gara ${PACES.gara}.`;
  if (!w) return diffDays(k, START) < 0 ? head + ` La preparazione parte lunedì ${START}.` : head + ' Preparazione conclusa.';
  const next = WEEKS[w.n] ? ` Settimana prossima: ${WEEKS[w.n].fase}, lungo ${WEEKS[w.n].l}.` : '';
  return head + `\nPreparazione mezza: settimana ${w.n} di ${w.tot} (${w.fase}), ${w.giorniAllaGara} giorni alla gara. Volume indicativo ${w.km} km. ` +
    `Sedute della settimana: corsa di qualità «${w.q}»; corsa facile «${w.e}»; lungo «${w.l}»; forza: ${w.f}.` + (w.nota ? ` Nota: ${w.nota}` : '') + next +
    `\nModello: mar Forza A breve, gio qualità, ven facile + core, sab Forza B, dom lungo. Da lunedì a mercoledì ha poco tempo: le corse vanno da giovedì a domenica, salvo un pomeriggio davvero libero in agenda (lun/gio sera allena la pallavolo: la corsa va finita almeno 1 ora prima). Si può spostare in base all'agenda, ma qualità e lungo mai in giorni consecutivi e mai gambe pesanti il giorno prima della qualità o del lungo.`;
}

export const ADAPT = `Adattamento HRV della corsa: verde+ = seduta come da piano (sulla qualità puoi aggiungere 1 ripetizione); verde = come da piano; giallo = la qualità diventa corsa facile di pari durata o -20%, il lungo -25% tutto facile; rosso = niente corsa, camminata 30' + mobilità, e la seduta saltata NON si recupera ammassandola. Se in una settimana ci sono 2 o più giorni gialli/rossi, togli la qualità e tieni il lungo accorciato. Il lungo è la seduta più importante: spostalo di un giorno piuttosto che saltarlo.`;
