// Motore del coach: lo stesso file gira nell'app (window.MOTORE) e sul server (import '../public/motore.js').
// Qui stanno recupero, carico, lettura delle corse, punto debole e decisione del giorno: app, notifiche, comandi e chat dicono la stessa cosa.
// Carico di una seduta = ore × (FC media / FC di soglia)² × 100. Un'ora esatta alla soglia vale 100.
// Fitness = media esponenziale a 42 giorni, Fatica = a 7 giorni, Forma = Fitness − Fatica.
(function (G) {
  'use strict';
  var DAY = 86400000;
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function shift(k, n) { var d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function wday(k) { return new Date(k + 'T12:00:00Z').getUTCDay(); }
  function mean(l) { return l.reduce(function (a, b) { return a + b; }, 0) / l.length; }
  function sd(l) { var m = mean(l); return Math.sqrt(mean(l.map(function (x) { return (x - m) * (x - m); }))); }
  function median(l) { var x = l.slice().sort(function (a, b) { return a - b; }), m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; }
  function mmss(s) { s = Math.round(s); return Math.floor(s / 60) + "'" + pad(s % 60) + '"'; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function somma(l) { return l.reduce(function (a, b) { return a + b; }, 0); }
  function vir(x) { return String(x).replace('.', ',').replace('-', '−'); }
  function ore(h) { var t = Math.round(h * 60); return Math.floor(t / 60) + 'h' + pad(t % 60); }

  // Carico orario dalla sola fatica percepita (1–10), quando manca la FC o per la forza (dove la FC non racconta lo sforzo)
  var ORA_RPE = [0, 20, 30, 40, 50, 60, 70, 80, 100, 120, 140];
  function carico(lg, lthr) {
    if (!lg || !(lg.min > 0)) return 0;
    if (lg.tipo === 'corsa' && lg.hr > 60 && lthr) return Math.round(lg.min / 60 * Math.pow(lg.hr / lthr, 2) * 100);
    var r = Math.max(1, Math.min(10, Math.round(lg.rpe || 5)));
    return Math.round(lg.min / 60 * ORA_RPE[r]);
  }

  // FC di soglia: dal test se c'è, altrimenti la FC media più alta tenuta in una corsa di almeno 30 minuti (è un minimo: la vera può essere più alta)
  function soglia(run, logs) {
    if (run && run.lthr) return { bpm: run.lthr, stimata: false };
    var best = 0; logs.forEach(function (x) { var l = x.lg; if (l.tipo === 'corsa' && l.min >= 30 && l.hr > best && l.hr < 200) best = l.hr; });
    return best ? { bpm: best, stimata: true } : null;
  }

  // Le sedute di un giorno: quelle del Watch, con sopra le correzioni scritte a mano. e = { log, allen, sess, fatto, fb }: la stessa forma salvata sul server
  var RPE_FB = { facile: 4, giusta: 6, dura: 8 };
  // Una corsa a 71 battiti o a 115' al km non esiste: è il comando che ha letto il momento sbagliato. Tolgo i numeri falsi invece di giudicarli.
  function dubbia(l) { return !!l && l.tipo === 'corsa' && l.min >= 5 && ((l.hr > 0 && l.hr < 95) || (l.km > 0 && !l.parziale && (l.min / l.km > 13 || l.min / l.km < 2.8))); }
  function pulita(l) { if (!dubbia(l)) return l; var o = Object.assign({}, l, { dubbi: true }); ['km', 'hr', 'hrMax', 'hb', 'sp', 'sec', 'parziale'].forEach(function (f) { delete o[f]; }); return o; }
  function ritmoDi(l) { return l && l.km && l.min ? (l.sec || l.min * 60) / l.km : null; }
  function seduteDi(wlog, e) {
    e = e || {}; var w = (wlog || []).map(pulita), m = e.log && e.log.min ? e.log : null, rp = e.fb && RPE_FB[e.fb.rpe];
    if (m) { var i = -1; w.forEach(function (x, j) { if (x.tipo === m.tipo) i = j; }); if (i < 0 && w.length === 1) i = 0;
      var o = Object.assign({}, i >= 0 ? w[i] : {}); ['tipo', 'min', 'rpe', 'km', 'hr', 'at'].forEach(function (f) { if (m[f] != null) o[f] = m[f]; }); o.rpeStimata = false; if (m.km) { delete o.parziale; delete o.sec; } if (m.km || m.hr) delete o.dubbi; o.mano = true;
      if (i >= 0) w[i] = o; else w.push(o); }
    if (rp) w = w.map(function (x) { return x.rpeStimata ? Object.assign({}, x, { rpe: rp, rpeStimata: false }) : x; });
    if (!w.length && e.allen && /^(A|B|A2|RUN|Q|LONG|ALTRO|SPORT)$/.test(e.sess || '')) w.push({ tipo: /^(RUN|Q|LONG)$/.test(e.sess) ? 'corsa' : /^(ALTRO|SPORT)$/.test(e.sess) ? 'altro' : 'forza', min: (e.fatto && e.fatto.min) || 30, km: (e.fatto && e.fatto.km) || undefined, rpe: rp || 5, rpeStimata: !rp, spuntata: true });
    if (/^(RUN|Q|LONG|A|B)$/.test(e.sess || '')) w = w.map(function (x) { return (x.tipo === 'corsa') === /^(RUN|Q|LONG)$/.test(e.sess) ? Object.assign({}, x, { sess: e.sess }) : x; });
    return w;
  }
  // Ultimo fastidio dichiarato: oggi, altrimenti ieri (dopo la corsa) finché il check-in non lo aggiorna. reg = { giorno: { dol: { v: 0–3, z } } }
  var ZONE_CORPO = ['Piede', 'Caviglia', "Tendine d'Achille", 'Polpaccio', 'Tibia', 'Ginocchio', 'Coscia', 'Anca', 'Schiena'], DOLORE = ['Nessuno', 'Lieve', 'Medio', 'Forte'];
  function dolore(reg, k) {
    for (var i = 0; i < 2; i++) { var q = (reg[shift(k, -i)] || {}).dol; if (!q || q.v == null) continue; if (!q.v) return null;
      var n = 1; for (var j = i + 1; j < i + 21; j++) { var x = (reg[shift(k, -j)] || {}).dol; if (!x || x.v == null) continue; if (!x.v) break; n = j + 1; }
      var z = q.z != null && ZONE_CORPO[q.z] || ''; return { v: q.v, z: z ? z.charAt(0).toLowerCase() + z.slice(1) : '', i: q.z, giorni: n }; }
    return null;
  }

  // Tutte le sedute in fila: giorni = { 'YYYY-MM-DD': [sedute] }
  function elenco(giorni) {
    var out = []; Object.keys(giorni).sort().forEach(function (k) { (giorni[k] || []).forEach(function (lg) { out.push({ k: k, lg: lg }); }); }); return out;
  }

  function stato(giorni, oggi, run) {
    var tutte = elenco(giorni).filter(function (x) { return x.k <= oggi; }), S = soglia(run, tutte.filter(function (x) { return x.k >= shift(oggi, -120); })), L = S && S.bpm;
    var primo = tutte.length ? tutte[0].k : null, perGiorno = {}, corsaKm = {};
    tutte.forEach(function (x) { perGiorno[x.k] = (perGiorno[x.k] || 0) + carico(x.lg, L); if (x.lg.tipo === 'corsa' && x.lg.km) corsaKm[x.k] = (corsaKm[x.k] || 0) + x.lg.km; });
    var storia = primo ? Math.round((Date.parse(oggi) - Date.parse(primo)) / DAY) + 1 : 0;
    var kc = 1 - Math.exp(-1 / 42), ka = 1 - Math.exp(-1 / 7), c = 0, a = 0, serie = [];
    for (var i = Math.max(storia, 1) - 1; i >= 0; i--) { var k = shift(oggi, -i), l = perGiorno[k] || 0; c += (l - c) * kc; a += (l - a) * ka; serie.push({ k: k, load: l, fit: r1(c), fat: r1(a), forma: r1(c - a) }); }
    var ult = function (n, da) { var o = []; for (var j = 0; j < n; j++) o.push(perGiorno[shift(oggi, -(j + (da || 0)))] || 0); return o; };
    var s7 = ult(7), sum7 = s7.reduce(function (x, y) { return x + y; }, 0), sum28 = ult(28).reduce(function (x, y) { return x + y; }, 0), m7 = mean(s7), d7 = sd(s7);
    var nSett = Math.max(1, Math.min(4, storia / 7)), cron = sum28 / nSett;
    // km per settimana (lun–dom), ultime 6
    var lun = shift(oggi, -((wday(oggi) + 6) % 7)), sett = [];
    for (var w = 5; w >= 0; w--) { var s0 = shift(lun, -7 * w), km = 0, lo = 0, n = 0; for (var q = 0; q < 7; q++) { var kk = shift(s0, q); km += corsaKm[kk] || 0; lo += perGiorno[kk] || 0; } tutte.forEach(function (x) { if (x.k >= s0 && x.k <= shift(s0, 6)) n++; }); sett.push({ dal: s0, km: r1(km), load: lo, sedute: n }); }
    var last = serie.length ? serie[serie.length - 1] : { fit: 0, fat: 0, forma: 0 }, prima = serie.length > 7 ? serie[serie.length - 8].fit : 0;
    var st = {
      soglia: S, storia: storia, serie: serie, fitness: last.fit, fatica: last.fat, forma: last.forma, crescita: r1(last.fit - prima),
      acuto: sum7, cronico: Math.round(cron), rapporto: storia >= 14 && cron > 0 ? sum7 / cron : null,
      monotonia: d7 > 0 ? r1(m7 / d7) : null, settimane: sett, km7: 0, intensita: intensita(tutte.filter(function (x) { return x.k > shift(oggi, -28); }), L),
      inCostruzione: storia < 42
    };
    for (var z = 0; z < 7; z++) st.km7 += corsaKm[shift(oggi, -z)] || 0; st.km7 = r1(st.km7);
    // quanto pesa questa settimana rispetto alla più pesante dell'ultimo mese: è il confronto che dice se il corpo ci è abituato
    var mx = 0; for (var g0 = 7; g0 <= 28; g0++) mx = Math.max(mx, somma(ult(7, g0))); st.picco = mx > 0 ? sum7 / mx : null;
    var c28 = tutte.filter(function (x) { return x.k > shift(oggi, -28) && x.lg.tipo === 'corsa' && x.lg.min >= 12; }), nS = Math.max(1, Math.min(4, storia / 7));
    st.freq = r1(c28.length / nS); st.kmMedi = r1(somma(c28.map(function (x) { return x.lg.km || 0; })) / nS); st.lungo28 = c28.length ? Math.max.apply(null, c28.map(function (x) { return x.lg.parziale ? 0 : x.lg.km || 0; })) : 0;
    var gg = tutte.filter(function (x) { return x.lg.tipo === 'corsa' && x.lg.min >= 12 && x.k > shift(oggi, -42); }).map(function (x) { return x.k; }); st.pausa = null;
    for (var y = 1; y < gg.length; y++) { var dd = Math.round((Date.parse(gg[y]) - Date.parse(gg[y - 1])) / DAY) - 1; if (dd >= 8 && (!st.pausa || dd >= st.pausa.giorni)) st.pausa = { giorni: dd, dal: gg[y - 1], al: gg[y] }; }
    st.kmLento = kmLento(tutte.filter(function (x) { return x.k > shift(oggi, -70); })); st.rif = andamentoRif(tutte, oggi, st.kmLento && st.kmLento.km);
    st.giudizio = giudizio(st);
    st.stima = stima(tutte.filter(function (x) { return x.k > shift(oggi, -60); }), L, run);
    return st;
  }

  function giudizio(st) {
    var r = st.rapporto, f = st.forma, p = st.picco;
    if (!st.storia) return { liv: 'vuoto', titolo: 'Carico', testo: 'Registra le sedute: servono per capire quanto stai caricando.' };
    if (r != null && r > 1.5 && st.acuto > 120 && (p == null || p > 1.3)) return { liv: 'rischio', titolo: 'Carico salito in fretta', testo: 'Negli ultimi 7 giorni hai fatto ' + (p ? 'il ' + Math.round((p - 1) * 100) + '% in più della settimana più pesante dell\'ultimo mese' : 'molto più del solito') + ': per 3–4 giorni solo facile.' };
    if (f < -25) return { liv: 'rischio', titolo: 'Fatica alta', testo: 'La fatica degli ultimi giorni supera di molto quello a cui sei abituato: scarica finché non rientra.' };
    if (r != null && r > 1.3 && st.acuto > 120 && (p == null || p > 1.05)) return { liv: 'alto', titolo: 'Carico in salita', testo: 'È la settimana più piena dell\'ultimo mese. Va bene, ma non aggiungere altro e tieni facili le prossime corse.' };
    if (r != null && r < 0.8) return { liv: 'basso', titolo: 'Carico in calo', testo: 'Stai facendo meno del solito: riparti dalle sedute del piano, senza recuperare quelle perse.' };
    if (f > 8) return { liv: 'fresco', titolo: 'Fresco', testo: 'Sei riposato: le prossime sedute puoi farle piene.' };
    return { liv: 'ok', titolo: 'Carico in equilibrio', testo: r != null && r > 1.3 ? 'Sei sui livelli della tua settimana più piena dell\'ultimo mese: va bene, senza aggiungere altro.' : 'Gli ultimi 7 giorni sono in linea con quello a cui sei abituato.' };
  }

  // Minuti per intensità: facile < 90% della soglia, media 90–95%, alta oltre. Usa i dati al minuto o i km, se ci sono, altrimenti la FC media
  function fasce(lg, L) {
    var o = [0, 0, 0], add = function (hr, m) { o[hr < L * 0.9 ? 0 : hr < L * 0.95 ? 1 : 2] += m; };
    if (lg.hb && Object.keys(lg.hb).length) Object.keys(lg.hb).forEach(function (b) { add(+b + 2, lg.hb[b]); });
    else if (lg.sp && lg.sp.filter(function (s) { return s[1]; }).length >= 3) lg.sp.forEach(function (s) { add(s[1] || lg.hr, s[0] / 60); });
    else if (lg.hr) { var a = quota((L * 0.9 - lg.hr) / 7), b = quota((L * 0.95 - lg.hr) / 7); o = [lg.min * a, lg.min * (b - a), lg.min * (1 - b)]; } // solo la media: stimo la distribuzione (± 7 battiti)
    return o;
  }
  function quota(z) { return 1 / (1 + Math.exp(-1.7 * z)); }
  function dettagliFC(lg) { return !!((lg.hb && Object.keys(lg.hb).length) || (lg.sp && lg.sp.filter(function (x) { return x[1]; }).length >= 3)); }
  function intensita(l, L) {
    if (!L) return null; var t = [0, 0, 0], n = 0;
    l.forEach(function (x) { if (x.lg.tipo !== 'corsa' || !x.lg.hr) return; n++; fasce(x.lg, L).forEach(function (m, i) { t[i] += m; }); });
    var s = t[0] + t[1] + t[2]; if (!s) return null;
    return { corse: n, facile: Math.round(t[0] / s * 100), media: Math.round(t[1] / s * 100), alta: Math.round(t[2] / s * 100), minuti: Math.round(s) };
  }

  // ---------- LETTURA DEI CHILOMETRI ----------
  // sp = [[secondi, FC, secondi fermo]…]. «pausa» = km con una fermata: il Watch ti ha visto fermo, oppure il km è più lento della mediana di oltre l'8%.
  // Questi km (semaforo, attraversamento, scarpe slacciate) non dicono niente sulla corsa: restano fuori da regolarità, tenuta e ritmo a parità di battiti.
  // punto = km in cui rallenti quasi sempre (vedi kmLento): lì basta il 3,5%.
  function chilometri(lg, punto) {
    var s = (lg.sp || []).filter(function (x) { return x[0] > 0; }); if (s.length < 3) return [];
    var m = median(s.map(function (x) { return x[0] - (x[2] || 0); }));
    return s.map(function (x, i) { var mov = x[0] - (x[2] || 0), r = mov / m; return { n: i + 1, sec: x[0], mov: mov, fc: x[1] || 0, fermo: x[2] || 0, lento: r - 1, pausa: (x[2] || 0) >= 10 || r > 1.08 || (i + 1 === punto && r > 1.035) }; });
  }
  // Tenuta: quanto cala il rapporto velocità/battiti tra prima e seconda metà (senza il primo km e senza le pause). Ha senso solo su corse regolari
  function deriva(lg, punto) {
    var s = chilometri(lg, punto).filter(function (x) { return x.n > 1 && !x.pausa && x.fc > 60; }); if (s.length < 5) return null;
    var v = s.map(function (x) { return 1000 / x.mov; }); if (sd(v) / mean(v) > 0.07) return null;
    var h = Math.floor(s.length / 2), e = function (a) { var t = 0, b = 0; a.forEach(function (x) { t += x.mov; b += x.mov * x.fc; }); return a.length * 1000 / t / (b / t); };
    return r1((1 - e(s.slice(-h)) / e(s.slice(0, h))) * 100);
  }
  // Ritmo riportato a 140 battiti (riserva cardiaca, riposo 50): permette di confrontare corse fatte a sforzi diversi. Più basso = motore migliore
  var FC_RIF = 140, FC_RIP = 50;
  function passoRif(lg, punto) {
    if (!lg || lg.tipo !== 'corsa' || lg.parziale || !(lg.km >= 4) || !(lg.hr > 100)) return null;
    var b = chilometri(lg, punto).filter(function (x) { return x.n > 1 && !x.pausa && x.fc > 90; }), v = lg.km * 1000 / (lg.min * 60), f = lg.hr;
    if (b.length >= 3) { var t = somma(b.map(function (x) { return x.mov; })); v = b.length * 1000 / t; f = somma(b.map(function (x) { return x.mov * x.fc; })) / t; }
    return Math.round(1000 / (v * (FC_RIF - FC_RIP) / (f - FC_RIP)));
  }
  // Ultime 12 settimane: ogni corsa, mediana mobile di 5, confronto tra le ultime 3 settimane e le 6 prima
  function andamentoRif(l, oggi, punto) {
    var p = []; l.forEach(function (x) { if (x.k <= shift(oggi, -84)) return; var s = passoRif(x.lg, punto); if (s) p.push({ k: x.k, s: s, km: x.lg.km, hr: x.lg.hr }); });
    if (!p.length) return null;
    p.forEach(function (x, i) { var w = p.slice(Math.max(0, i - 4), i + 1).map(function (y) { return y.s; }); x.m = w.length >= 3 ? Math.round(median(w)) : null; });
    var ora = p.filter(function (x) { return x.k > shift(oggi, -21); }).map(function (x) { return x.s; }), pri = p.filter(function (x) { return x.k <= shift(oggi, -21) && x.k > shift(oggi, -63); }).map(function (x) { return x.s; });
    var o = { punti: p, ora: ora.length >= 3 ? Math.round(median(ora)) : null, prima: pri.length >= 3 ? Math.round(median(pri)) : null, corse: ora.length };
    o.delta = o.ora && o.prima ? o.ora - o.prima : null; return o;
  }
  // Il tuo solito PRIMA di quella corsa: mediana delle 5 precedenti
  function rifPrima(st, k) { var p = st && st.rif ? st.rif.punti.filter(function (x) { return x.k < k; }).slice(-5).map(function (x) { return x.s; }) : []; return p.length >= 3 ? Math.round(median(p)) : null; }
  // Un km che rallenta quasi sempre è un punto del percorso (semaforo, attraversamento), non stanchezza
  function kmLento(l) {
    var n = 0, c = {}; l.forEach(function (x) { if (x.lg.tipo !== 'corsa') return; var K = chilometri(x.lg); if (K.length < 5) return; n++; K.forEach(function (y) { if (y.lento > 0.035) c[y.n] = (c[y.n] || 0) + 1; }); });
    var b = Object.keys(c).sort(function (a, d) { return c[d] - c[a]; })[0]; return b && n >= 5 && c[b] / n >= 0.7 ? { km: +b, volte: c[b], su: n } : null;
  }

  // Previsione della mezza senza test: dal limite prudente (miglior corsa già fatta) a quello ottimista (velocità estrapolata alla FC di soglia)
  function stima(l, L, run) {
    if (run && run.tPace) { var p = run.tPace * 1.04; return { test: true, mezza: p * 21.0975, passo: p }; }
    var best = null, ex = [];
    l.forEach(function (x) { var g = x.lg; if (g.tipo !== 'corsa' || g.parziale || !(g.km >= 5) || !(g.min >= 25)) return;
      var t = g.min * 60 * Math.pow(21.0975 / g.km, 1.06); if (best == null || t < best) best = t;
      if (L && g.hr >= L * 0.8) ex.push(g.km * 1000 / g.min * (L - 50) / (g.hr - 50)); });
    if (best == null) return null;
    var ott = ex.length >= 3 ? 1000 / median(ex) * 60 * 1.04 * 21.0975 : best;
    return { test: false, prudente: best, ottimista: Math.min(best, ott) };
  }

  // ---------- ANALISI DELLA SINGOLA SEDUTA ----------
  // prev = seduta prevista { id, facile, test, min, km, passo:[veloce, lento], lavoro: minuti intensi } oppure null · rif = tuo ritmo recente a 140 battiti
  // Restituisce un giudizio, le prove (righe con stato ok | warn | bad | info) e una sola cosa da fare la prossima volta.
  function analizza(lg, st, prev, rif) {
    var L = st && st.soglia && st.soglia.bpm, o = { tipo: lg.tipo, carico: carico(lg, L), righe: [], esito: 'ok', titolo: '', lezione: '' };
    var R = function (s, n, v) { o.righe.push({ s: s, n: n, v: v }); };
    if (lg.tipo !== 'corsa') { o.titolo = lg.tipo === 'forza' ? 'Forza fatta' : 'Allenamento fatto'; return o; }
    if (lg.dubbi) { o.esito = 'info'; o.titolo = 'Dati da completare'; o.lezione = 'Km e battiti arrivati dal comando non erano della corsa, quindi non la giudico. Scrivili qui sotto o riavvia «Allenamento».'; return o; }
    var punto = st && st.kmLento ? st.kmLento.km : null, det = dettagliFC(lg), K = chilometri(lg, punto), buoni = K.filter(function (x) { return !x.pausa; }), pause = K.filter(function (x) { return x.pausa; }), id = prev && prev.id, qual = !!id && prev.facile === false;
    var tetto = L ? Math.round(L * 0.9) : null, f = L && lg.hr ? fasce(lg, L) : null, tot = f ? somma(f) : 0, q = tot ? f[0] / tot : null, passo = lg.parziale ? null : ritmoDi(lg);
    var quota = prev && prev.km && lg.km && !lg.parziale ? lg.km / prev.km : null, nome = id === 'LONG' ? 'Lungo' : 'Facile';
    var facTxt = q == null ? '' : det ? Math.round(q * 100) + '% del tempo sotto ' + tetto + ' battiti' : 'media ' + lg.hr + ' battiti, limite ' + tetto;
    // 1. lo sforzo era quello giusto?
    if (id === 'GARA') { o.titolo = 'Gara finita'; o.lezione = 'Adesso una settimana senza correre: cammina, dormi e goditela.'; if (passo) R('info', 'Ritmo medio', mmss(passo) + '/km'); return o; }
    if (prev && prev.test) { o.titolo = 'Test fatto'; o.lezione = 'Inserisci il risultato in Analisi, alla voce «Zone e test»: da lì i ritmi diventano i tuoi. Domani solo facile o riposo.'; if (passo) R('info', 'Ritmo medio', mmss(passo) + '/km'); return o; }
    if (qual) {
      var NQ = id === 'LONG' ? ['Lungo fatto', 'Lungo centrato', 'Finale più tranquillo del previsto'] : ['Qualità fatta', 'Qualità centrata', 'Meno intensa del previsto'];
      var int = f ? f[1] + f[2] : null, lav = prev.lavoro || 0;
      if (int == null) { o.titolo = NQ[0]; o.lezione = 'Senza battiti non posso dirti se lo sforzo era giusto: controlla che il Watch sia ben stretto.'; }
      else if (lav < 10) { o.titolo = NQ[0]; o.lezione = 'Lavori brevi: conta che le ultime ripetizioni siano uscite come le prime.'; }
      else { var ok = int >= lav * 0.65; o.esito = ok ? 'ok' : 'warn'; R(ok ? 'ok' : 'warn', 'Minuti intensi', Math.round(int) + "' su " + Math.round(lav) + "' previsti"); o.titolo = ok ? NQ[1] : NQ[2]; o.lezione = ok ? 'Domani solo facile o riposo: è lì che il lavoro di oggi diventa forma.' : 'Se le gambe erano pesanti va bene così. Altrimenti la prossima volta parti convinto dalla prima ripetizione.'; }
    } else if (id) {
      if (q == null) { o.titolo = nome + (id === 'LONG' ? ' fatto' : ' fatta'); o.lezione = 'Senza battiti non posso dirti se era davvero facile: controlla che il Watch sia ben stretto.'; }
      else {
        var liv = q >= 0.75 ? 'ok' : q >= 0.4 || lg.hr <= tetto + 2 ? 'warn' : 'bad'; o.esito = liv;
        R(liv, 'Zona facile', facTxt);
        o.titolo = liv === 'ok' ? (id === 'LONG' ? 'Lungo fatto bene' : 'Facile, fatta bene') : liv === 'warn' ? 'Appena sopra il facile' : 'Troppo forte per essere facile';
        if (liv !== 'ok') o.lezione = 'La prossima facile resta sotto ' + tetto + ' battiti' + (prev.passo ? ', di solito tra ' + mmss(prev.passo[0]) + ' e ' + mmss(prev.passo[1]) + '/km' : '') + '. Se salgono, cammina un minuto e riparti.';
      }
    } else {
      var pc = L && lg.hr ? lg.hr / L : null; o.titolo = pc == null ? 'Corsa' : pc < 0.9 ? 'Corsa facile' : pc < 0.95 ? 'Corsa media' : 'Corsa forte';
      if (q != null) R(q >= 0.75 ? 'ok' : 'info', 'Zona facile', facTxt);
      if (pc >= 0.95) { o.esito = 'warn'; o.lezione = 'Vale come una seduta dura: il giorno dopo solo facile o riposo.'; }
      else if (pc >= 0.9) { o.esito = 'warn'; o.lezione = 'È la zona di mezzo: stanca quasi come la soglia e costruisce meno. Meglio più piano o, una volta a settimana, davvero forte.'; }
    }
    // 2. quanto previsto?
    if (quota != null) { var kk = vir(r1(lg.km)) + ' km su ' + vir(r1(prev.km)) + ' previsti'; if (quota < 0.8) { R('warn', 'Distanza', kk); if (!o.lezione) o.lezione = 'Più corta del previsto: va bene, non recuperare i km persi.'; } else if (quota > 1.25 && lg.min > (prev.min || 0) * 1.25) { R('warn', 'Distanza', kk); if (!o.lezione) o.lezione = 'Hai aggiunto strada che il piano non chiedeva: la prossima fermati ai km previsti.'; } else R('ok', 'Distanza', kk); }
    if (passo && id && !qual && prev.passo) { var lento = passo >= prev.passo[0] - 8; R(lento ? 'ok' : 'warn', 'Ritmo medio', mmss(passo) + '/km, previsto ' + mmss(prev.passo[0]) + '–' + mmss(prev.passo[1])); }
    // 3. come l'hai distribuita?
    if (!qual && buoni.length >= 4) {
      var v = buoni.map(function (x) { return x.mov; }), h = Math.floor(v.length / 2), dif = Math.round(mean(v.slice(-h)) - mean(v.slice(0, h))), sp = Math.round((Math.max.apply(null, v) - Math.min.apply(null, v)) / 2);
      if (dif > 15) { R('warn', 'Regolarità', 'seconda metà più lenta di ' + dif + '"'); if (!o.lezione || o.esito === 'ok') o.lezione = 'Sei partito troppo svelto: i primi 2 km falli ' + Math.min(30, Math.round(dif / 5) * 5) + '" al km più piano.'; }
      else R('ok', 'Regolarità', dif < -8 ? 'finale più veloce di ' + -dif + '"' : 'entro ' + sp + '" da un km all\'altro');
    }
    var d = qual || id === 'Q' ? null : deriva(lg, punto); o.deriva = d;
    if (d != null) { R(d <= 5 ? 'ok' : d <= 8 ? 'warn' : 'bad', 'Tenuta', d <= 5 ? 'cuore stabile fino in fondo (' + vir(d) + '%)' : 'nel finale il cuore sale a parità di ritmo (' + vir(d) + '%)'); if (d > 5 && !o.lezione) o.lezione = 'Il cuore è salito nel finale: per ora ' + (id === 'LONG' ? 'il lungo va corso' : 'questa corsa va fatta') + ' ancora più piano, bevendo prima di partire.'; }
    // 4. rispetto al tuo solito
    var p = qual ? null : passoRif(lg, punto); o.passoRif = p;
    if (p && rif) { var g = p - rif; R(g <= 8 ? 'ok' : 'info', 'A ' + FC_RIF + ' battiti', mmss(p) + '/km, ' + (Math.abs(g) <= 8 ? 'in linea con il tuo solito' : Math.abs(g) + '" ' + (g < 0 ? 'meglio' : 'peggio') + ' del tuo solito')); }
    if (pause.length && !qual) R('info', 'Pause', 'km ' + pause.map(function (x) { return x.n; }).join(' e ') + (pause.length === 1 && pause[0].n === punto ? ', dove rallenti sempre' : '') + ': fuori dal giudizio');
    if (!o.lezione) o.lezione = id === 'LONG' ? 'Così va bene. Mangia entro un\'ora, bevi e domani niente intensità.' : 'Così va bene: ripetila uguale. È la continuità che fa crescere, non il ritmo.';
    return o;
  }
  function testoAnalisi(o) { return o.titolo + '. ' + o.righe.map(function (r) { return r.n + ': ' + r.v; }).join('; ') + (o.righe.length ? '. ' : '') + o.lezione; }

  // ---------- COSA MANCA PER LE 2 ORE ----------
  // piano = { km, lungo, corse } chiesti dalla settimana in corso. In ordine di importanza: prima la continuità, poi il facile, poi lungo e volume.
  function limiti(st, piano) {
    var I = st.intensita, l = [], n1 = function (x) { return vir(r1(x)); }, tetto = st.soglia ? Math.round(st.soglia.bpm * 0.9) : null;
    l.push({ k: 'freq', n: 'Corse a settimana', ora: st.freq, serve: 3, u: '', ok: st.freq >= 2.5, titolo: 'Ti manca la continuità', testo: 'Tre corse a settimana, anche corte: nelle ultime 4 settimane sei a ' + n1(st.freq) + '. Ritmo e distanza vengono dopo.' });
    if (I && I.corse >= 3) l.push({ k: 'facile', n: 'Tempo in zona facile', ora: I.facile, serve: 80, u: '%', ok: I.facile >= 70, titolo: 'Corri le facili troppo forte', testo: 'Tieni le corse facili sotto ' + (tetto || 145) + ' battiti: adesso è facile solo il ' + I.facile + '% del tempo, serve circa l\'80%. Recuperi meglio e fai più km.' });
    l.push({ k: 'lungo', n: 'Corsa più lunga, ultimo mese', ora: st.lungo28, serve: piano.lungo, u: ' km', ok: st.lungo28 >= piano.lungo - 1.5, titolo: 'Il lungo è ancora corto', testo: 'Allunga di 1–2 km alla volta, senza saltare settimane: la corsa più lunga dell\'ultimo mese è di ' + n1(st.lungo28) + ' km. È il lungo che ti porta in fondo alla mezza.' });
    l.push({ k: 'km', n: 'Km a settimana', ora: st.kmMedi, serve: piano.km, u: ' km', ok: st.kmMedi >= piano.km * 0.8, titolo: 'Servono più km, piano', testo: 'Non saltare le corse facili: fai ' + n1(st.kmMedi) + ' km a settimana, il piano adesso ne chiede ' + piano.km + '.' });
    var primo = l.filter(function (x) { return !x.ok; })[0] || null;
    return { voci: l, primo: primo, titolo: primo ? primo.titolo : 'Sei in linea con il piano', testo: primo ? primo.testo : 'Continuità, facile, lungo e km sono dove devono essere. Adesso non aggiungere: ripeti.' };
  }

  // ---------- RECUPERO DEL MATTINO ----------
  // Metodo HRV4Training / Plews: ln HRV, linea di base a 7 giorni, range normale a 60 giorni ± 0,5 DS. giorni = { 'YYYY-MM-DD': dati di Salute }
  // Quale HRV: la misura standard del mattino (Respira 1') quando ce ne sono almeno 5 in 14 giorni, altrimenti quella notturna. Le due serie non si mescolano mai.
  function hrvCampo(G0, k) { var h = G0[k] || {}, n = 0; for (var i = 0; i < 14; i++) { var x = G0[shift(k, -i)]; if (x && x.hrvMat != null) n++; } return h.hrvMat != null && n >= 5 ? 'hrvMat' : 'hrv'; }
  function recupero(G0, k) {
    var F = hrvCampo(G0, k), h = G0[k]; if (!h || h[F] == null) return null;
    var ser = function (f, a, b) { var l = []; for (var i = a; i <= b; i++) { var x = G0[shift(k, -i)]; if (x && x[f] != null) l.push(x[f]); } return l; };
    var l7 = ser(F, 0, 6), ref = ser(F, 1, 60); if (l7.length < 3) return null;
    var base = mean(l7.map(Math.log)), A = { h: h, F: F, today: h[F], base7: Math.exp(base), n: ref.length, amDays: ser('hrvMat', 0, 13).length };
    if (ref.length >= 10) { var lr = ref.map(Math.log), m = mean(lr), s = sd(lr) || 0.05; A.z = (Math.log(A.today) - m) / s; A.norma = Math.exp(m); A.lo = Math.exp(m - 0.5 * s); A.hi = Math.exp(m + 0.5 * s); A.baseState = base < m - 0.5 * s ? 'sotto' : base > m + 0.5 * s ? 'sopra' : 'normale'; }
    A.cv = l7.length >= 4 ? sd(l7) / mean(l7) * 100 : null;
    var l28 = ser(F, 0, 27); A.trend = l28.length >= 14 ? (Math.exp(base) / mean(l28) - 1) * 100 : null;
    var r28 = ser('rhr', 1, 28); A.rhrBase = r28.length >= 5 ? mean(r28) : null; A.rhrDelta = h.rhr != null && A.rhrBase != null ? h.rhr - A.rhrBase : null;
    var s28 = ser('hrSleep', 1, 28); A.hrSleepDelta = h.hrSleep != null && s28.length >= 5 ? h.hrSleep - mean(s28) : null;
    var s7 = ser('sleep', 0, 6); A.sleep = h.sleep; A.sleep7 = s7.length ? mean(s7) : null; A.debt = s7.length ? somma(s7.map(function (x) { return Math.max(0, 7 - x); })) : null;
    A.belowDays = A.lo ? l7.filter(function (x) { return x < A.lo; }).length : 0;
    // punteggio 0–100: HRV 35, linea di base 15, FC a riposo 20, sonno 20
    var parti = [], clamp = function (x) { return Math.max(0, Math.min(100, x)); };
    parti.push([35, A.z != null ? clamp((A.z + 1.5) / 2 * 100) : clamp((A.today / A.base7 - 0.75) / 0.35 * 100)]);
    if (A.baseState) parti.push([15, A.baseState === 'sotto' ? 35 : 100]);
    if (A.rhrDelta != null) parti.push([20, clamp(100 - A.rhrDelta / 7 * 100)]);
    if (A.sleep != null) parti.push([20, clamp(20 + (A.sleep - 4) / 3 * 80 - (h.awake > 90 ? 10 : 0))]);
    A.score = Math.round(somma(parti.map(function (p) { return p[0] * p[1]; })) / somma(parti.map(function (p) { return p[0]; })));
    // la zona la decidono i SEGNALI concordi, non un solo valore: un HRV basso dopo un giorno duro, con sonno e FC normali, è atteso
    var sig = [];
    if ((A.z != null && A.z < -1) || A.today / A.base7 < 0.85) sig.push('hrv');
    if ((A.rhrDelta != null && A.rhrDelta >= 4) || (A.rhrDelta == null && A.hrSleepDelta != null && A.hrSleepDelta >= 4)) sig.push('fc');
    if ((A.sleep != null && A.sleep < 5.5) || h.awake > 120) sig.push('sonno');
    if (A.baseState === 'sotto') sig.push('base');
    var nb = sig.length; A.signals = sig; A.hrvOnly = nb === 1 && sig[0] === 'hrv';
    A.zone = nb >= 3 || (nb === 2 && sig.indexOf('base') >= 0 && sig.indexOf('hrv') >= 0) ? 'red' : nb === 2 ? 'yellow' : (A.score >= 75 && nb === 0 && A.today / A.base7 >= 0.95 && !(A.sleep != null && A.sleep < 6) && !(h.awake > 90)) ? 'push' : 'green';
    var band = { push: [75, 100], green: [55, 74], yellow: [40, 54], red: [0, 39] }[A.zone]; A.score = Math.max(band[0], Math.min(band[1], A.score)); // il numero resta coerente con la zona
    return A;
  }
  var ZONE = { push: 'Ottimo', green: 'Buono', yellow: 'Parziale', red: 'Basso' };
  // I numeri che contano stamattina, in parole. Con recupero parziale o basso solo quelli che pesano
  function perche(A) {
    if (!A) return '';
    var h = A.h, o = [], s = A.signals, giu = A.zone === 'yellow' || A.zone === 'red', ha = function (x) { return s.indexOf(x) >= 0; }, v = Math.round(A.today), rif = A.lo ? 'norma ' + Math.round(A.lo) + '–' + Math.round(A.hi) : 'media ' + Math.round(A.base7);
    if (ha('hrv')) o.push('HRV ' + v + ' (' + rif + ')'); else if (ha('base')) o.push('HRV basso da qualche giorno'); else if (!giu) o.push('HRV ' + (A.lo && A.today > A.hi ? 'sopra la tua norma' : A.lo && A.today < A.lo ? 'appena sotto la tua norma' : 'nella tua norma') + ' (' + v + ')');
    if (ha('fc')) o.push(A.rhrDelta != null ? 'battiti a riposo ' + h.rhr + ' (+' + Math.round(A.rhrDelta) + ')' : 'battiti nel sonno più alti del solito');
    if (ha('sonno')) o.push(A.sleep != null && A.sleep < 5.5 ? 'solo ' + ore(A.sleep) + ' di sonno' : 'notte molto spezzata'); else if (!giu && A.sleep != null) o.push(ore(A.sleep) + ' di sonno');
    return o.length > 1 ? o.slice(0, -1).join(', ') + ' e ' + o[o.length - 1] : o[0] || '';
  }

  // ---------- LA DECISIONE DEL GIORNO ----------
  // Una frase sola, uguale in testata, notifica del mattino e chat.
  // full = hai chiesto la seduta intera nonostante il recupero · x = { A, zona, dolore, caso: 'gara'|'fatto'|'sport'|'riposo'|'recupero'|'seduta', id, tipo, facile, cosa: 'Corsa facile corta: 25 minuti…', nome, domani, energia }
  function decisione(x) {
    var P = perche(x.A), maiu = function (s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }, frase = function () { return [].slice.call(arguments).filter(Boolean).map(function (s) { return /[.!?]$/.test(s) ? s : s + '.'; }).join(' '); };
    var giu = x.zona === 'yellow' || x.zona === 'red', dom = x.domani ? 'Domani: ' + x.domani : '', scarico = x.energia && !(x.A && (x.A.zone === 'yellow' || x.A.zone === 'red')) ? 'Ti senti scarico' : '';
    if (x.caso === 'gara') return { titolo: 'Oggi si corre.', testo: 'Primi 5 km trattenuti, poi ritmo gara. Hai fatto il lavoro: adesso goditela.' };
    if (x.caso === 'fatto') return { titolo: 'Fatto.', testo: frase(x.cosa, dom) };
    if (x.dolore >= 2) return { titolo: 'Niente corsa.', testo: frase('Con questo dolore si aspetta: prima passa, poi si riparte', x.dolore >= 3 ? 'Fallo vedere da un fisioterapista o dal medico' : '') };
    if (x.caso === 'sport') return { titolo: 'Oggi ' + String(x.nome || 'altro sport').toLowerCase() + '.', testo: frase('Vale come seduta intensa: niente corsa' + (giu ? ', e gioca senza forzare' : ''), giu ? maiu(P) : '') };
    if (x.caso === 'recupero') return { titolo: 'Oggi recupera.', testo: frase(maiu(scarico || P), x.cosa || 'Camminata o niente: la seduta si sposta da sola') };
    if (x.caso === 'riposo') return { titolo: 'Oggi riposo.', testo: frase(giu ? maiu(P) : 'Fa parte del piano', dom) };
    if (x.dolore === 1) return { titolo: 'Oggi con prudenza.', testo: frase(x.cosa, 'Se il fastidio sale mentre corri, fermati e torna camminando') };
    if (x.full) return { titolo: x.zona === 'yellow' ? 'Oggi piano.' : x.tipo === 'forza' ? 'Oggi forza.' : 'Oggi seduta intera.', testo: frase(x.cosa, 'L\'hai scelta tu: ascolta le gambe nei primi 10 minuti e, se non girano, accorcia') };
    if (giu) return { titolo: x.tipo === 'forza' ? 'Oggi forza leggera.' : 'Oggi piano.', testo: frase(x.cosa, maiu(scarico || P)) };
    var t = x.id === 'LONG' ? 'Oggi il lungo.' : x.id === 'Q' && !x.facile ? 'Oggi si lavora.' : x.tipo === 'forza' ? 'Oggi forza.' : 'Oggi facile.';
    return { titolo: t, testo: frase(x.cosa, x.A ? maiu(P) : 'I dati di stanotte non sono ancora arrivati: per ora vale il piano') };
  }

  // Recupero + check-in + fastidi = zona del giorno. c = { en: energia 1–5, dol: 0–3, full: «mi sento bene, seduta intera» }
  function zonaGiorno(A, c) {
    c = c || {}; var z = A ? A.zone : 'none';
    if (c.full && !(c.dol >= 1)) return z === 'red' ? 'yellow' : z === 'yellow' ? 'green' : z; // «mi sento bene»: da rosso si sale al massimo a facile e corta
    if (c.en && c.en <= 2 && z !== 'red') z = 'yellow';
    if (c.dol === 1 && z !== 'red') z = 'yellow'; if (c.dol >= 2) z = 'red';
    return z;
  }
  // testi = { giorno: riassunto della seduta salvato dall'app }: { id, tipo, t, cosa, min, ora, f, y: versione ridotta, c: versione con carico alto, rec, en, dol, full }
  // Stessi dati e stessa funzione in app e notifiche: la frase è identica.
  function decidi(testi, k, A, pesante, fatto) {
    var x = testi && testi[k], d = testi && testi[shift(k, 1)]; if (!x) return null;
    var z = zonaGiorno(A, { en: x.en ? 1 : null, dol: x.dol || 0, full: x.full }), sed = !/^(GARA|FATTO|SPORT|RIPOSO)$/.test(x.id);
    var caso = x.id === 'GARA' ? 'gara' : x.id === 'FATTO' ? 'fatto' : x.id === 'SPORT' ? 'sport' : x.id === 'RIPOSO' ? (x.rec ? 'recupero' : 'riposo') : z === 'red' ? 'recupero' : 'seduta';
    var y = typeof x.y === 'string' ? { t: x.y } : x.y, v = sed ? (z === 'yellow' && y ? y : pesante && x.c ? x.c : x) : x, cosa = v.cosa || (sed && v.t ? v.t + (v.min ? ': ' + v.min + ' minuti' : '') : '');
    if (caso === 'seduta' && v.salta) caso = 'recupero';
    var dom = !d || d.id === 'FATTO' ? '' : d.id === 'GARA' ? 'la gara' : d.id === 'RIPOSO' ? 'riposo' : String(d.t).replace(/ · .*/, '').replace(/^Forza [AB]$/, 'Forza'); if (dom) dom = dom.charAt(0).toLowerCase() + dom.slice(1);
    var D = decisione({ A: A, zona: z, dolore: x.dol || 0, caso: caso, id: x.id, tipo: x.tipo, facile: !!x.f || (z === 'yellow'), cosa: caso === 'fatto' ? fatto || '' : caso === 'seduta' || v.salta ? cosa : '', nome: x.t, domani: dom, energia: x.en && !x.full, full: !!x.full && (!!x.en || (!!A && (A.zone === 'yellow' || A.zone === 'red'))) });
    D.zona = z; D.caso = caso; D.cosa = caso === 'seduta' ? cosa : ''; D.allena = caso === 'seduta'; D.ora = caso === 'seduta' && !(x.dol >= 2) ? x.ora || '' : ''; return D;
  }

  // Quanti km al massimo la settimana prossima: +10% (almeno +2 km) sulla media delle ultime 3 settimane complete
  function tettoKm(st) { var s = st.settimane.slice(2, 5).map(function (x) { return x.km; }).filter(function (x) { return x > 0; }); if (!s.length) return null; var m = mean(s); return Math.round(Math.max(m * 1.1, m + 2)); }

  // ---------- Sedute strutturate per l'Apple Watch ----------
  // passo = secondi al km [veloce, lento]; fc = battiti [min, max]
  function bersagli(run, st) {
    var T = run && run.tPace;
    return {
      facile: { passo: T ? [Math.round(T * 1.14), Math.round(T * 1.29)] : [390, 430] },
      soglia: T ? { passo: [Math.round(T * 0.98), Math.round(T * 1.04)] } : { passo: [310, 330] },
      gara: { passo: T ? (function (c) { return [c - 8, c + 12]; })(Math.round(Math.max(330, Math.min(380, T * 1.04)))) : [330, 350] },
      forte: T ? { passo: [Math.round(T * 0.92), Math.round(T * 0.97)] } : {}, libero: {}
    };
  }
  function passiDaTesto(txt, B) {
    var t = String(txt || '').replace(/^[^:,]{2,20}:\s*/, ''), out = [], N = null;
    var add = function (t0, extra, b, nome) { return Object.assign({ t: t0, nome: nome }, extra, b); };
    var segs = t.split(/,\s*(?:poi\s+)?|\s\+\s/).map(function (x) { return x.trim(); }).filter(Boolean);
    var q = function (u, n) { return u === 'km' ? { km: n } : { sec: u === '"' ? n : n * 60 }; };
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i], m;
      if (/^rientro/.test(s)) continue;
      if ((m = s.match(/^(\d+) allunghi(?: da (\d+)")?/))) { out.push({ ripeti: +m[1], passi: [add('lavoro', { sec: +(m[2] || 20) }, B.libero, 'Allungo'), add('recupero', { sec: 60 }, {}, 'Piano')] }); continue; }
      if ((m = s.match(/^(\d+) × (\d+)\s*(km|'|")\s*(.*)$/))) {
        var r = m[4], sal = /salita/.test(r), b = /soglia/.test(r) ? B.soglia : /RG/.test(r) ? B.gara : /forte/.test(r) && !sal ? B.forte || {} : B.libero, nm = /soglia/.test(r) ? 'Soglia' : /RG/.test(r) ? 'Ritmo gara' : sal ? 'Salita forte' : /forte/.test(r) ? 'Forte' : 'Brillante';
        var rc = r.match(/rec\. (\d+)('|")/) || r.match(/\/ (\d+)(')/), rs = rc ? (rc[2] === '"' ? +rc[1] : +rc[1] * 60) : /salita/.test(r) ? 90 : 120;
        out.push({ ripeti: +m[1], passi: [add('lavoro', q(m[3], +m[2]), b, nm), add('recupero', { sec: rs }, {}, 'Recupero')] }); continue;
      }
      if ((m = s.match(/^(\d+) km (?:con gli ultimi (\d+)|progressivi \(ultimi (\d+)) a RG/))) { var u = +(m[2] || m[3]); out.push({ ripeti: 1, passi: [add('lavoro', { km: +m[1] - u }, B.facile, 'Facile'), add('lavoro', { km: u }, B.gara, 'Ritmo gara')] }); continue; }
      if ((m = s.match(/^(\d+) km (?:continui )?a (RG|tutta)/))) { out.push({ ripeti: 1, passi: [add('lavoro', { km: +m[1] }, m[2] === 'RG' ? B.gara : B.libero, m[2] === 'RG' ? 'Ritmo gara' : 'Tutta')] }); continue; }
      if ((m = s.match(/^(\d+)' a tutta/))) { out.push({ ripeti: 1, passi: [add('lavoro', { sec: +m[1] * 60 }, B.libero, 'A tutta, uniforme')] }); continue; }
      if ((m = s.match(/^(\d+)(?: (km)|('))\s*facil/))) { var e = add(i === 0 && segs.length > 1 ? 'riscaldamento' : i === segs.length - 1 && i > 0 ? 'defaticamento' : 'lavoro', q(m[2] || m[3], +m[1]), B.facile, 'Facile'); out.push(e.t === 'lavoro' ? { ripeti: 1, passi: [e] } : { fuori: e }); continue; }
      return N;
    }
    return out.length ? out : N;
  }
  function durataPassi(b) { // minuti stimati (6'40"/km per i tratti facili)
    var s = 0; b.forEach(function (x) { var l = x.fuori ? [x.fuori] : x.passi, n = x.fuori ? 1 : x.ripeti; l.forEach(function (p) { s += n * (p.sec || p.km * (p.passo ? mean(p.passo) : 400)); }); }); return Math.round(s / 60);
  }
  function minutiLavoro(b) { var s = 0; (b || []).forEach(function (x) { if (x.fuori) return; x.passi.forEach(function (p) { if (p.t === 'lavoro' && !/Facile|Allungo/.test(p.nome)) s += x.ripeti * (p.sec || p.km * (p.passo ? mean(p.passo) : 330)); }); }); return Math.round(s / 60); }
  function kmPassi(b) { var k = 0; b.forEach(function (x) { var l = x.fuori ? [x.fuori] : x.passi, n = x.fuori ? 1 : x.ripeti; l.forEach(function (p) { k += n * (p.km || p.sec / (p.passo ? mean(p.passo) : p.t === 'recupero' ? 600 : 330)); }); }); return Math.round(k * 10) / 10; }
  function passoTxt(p) { return (p.nome || '') + ' ' + (p.km ? String(p.km).replace('.', ',') + ' km' : p.sec % 60 || p.sec < 60 ? (p.sec >= 60 ? mmss(p.sec) : p.sec + '"') : p.sec / 60 + "'") + (p.passo ? ' a ' + mmss(p.passo[0]) + '–' + mmss(p.passo[1]) + '/km' : p.fc ? ' sotto ' + p.fc[1] + ' battiti' : ''); }
  function descrivi(b) { return b.map(function (x) { return x.fuori ? passoTxt(x.fuori) : (x.ripeti > 1 ? x.ripeti + ' × (' : '') + x.passi.map(passoTxt).join(' + ') + (x.ripeti > 1 ? ')' : ''); }); }

  // ---------- CONTROLLI NELLA GIORNATA (comando Coach) ----------
  // Ogni controllo ha l'ora vera della misura: { t, hrv, fc }. Il nome si ricava dagli allenamenti registrati dal Watch,
  // quindi si aggiorna da solo quando l'allenamento arriva dopo il controllo. Non entrano mai nel recupero del mattino.
  var ORE3 = 3 * 3600000, ATT = { corsa: 'la corsa', forza: 'la forza' };
  function oraRoma(t) { return new Date(t).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }); }
  function tipoControllo(c, h) {
    var w = ((h && h.wlog) || []).filter(function (x) { return x.at && x.min; }).map(function (x) { return { i: x.at - x.min * 60000, f: x.at, tipo: x.tipo }; }).sort(function (a, b) { return b.f - a.f; });
    var dopo = w.filter(function (x) { return c.t >= x.f - 10 * 60000 && c.t > x.i + 5 * 60000 && c.t - x.f <= ORE3; })[0];
    if (dopo) return { tipo: 'dopo', w: dopo, nome: 'Dopo ' + (ATT[dopo.tipo] || "l'allenamento") };
    if (w.some(function (x) { return c.t > x.i && c.t < x.f; })) return { tipo: 'durante', nome: "Durante l'allenamento" };
    if (h && h.hrvMatT && Math.abs(h.hrvMatT - c.t) < 30000) return { tipo: 'mattino', nome: 'Mattino' };
    var pr = w.filter(function (x) { return x.i >= c.t - 60000 && x.i - c.t <= ORE3; }).pop();
    if (pr) return { tipo: 'prima', w: pr, nome: 'Prima ' + (pr.tipo === 'corsa' ? 'della corsa' : pr.tipo === 'forza' ? 'della forza' : "dell'allenamento") };
    return { tipo: 'libero', nome: 'Controllo' };
  }
  function perc(a, b) { var p = Math.round((a / b - 1) * 100); return (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p) + '%'; }
  // h = dati del giorno; passati = giorni precedenti (dal più recente), per la media dello stesso tipo di controllo
  function controlli(h, passati) {
    var l = ((h && h.checks) || []).slice().sort(function (a, b) { return a.t - b.t; });
    return l.map(function (c) {
      var k = tipoControllo(c, h), o = { t: c.t, ora: oraRoma(c.t), hrv: c.hrv, fc: c.fc, tipo: k.tipo, nome: k.nome, nota: '' };
      if (k.tipo === 'dopo') {
        var p = l.filter(function (x) { return x.t <= k.w.i + 60000 && x.hrv; }).pop();
        if (p && c.hrv) {
          var r = c.hrv / p.hrv, f = c.fc && p.fc ? c.fc - p.fc : null;
          o.nota = 'Rispetto alle ' + oraRoma(p.t) + ': HRV ' + perc(c.hrv, p.hrv) + (f != null ? ', FC ' + (f > 0 ? '+' : f < 0 ? '−' : '') + Math.abs(f) : '') + '. ' +
            (r < 0.85 ? "Dopo uno sforzo è normale: conta quanto risale nelle ore dopo." : r <= 1.15 ? 'Differenza piccola: lo sforzo si vede poco.' : "Più alto di prima: da solo non vuol dire che hai già recuperato.");
        } else if (c.hrv) o.nota = 'Dopo uno sforzo un HRV più basso è normale. Per il confronto fai un controllo anche prima.';
      } else if ((k.tipo === 'prima' || k.tipo === 'libero') && c.hrv) {
        var v = []; (passati || []).forEach(function (g) { if (g && g.checks) g.checks.forEach(function (x) { if (x.hrv && tipoControllo(x, g).tipo === k.tipo) v.push(x.hrv); }); });
        if (v.length >= 4) { var m = v.reduce(function (a, b) { return a + b; }, 0) / v.length, q = c.hrv / m; o.nota = (q < 0.85 || q > 1.15 ? 'HRV ' + perc(c.hrv, m) + ' sulla tua media' : 'In linea con la tua media') + (k.tipo === 'prima' ? ' prima di allenarti' : ' dei controlli in giornata') + ' (' + Math.round(m) + ').'; }
      }
      return o;
    });
  }

  G.MOTORE = { controlli: controlli, oraRoma: oraRoma, carico: carico, passo: ritmoDi, dubbia: dubbia, stato: stato, seduteDi: seduteDi, dolore: dolore, ZONE_CORPO: ZONE_CORPO, DOLORE: DOLORE, RPE_FB: RPE_FB, soglia: soglia, fasce: fasce, intensita: intensita, deriva: deriva, chilometri: chilometri, passoRif: passoRif, rifPrima: rifPrima, FC_RIF: FC_RIF, analizza: analizza, testoAnalisi: testoAnalisi, limiti: limiti, recupero: recupero, ZONE: ZONE, perche: perche, decisione: decisione, decidi: decidi, zonaGiorno: zonaGiorno, ore: ore, vir: vir, tettoKm: tettoKm, bersagli: bersagli, passiDaTesto: passiDaTesto, durataPassi: durataPassi, minutiLavoro: minutiLavoro, kmPassi: kmPassi, r1: r1, descrivi: descrivi, mmss: mmss, shift: shift };
})(typeof globalThis !== 'undefined' ? globalThis : window);
