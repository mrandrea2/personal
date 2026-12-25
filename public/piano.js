// Il piano per la mezza di Jesolo e il «regista» che lo mette nei giorni giusti.
// Unica fonte per app, notifiche, Watch e coach in chat (window.PIANO nel browser, import '../public/piano.js' sul server).
// Regole del regista: ciò che è fatto è bloccato; si spostano solo le sedute future; a parità di dati il risultato è sempre lo stesso.
(function (G) {
  'use strict';
  var M = G.MOTORE;
  var RACE = { date: '2027-05-15', name: 'Moonlight Half Marathon di Jesolo', target: '2:00:00', pace: "5'40\"/km" };
  var START = '2026-12-14';
  var shift = M.shift;
  function wday(k) { return new Date(k + 'T12:00:00Z').getUTCDay(); }
  function diff(a, b) { return Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000); }
  function lunedi(k) { return shift(k, -((wday(k) + 6) % 7)); }

  // f = fase, q/e/l = qualità, facile, lungo; t = titolo della qualità; s = a cosa serve; ls = scopo del lungo; w = serie di forza; n = nota del preparatore
  var S = function (f, t, s, q, e, l, w, n, ls) { return { fase: f, qt: t, qs: s, q: q, e: e, l: l, serie: w, nota: n || '', ls: ls || '' }; };
  var WEEKS = [
    S('Rientro', 'Facile con allunghi', 'Gambe sciolte senza affaticarti.', "30' facili + 4 allunghi da 20\"", "30' facili", '7 km facili', 3, 'Si riparte: conta la costanza, non il ritmo.'),
    S('Rientro', 'Facile con allunghi', 'Gambe sciolte senza affaticarti.', "30' facili + 4 allunghi da 20\"", "25' facili", '7 km facili', 3, 'Settimana di Natale: due corse vere bastano.'),
    S('Base', 'Facile con allunghi', 'Allunghi: forza e tecnica di corsa a costo quasi zero.', "30' facili + 6 allunghi da 20\"", "30' facili", '8 km facili', 3, 'Vacanze: sfrutta le mattine, ma tieni i ritmi facili davvero.'),
    S('Base', 'Salite brevi', 'Rinforzano tendini e polpacci prima dei lavori veloci.', "Salite: 15' facili, 6 × 20\" in salita forte, rientro camminando, 15' facili", "35' facili", '9 km facili', 3, 'Riparte la scuola: se una seduta salta, salta la forza B, non il lungo.'),
    S('Base', 'Fartlek', 'Riabitua il fiato alla velocità, senza guardare il passo.', "Fartlek: 10' facili, 8 × 1' brillante / 1' piano, 10' facili", "35' facili", '10 km facili', 3, 'Prima intensità vera: brillante, mai a tutta.'),
    S('Scarico + test', 'Test di soglia', 'Fissa i tuoi ritmi veri: da qui il piano usa i tuoi numeri.', "TEST SOGLIA: 15' facili, 30' a tutta uniforme, 10' facili", "25' facili", '8 km facili', 2, 'Settimana leggera apposta: arriva riposato. Se dormi male la notte prima, sposta il test.'),
    S('Sviluppo', 'Soglia 4 × 5 minuti', 'La soglia è il lavoro che ti porta alle 2 ore.', "Soglia: 15' facili, 4 × 5' a soglia rec. 90\", 10' facili", "40' facili", '11 km facili', 3, 'Comodamente duro: devi poter dire 2–3 parole.'),
    S('Sviluppo', 'Soglia 3 × 8 minuti', 'Più minuti a soglia, stesso ritmo.', "Soglia: 15' facili, 3 × 8' a soglia rec. 2', 10' facili", "40' facili", '12 km facili', 3),
    S('Sviluppo', 'Soglia 3 × 10 minuti', '30 minuti totali a soglia: è il volume che conta.', "Soglia: 15' facili, 3 × 10' a soglia rec. 2', 10' facili", "40' facili", '13 km facili', 3, 'Dal lungo di questa settimana porta acqua.'),
    S('Scarico', 'Fartlek leggero', 'Tiene viva la gamba mentre recuperi.', "Fartlek: 10' facili, 6 × 1' brillante / 1' piano, 10' facili", "30' facili", '9 km facili', 2, 'Scarico: devi finire la settimana con voglia di correre.'),
    S('Sviluppo', 'Ripetute 5 × 3 minuti', 'Alza il motore: rende più facile il ritmo gara.', "Ripetute: 15' facili, 5 × 3' forte rec. 2', 10' facili", "40' facili", '14 km facili', 3),
    S('Sviluppo', 'Soglia 2 × 15 minuti', 'Blocchi lunghi: impari a tenere.', "Soglia: 15' facili, 2 × 15' a soglia rec. 3', 10' facili", "45' facili", '15 km facili', 3, 'Nel lungo prova il primo gel, verso il 50° minuto.'),
    S('Sviluppo', 'Ripetute 5 × 1 km', 'Ultimo lavoro di potenza prima della parte specifica.', "Ripetute: 15' facili, 5 × 1 km forte rec. 2', 10' facili", "45' facili", '16 km facili', 3),
    S('Scarico + test', 'Facile con allunghi', 'Arriva fresco al test di fine settimana.', "25' facili + 4 allunghi da 20\"", "25' facili", "TEST 10 km: 15' facili, 10 km a tutta uniforme, 10' facili", 2, 'Se c\'è una 10 km vicino a casa, usala come test. Dice se correre per le 2 ore o per un tempo più prudente.', 'Il test più sincero per la mezza.'),
    S('Specifico', 'Ritmo gara 2 × 4 km', 'Il ritmo gara deve diventare familiare.', "Ritmo gara: 15' facili, 2 × 4 km a RG rec. 3', 10' facili", "40' facili", '15 km facili', 2, 'Domenica è Pasqua: metti il lungo sabato o lunedì, senza ansia.'),
    S('Specifico', 'Soglia 3 × 10 minuti', 'Tiene alta la soglia mentre sale il ritmo gara.', "Soglia: 15' facili, 3 × 10' a soglia rec. 2', 10' facili", "45' facili", '16 km con gli ultimi 4 a RG', 2, 'Primo lungo con finale a ritmo gara: parti molto piano.', 'Impari a correre a ritmo gara con le gambe già stanche.'),
    S('Specifico', 'Ritmo gara 3 × 3 km', 'Più ritmo gara, con recuperi brevi.', "Ritmo gara: 15' facili, 3 × 3 km a RG rec. 2', 10' facili", "45' facili", '18 km facili', 2, 'La gara è di sera: se puoi, fai una corsa facile tra le 19 e le 20.'),
    S('Scarico', 'Fartlek leggero', 'Recupero prima dell\'ultimo blocco.', "Fartlek: 10' facili, 6 × 1' brillante / 1' piano, 10' facili", "35' facili", '12 km facili', 2, 'Dormi di più appena puoi: qui si assorbe il lavoro.'),
    S('Specifico', 'Ritmo gara continuo', 'La prova generale del ritmo: 8 km senza fermarti.', "Ritmo gara: 15' facili, 8 km continui a RG, 10' facili", "40' facili", '19 km facili', 2, 'Settimana più impegnativa. Nel lungo prova tutto: scarpe, gel ogni 35\', cena della sera prima.', 'Il lungo più lungo: dopo questo la distanza non fa più paura.'),
    S('Specifico', 'Soglia 3 × 8 minuti', 'Richiamo di soglia, senza scavare.', "Soglia: 15' facili, 3 × 8' a soglia rec. 2', 10' facili", "40' facili", '16 km progressivi (ultimi 6 a RG)', 2, 'Ultimo lungo impegnativo. Fallo nel tardo pomeriggio, se riesci: la gara è di sera.', 'Ultima simulazione: finale lungo a ritmo gara.'),
    S('Scarico pre-gara', 'Ritmo gara 2 × 3 km', 'Meno volume, stessa brillantezza.', "Ritmo gara: 15' facili, 2 × 3 km a RG rec. 2', 10' facili", "30' facili", '11 km facili', 1, 'Da qui non si guadagna più forma, si guadagna freschezza. Resisti alla tentazione di aggiungere.'),
    S('Settimana gara', 'Richiamo a ritmo gara', 'Accende le gambe senza stancarle.', "Richiamo: 15' facili, 3 × 1 km a RG rec. 2', 10' facili", "20' facili + 4 allunghi da 20\"", 'GARA', 0, 'Dormi il più possibile fino a venerdì. Sabato si corre di sera: pranzo leggero di carboidrati, spuntino già provato 3 ore prima.')
  ];

  // Forza con quello che hai in casa: un manubrio da 16 kg, uno da 8, elastici, fitball, funicella. {s} = serie
  var FORZA = {
    base: {
      A: ['Gambe e spinta', 25, ['Goblet squat 16 kg · {s} × 10, scendi in 3 secondi', 'Stacco rumeno a una gamba 16 kg · {s} × 8 per gamba', 'Piegamenti · {s} × 8–12', 'Polpaccio a una gamba sul gradino · {s} × 12–15 per gamba', 'Plank laterale · 2 × 30" per lato']],
      B: ['Core, parte alta e piede', 20, ['Rematore 16 kg · {s} × 10 per lato', 'Lento avanti a un braccio, 8 o 16 kg · {s} × 8 per lato', 'Leg curl sul fitball · {s} × 10', 'Dead bug · 2 × 8 per lato', 'Funicella leggera · 4 × 30"']]
    },
    sviluppo: {
      A: ['Gambe monopodaliche', 25, ['Affondo bulgaro 16 kg · {s} × 8 per gamba', 'Stacco rumeno a una gamba 16 kg · {s} × 10 per gamba', 'Piegamenti · {s} × 10–15', 'Soleo: polpaccio a ginocchio piegato, 16 kg · {s} × 15 per gamba', 'Saltelli a caviglie rigide · 3 × 20']],
      B: ['Core, parte alta e piede', 20, ['Rematore 16 kg · {s} × 12 per lato', 'Lento avanti a un braccio · {s} × 10 per lato', 'Ponte glutei a una gamba · {s} × 10 per gamba', 'Plank con tocco spalla · 3 × 20', 'Funicella · 5 × 40"']]
    },
    specifico: {
      A: ['Mantenimento gambe', 20, ['Affondo bulgaro 16 kg · 2 × 8 per gamba', 'Stacco rumeno a una gamba 16 kg · 2 × 8 per gamba', 'Polpaccio a una gamba · 2 × 15 per gamba', 'Saltelli a caviglie rigide · 3 × 20', 'Plank laterale · 2 × 40" per lato']],
      B: ['Core e parte alta', 15, ['Rematore 16 kg · 2 × 12 per lato', 'Lento avanti a un braccio · 2 × 10 per lato', 'Dead bug · 2 × 10 per lato', 'Plank · 2 × 45"']]
    },
    gara: { A: ['Richiamo leggero', 15, ['Goblet squat 16 kg · 2 × 8, facili', 'Ponte glutei · 2 × 10', 'Polpaccio · 2 × 12', 'Plank · 2 × 30"']] }
  };

  function weekOf(k) {
    var d = diff(k, START); if (d < 0) return null; var i = Math.floor(d / 7); if (i >= WEEKS.length) return null;
    return Object.assign({ n: i + 1, tot: WEEKS.length, giorniAllaGara: diff(RACE.date, k), lun: shift(START, i * 7) }, WEEKS[i]);
  }
  function soloFacile(t) { return !/soglia|SOGLIA|RG|brillante|forte|tutta/.test(t); }
  function kmTesto(t) { var b = M.passiDaTesto(t, M.bersagli({}, null)); return b ? M.kmPassi(b) : 0; }

  // Le sedute della settimana, già proporzionate a quello che hai corso davvero nelle ultime 4 settimane
  function sedute(w, ctx) {
    ctx = ctx || {}; var out = {}, fz = w.n >= 21 ? 'gara' : w.n >= 15 ? 'specifico' : w.n >= 7 ? 'sviluppo' : 'base';
    var forza = function (id) { var x = FORZA[fz][id]; if (!x || !w.serie) return null; return { id: id, tipo: 'forza', titolo: 'Forza ' + id + ' · ' + x[0], min: x[1], righe: x[2].map(function (r) { return r.replace('{s}', w.serie); }), scopo: id === 'A' ? 'Protegge ginocchia e tendini e rende la corsa più economica.' : 'Busto e piedi forti: tieni la postura negli ultimi chilometri.' }; };
    var corsa = function (id, titolo, testo, scopo) { var b = M.passiDaTesto(testo, M.bersagli(ctx.run || {}, ctx.stato)); return { id: id, tipo: 'corsa', titolo: titolo, testo: testo, scopo: scopo, passi: b, min: b ? M.durataPassi(b) : 45, km: b ? M.kmPassi(b) : 0, facile: soloFacile(testo), test: /^TEST/.test(testo), lavoro: M.minutiLavoro(b) }; };
    if (w.n < WEEKS.length) {
      var lt = w.l, tetto = null;
      if (ctx.lungo28 != null) { // il lungo cresce al massimo di 2 km rispetto al più lungo delle ultime 4 settimane
        tetto = Math.max(6, Math.floor(ctx.lungo28 + 2)); var kmL = kmTesto(w.l); if (kmL > tetto + 0.5 && !/TEST/.test(w.l)) lt = tetto + ' km facili'; else tetto = null;
      }
      out.LONG = corsa('LONG', /TEST/.test(lt) ? 'Test 10 km' : 'Lungo ' + lt.replace(/ facili$/, ''), lt, w.ls || 'La seduta più importante della settimana: costruisce la resistenza.');
      if (tetto) out.LONG.motivo = 'Ridotto a ' + tetto + ' km: negli ultimi 28 giorni il più lungo è stato di ' + String(M.r1(ctx.lungo28)).replace('.', ',') + ' km.';
      if (ctx.rientro && !soloFacile(w.q)) { out.Q = corsa('Q', 'Facile con allunghi', "30' facili + 4 allunghi da 20\"", 'Nelle ultime due settimane hai corso poco: prima ritrovi continuità, poi intensità.'); out.Q.motivo = 'Qualità rimandata: poche corse nelle ultime due settimane.'; }
      else out.Q = corsa('Q', w.qt, w.q, w.qs);
      out.RUN = corsa('RUN', 'Corsa facile', w.e, 'Tanta base, poca fatica: è qui che cresce la resistenza.');
    } else { out.Q = corsa('Q', w.qt, w.q, w.qs); out.RUN = corsa('RUN', 'Sgambata', w.e, 'Solo per tenere le gambe sveglie.'); }
    var A = forza('A'), B = forza('B'); if (A) out.A = A; if (B) out.B = B;
    return out;
  }
  // Se la settimana si stringe si rinuncia dal fondo: lungo, qualità, forza A, facile, forza B
  var VALORE = { LONG: 70, Q: 42, A: 27, RUN: 24, B: 9 };
  var PREF = { // domenica … sabato
    LONG: [7, -14, -14, -14, -6, -5, 5], Q: [-8, -6, 2, 1, 7, 2, -2], RUN: [0, -4, 1, 0, 1, 3, 5], A: [-6, 1, 6, 3, -3, 0, -4], B: [-3, 1, 1, 3, -2, 5, 0]
  };
  var ABIT = { 1: null, 2: 'A', 3: null, 4: 'Q', 5: 'B', 6: 'RUN', 0: 'LONG' };

  // Orario consigliato dentro le finestre libere (minuti dalla mezzanotte)
  function orario(finestre, min, tipo, festivo) {
    var need = min + (tipo === 'corsa' ? 30 : 10), pref = tipo === 'corsa' ? (festivo ? 9 * 60 : 14 * 60) : (festivo ? 10 * 60 : 18 * 60), best = null;
    (finestre || []).forEach(function (w) {
      var a = Math.max(w[0], tipo === 'corsa' ? 7 * 60 : 6 * 60 + 30), b = Math.min(w[1], tipo === 'corsa' ? 20 * 60 + 30 : 21 * 60 + 45);
      for (var t = Math.ceil(a / 15) * 15; t + need <= b; t += 15) { var c = Math.abs(t - pref) + (tipo === 'corsa' && t > 17 * 60 ? 60 : 0) + (tipo === 'corsa' && !festivo && t < 8 * 60 ? 120 : 0); if (!best || c < best.c) best = { c: c, t: t }; }
    });
    return best ? { da: best.t, a: best.t + min } : null;
  }

  // Finestre libere del giorno. eventi = [{ da, a, tipo }] in minuti; tipo: lavoro | volley | sofia | altro
  // La pallavolo è lavoro: la corsa finisce almeno un'ora prima. Quando Jessica è fuori Andrea è a casa con Sofia: forza sì, corsa no.
  function disponibilita(eventi, k, festa, adesso) {
    var libere = function (l) {
      l = l.sort(function (a, b) { return a[0] - b[0]; }); var cur = Math.max(6 * 60 + 30, adesso || 0), out = [];
      l.forEach(function (x) { if (x[0] - cur >= 20) out.push([cur, x[0]]); cur = Math.max(cur, x[1]); }); if (22 * 60 - cur >= 20) out.push([cur, 22 * 60]); return out;
    };
    var wk = wday(k) === 0 || wday(k) === 6, mattina = eventi.some(function (e) { return (e.tipo === 'lavoro' || e.tipo === 'volley') && e.da < 13 * 60; });
    return { festivo: !!festa || wk || !mattina,
      corsa: libere(eventi.map(function (e) { return [e.da - (e.tipo === 'volley' ? 60 : 15), e.a + 15]; })),
      forza: libere(eventi.filter(function (e) { return e.tipo !== 'sofia'; }).map(function (e) { return [e.da - (e.tipo === 'volley' ? 45 : 10), e.a + 10]; })) };
  }

  // Abbina ciò che è stato fatto alle sedute previste
  function fatte(lun, giorni, S, prima, fissi, chiusa) {
    // una seduta che Andrea ha messo in un giorno successivo resta lì: la corsa già fatta non la «consuma»
    var out = {}, preso = {}, dopo = function (id, k) { return Object.keys(fissi || {}).some(function (q) { return q > k && q <= shift(lun, 6) && fissi[q] === id; }); };
    for (var i = 0; i < 7; i++) {
      var k = shift(lun, i); (giorni[k] || []).forEach(function (l) {
        var id = null, prev = l.sess || (fissi && fissi[k]) || (prima && prima[k]) || ABIT[wday(k)];
        if (l.tipo === 'corsa' && l.min >= 12) {
          if (prev === 'LONG' && S.LONG && !preso.LONG && ((l.km || 0) >= S.LONG.km * 0.7 || l.min >= S.LONG.min * 0.7)) id = 'LONG';
          else if (prev === 'Q' && S.Q && !preso.Q) id = 'Q';
          else if (S.LONG && !preso.LONG && (l.km || 0) >= Math.max(8, S.LONG.km * 0.9)) id = 'LONG';
          else id = !preso.RUN && S.RUN ? 'RUN' : S.Q && !preso.Q && S.Q.facile ? 'Q' : 'EXTRA';
        } else if (l.tipo === 'forza' && l.min >= 12) id = prev === 'B' && S.B && !preso.B ? 'B' : S.A && !preso.A ? 'A' : S.B && !preso.B ? 'B' : 'EXTRA';
        else if (l.min >= 25) id = 'SPORT';
        if ((id === 'LONG' || id === 'RUN') && dopo(id, k)) id = S.Q && S.Q.facile && !preso.Q ? 'Q' : id === 'LONG' && S.RUN && !preso.RUN && !dopo('RUN', k) ? 'RUN' : 'EXTRA';
        if (id) { if (id !== 'EXTRA' && id !== 'SPORT') preso[id] = k; if (!out[k] || out[k] === 'EXTRA' || id === 'LONG' || id === 'Q') out[k] = id; }
      });
    }
    // a settimana finita, senza un lungo riconosciuto, vale la corsa più lunga se è quasi quella prevista
    if (chiusa && S.LONG && !preso.LONG) {
      var mx = null; Object.keys(out).forEach(function (k) { if (out[k] === 'Q') return; (giorni[k] || []).forEach(function (l) { if (l.tipo === 'corsa' && (l.km || 0) >= S.LONG.km * 0.85 && (!mx || l.km > mx.km)) mx = { k: k, km: l.km }; }); });
      if (mx) { var era = out[mx.k]; if (preso[era] === mx.k) delete preso[era]; out[mx.k] = 'LONG'; preso.LONG = mx.k; }
    }
    return { giorni: out, sedute: preso };
  }

  // Il regista. x = { lun, oggi, ora, giorni, agenda, vincoli, fissi, prima, zona, ctx }
  // agenda[k] = { corsa:[[da,a]…], forza:[[da,a]…], festivo } · vincoli[k] = { tipo:'no'|'sport', nome } · fissi[k] = id · prima[k] = id assegnato in precedenza
  function pianifica(x) {
    var w = weekOf(x.lun); if (!w) return null;
    var S = sedute(w, x.ctx), F = fatte(x.lun, x.giorni || {}, S, x.prima, x.fissi, x.oggi > shift(x.lun, 6)), V = x.vincoli || {}, P = x.fissi || {}, A = x.agenda || {}, pr = x.prima || {};
    var giorni = {}, liberi = [], rest = ['LONG', 'Q', 'A', 'RUN', 'B'].filter(function (id) { return S[id] && !F.sedute[id]; });
    for (var i = 0; i < 7; i++) {
      var k = shift(x.lun, i), g = { k: k, id: null };
      if (k === RACE.date) { g.id = 'GARA'; g.stato = 'previsto'; }
      else if (F.giorni[k]) { g.id = F.giorni[k]; g.stato = 'fatto'; if (g.id === 'SPORT' && V[k] && V[k].nome) g.nome = V[k].nome; }
      else if (k < x.oggi) { g.id = pr[k] && S[pr[k]] ? pr[k] : null; g.stato = g.id ? 'saltato' : 'riposo'; }
      else if (V[k]) { g.id = V[k].tipo === 'sport' ? 'SPORT' : null; g.stato = V[k].tipo === 'sport' ? 'sport' : 'bloccato'; g.nome = V[k].nome; }
      else { g.stato = 'libero'; liberi.push(k); }
      giorni[k] = g;
    }
    if (w.n === WEEKS.length) { // settimana gara: sedute a giorni fissi
      liberi.forEach(function (k) { var d = wday(k), id = d === 2 ? 'Q' : d === 4 ? 'RUN' : null; if (id && rest.indexOf(id) >= 0) { giorni[k].id = id; giorni[k].stato = 'previsto'; } else giorni[k].stato = 'riposo'; });
      return fine(w, S, F, giorni, [], x);
    }
    // sedute fissate a mano: prima quelle
    var usate = {};
    liberi.slice().forEach(function (k) { var id = P[k]; if (id && S[id] && rest.indexOf(id) >= 0 && !usate[id]) { usate[id] = k; giorni[k].id = id; giorni[k].stato = 'previsto'; giorni[k].fisso = true; liberi.splice(liberi.indexOf(k), 1); } });
    rest = rest.filter(function (id) { return !usate[id]; });
    var tipoDi = function (k, m) { return m[k] || (giorni[k] ? giorni[k].id : null) || (x.fuori && x.fuori[k]) || null; };
    var orari = {};
    var singolo = function (id, k) {
      var ag = A[k], s = S[id], fest = ag ? ag.festivo : (wday(k) === 0 || wday(k) === 6), v = PREF[id][wday(k)];
      if (ag && ag.festivo && s.tipo === 'corsa' && wday(k) > 0 && wday(k) < 6) v = Math.max(v, id === 'LONG' ? 3 : 3);
      if (ag) { var o = orario(s.tipo === 'corsa' ? ag.corsa : ag.forza, s.min, s.tipo, fest); if (!o) return null; orari[id + k] = o; }
      if (id === 'Q' && !s.facile && (x.fragile || (x.zona === 'red' && diff(k, x.oggi) < 2))) return null; // dopo giorni di fatica la qualità non si recupera
      if (k === x.oggi && x.ora >= 1200 && pr[k] !== id) return null; // dopo le 20 non si aggiunge niente di nuovo a oggi
      if (k === x.oggi) { if (x.zona === 'red') return null; if (x.zona === 'yellow' && (id === 'Q' && !s.facile || id === 'LONG')) v -= 12; }
      if (pr[k] === id) v += 3; // non cambiare senza motivo
      return v;
    };
    var val = {}; rest.forEach(function (id) { val[id] = {}; liberi.forEach(function (k) { val[id][k] = singolo(id, k); }); });
    var ordine = {}; rest.forEach(function (id) { ordine[id] = liberi.slice().sort(function (a, b) { return (val[id][b] == null ? -99 : val[id][b]) - (val[id][a] == null ? -99 : val[id][a]) || (a < b ? -1 : 1); }); });
    var duro = function (id) { return id === 'LONG' || id === 'SPORT' || id === 'GARA' || (id === 'Q' && !S.Q.facile); };
    var corre = function (id) { return id === 'LONG' || id === 'Q' || id === 'RUN' || id === 'GARA'; };
    var insieme = function (m) {
      var p = 0, serie = 0;
      for (var i = -2; i < 8; i++) {
        var k = shift(x.lun, i), a = tipoDi(k, m), b = tipoDi(shift(k, 1), m);
        if (duro(a) && duro(b)) p -= (a === 'SPORT' || b === 'SPORT') ? 14 : 45;
        if ((a === 'LONG' && b === 'Q') || (a === 'Q' && b === 'LONG')) p -= 18;
        if (a === 'A' && (b === 'LONG' || (b === 'Q' && !S.Q.facile))) p -= 7; // niente gambe pesanti il giorno prima
        if (a === 'LONG' && b === 'A') p -= 2;
        serie = corre(a) ? serie + 1 : 0; if (serie >= 3) p -= 9;
      }
      return p;
    };
    var best = null, resto = []; for (var q = rest.length; q >= 0; q--) resto[q] = q === rest.length ? 0 : resto[q + 1] + Math.max.apply(null, [-VALORE[rest[q]]].concat(liberi.map(function (k) { var v = val[rest[q]][k]; return v == null ? -99 : v; })));
    (function prova(i, m, tot, occ) {
      if (best && tot + resto[i] <= best.t) return; // le penalità possono solo abbassare il totale
      if (i === rest.length) { var t = tot + insieme(m); if (!best || t > best.t + 1e-9) best = { t: t, m: Object.assign({}, m) }; return; }
      var id = rest[i];
      ordine[id].forEach(function (k) { if (occ[k] || val[id][k] == null) return; m[k] = id; occ[k] = 1; prova(i + 1, m, tot + val[id][k], occ); delete m[k]; delete occ[k]; });
      prova(i + 1, m, tot - VALORE[id], occ);
    })(0, {}, 0, {});
    Object.keys(best.m).forEach(function (k) { giorni[k].id = best.m[k]; giorni[k].stato = 'previsto'; usate[best.m[k]] = k; });
    Object.keys(giorni).forEach(function (k) { var g = giorni[k]; if (g.stato === 'libero') g.stato = 'riposo'; if (g.stato === 'previsto' && g.id && S[g.id]) { var ag = A[k], s = S[g.id]; var o = orari[g.id + k] || (ag && orario(s.tipo === 'corsa' ? ag.corsa : ag.forza, s.min, s.tipo, ag.festivo)); if (o) g.quando = o; else if (ag && g.fisso) g.avviso = 'In agenda non vedo uno spazio di ' + s.min + "': controlla l'orario."; } });
    return fine(w, S, F, giorni, rest.filter(function (id) { return !usate[id]; }), x);
  }
  function fine(w, S, F, giorni, fuori, x) {
    var ids = Object.keys(giorni).sort();
    ids.forEach(function (k, i) { var a = giorni[k], b = giorni[ids[i + 1]]; if (b && a.stato === 'previsto' && b.stato === 'previsto' && ((a.id === 'Q' && b.id === 'LONG') || (a.id === 'LONG' && b.id === 'Q'))) b.avviso = 'Qualità e lungo attaccati: tieni facile il secondo giorno.'; });
    var km = 0; ['LONG', 'Q', 'RUN'].forEach(function (id) { if (S[id]) km += S[id].km; });
    return { w: w, sedute: S, fatte: F.sedute, giorni: giorni, fuori: fuori, km: Math.round(km), corse: ['LONG', 'Q', 'RUN'].filter(function (id) { return S[id]; }).length };
  }

  // La seduta del giorno, adattata a come stai. zona: push | green | yellow | red | none (già comprensiva di check-in e fastidi)
  // dol = { v: 0 nessuno | 1 lieve | 2 medio | 3 forte, z: zona del corpo, giorni: da quanti giorni } · domani = id della seduta di domani
  // sera = sono passate le 18: con recupero parziale e il lungo domani, una corsa facile si può saltare
  function adatta(id, S, zona, carico, B, dol, domani, sera) {
    var s = S[id]; if (!s) return null; var o = Object.assign({}, s, { originale: s.titolo, kmPieni: s.km }), dv = dol && dol.v || 0, dove = dol && dol.z ? ' (' + dol.z + ')' : '', aLungo = dol && dol.giorni >= 4;
    var facile = function (min, titolo, motivo) { var b = [{ ripeti: 1, passi: [Object.assign({ t: 'lavoro', nome: 'Facile', sec: min * 60 }, B.facile)] }]; return Object.assign(o, { titolo: titolo, testo: min + "' facili", passi: b, min: min, km: M.kmPassi(b), facile: true, test: false, lavoro: 0, adattata: true, motivo: motivo, scopo: 'Muoverti senza aggiungere fatica.' }); };
    if (dv >= 2) return Object.assign(o, { tipo: 'recupero', titolo: s.tipo === 'forza' ? 'Niente gambe oggi' : 'Niente corsa', testo: '', passi: null, righe: ['Camminata solo se non dà fastidio', 'Se vuoi: parte alta e core, senza caricare la zona'], min: 20, km: 0, adattata: true, dolore: true, motivo: 'Dolore ' + (dv === 3 ? 'forte' : 'medio') + dove + ': correrci sopra allunga i tempi. Domani mattina si rivaluta.' + (dv === 3 || aLungo ? ' Fallo vedere da un fisioterapista o dal medico.' : ''), scopo: 'Prima passa il dolore, poi si riparte da una corsa corta e facile.' });
    if (zona === 'red') return Object.assign(o, { tipo: 'recupero', titolo: 'Recupero', testo: '', passi: null, righe: ['Camminata 20–30 minuti, anche con Sofia', 'Mobilità 10 minuti: anche, caviglie, schiena'], min: 30, km: 0, adattata: true, motivo: 'Più segnali di fatica insieme: ' + (s.tipo === 'corsa' ? 'la corsa' : 'la forza') + ' di oggi si sposta o salta, senza recuperarla a tutti i costi.', scopo: 'Oggi il recupero è l\'allenamento.' });
    var parz = dv === 1 ? 'Fastidio lieve' + dove + (aLungo ? ' da ' + dol.giorni + ' giorni: fallo vedere prima di aumentare. Oggi' : ': oggi') : 'Recupero parziale:';
    if (s.tipo === 'forza') { if (zona !== 'yellow') return o; return Object.assign(o, { adattata: true, righe: s.righe.map(function (r) { return r.replace(/· 3 ×/, '· 2 ×'); }), min: Math.round(s.min * 0.75), motivo: parz + ' una serie in meno, ti fermi 3–4 ripetizioni prima del limite' + (dv === 1 ? ' e salti ciò che dà fastidio.' : '.') }); }
    if (zona === 'yellow') {
      if (id === 'RUN' && sera && domani === 'LONG') return Object.assign(o, { tipo: 'recupero', titolo: 'Lascia stare', testo: '', passi: null, righe: ['Al massimo una camminata breve', 'A letto prima: è il modo migliore per preparare il lungo'], min: 20, km: 0, adattata: true, salta: true, motivo: (dv === 1 ? 'Fastidio lieve' + dove : 'Recupero parziale') + ', è già sera e domani c\'è il lungo: questa corsa si può saltare, il lungo no.', scopo: 'Arrivare fresco al lungo di domani.' });
      if (id === 'LONG') { var km = Math.max(5, Math.round(s.km * 0.75)), b = [{ ripeti: 1, passi: [Object.assign({ t: 'lavoro', nome: 'Facile', km: km }, B.facile)] }]; return Object.assign(o, { titolo: 'Lungo ridotto · ' + km + ' km', testo: km + ' km facili', passi: b, min: M.durataPassi(b), km: km, facile: true, test: false, lavoro: 0, adattata: true, motivo: parz + ' un quarto in meno e tutto facile. Conta come lungo.' }); }
      return facile(id === 'Q' && !s.facile ? 30 : 25, id === 'Q' && !s.facile ? 'Corsa facile al posto della qualità' : 'Corsa facile corta', parz + (id === 'Q' && !s.facile ? ' niente intensità.' : ' più corta e tutta facile.') + (domani === 'LONG' && dv !== 1 ? ' Domani hai il lungo: se le gambe sono pesanti, cammina e basta.' : ''));
    }
    if (carico === 'rischio' && id === 'Q' && !s.facile) return facile(30, 'Corsa facile al posto della qualità', 'Il carico è salito in fretta negli ultimi 7 giorni: l\'intensità aspetta.');
    if (carico === 'rischio' && id === 'RUN' && s.min > 25) return facile(25, 'Corsa facile corta', 'Il carico è salito in fretta negli ultimi 7 giorni: bastano 25 minuti.');
    return o;
  }

  // La seduta detta in mezza frase, per testata e notifiche
  function cosa(s, B) {
    if (!s) return ''; var r = M.mmss(B.facile.passo[0]) + '–' + M.mmss(B.facile.passo[1]) + '/km', n = function (x) { return M.vir(M.r1(x)); };
    if (s.tipo === 'forza') return s.titolo.replace(/^Forza [AB] · /, '') + ', ' + s.min + ' minuti';
    if (s.salta) return 'È già sera e domani c\'è il lungo: questa corsa si può saltare';
    if (s.tipo !== 'corsa') return s.titolo;
    if (s.id === 'LONG' && s.facile) return n(s.km) + ' km facili' + (s.adattata && s.kmPieni > s.km ? ' invece di ' + n(s.kmPieni) : '') + ' a ' + r + ', circa ' + s.min + ' minuti';
    if (s.facile && !/allunghi/.test(s.testo)) return s.min + ' minuti facili a ' + r;
    return s.titolo + ', ' + s.min + ' minuti in tutto';
  }
  function hhmm(m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2); }
  function quando(o) { return o ? hhmm(o.da) + '–' + hhmm(o.a) : ''; }
  G.PIANO = { RACE: RACE, START: START, WEEKS: WEEKS, weekOf: weekOf, sedute: sedute, pianifica: pianifica, adatta: adatta, cosa: cosa, fatte: fatte, orario: orario, disponibilita: disponibilita, quando: quando, lunedi: lunedi, wday: wday, diff: diff, soloFacile: soloFacile, ABIT: ABIT, FORZA: FORZA };
})(typeof globalThis !== 'undefined' ? globalThis : window);
