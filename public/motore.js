// Motore di analisi degli allenamenti: lo stesso file gira nell'app (window.MOTORE) e sul server (import '../public/motore.js').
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
    st.giudizio = giudizio(st);
    st.stima = stima(tutte.filter(function (x) { return x.k > shift(oggi, -60); }), L, run);
    st.efficienza = efficienza(tutte, oggi);
    return st;
  }

  function giudizio(st) {
    var r = st.rapporto, f = st.forma;
    if (!st.storia) return { liv: 'vuoto', titolo: 'Carico', testo: 'Registra le sedute: servono per calcolare fitness, fatica e forma.' };
    if (r != null && r > 1.5 && st.acuto > 120) return { liv: 'rischio', titolo: 'Carico salito in fretta', testo: 'Negli ultimi 7 giorni hai fatto il ' + Math.round((r - 1) * 100) + "% in più della tua settimana media: per 3–4 giorni solo facile." };
    if (f < -25) return { liv: 'rischio', titolo: 'Fatica alta', testo: 'La fatica supera di molto la fitness: scarica finché la forma torna sopra −20.' };
    if (r != null && r > 1.3 && st.acuto > 120) return { liv: 'alto', titolo: 'Carico in salita', testo: 'Settimana più pesante del solito: non aggiungere altro, tieni facile la prossima corsa.' };
    if (r != null && r < 0.8) return { liv: 'basso', titolo: 'Carico in calo', testo: "Stai facendo meno del solito: se l'HRV è buona c'è spazio per la seduta di qualità o qualche km in più." };
    if (f > 8) return { liv: 'fresco', titolo: 'Fresco', testo: 'Sei riposato: momento buono per la qualità o un test.' };
    return { liv: 'ok', titolo: 'Carico in equilibrio', testo: 'Stai costruendo al ritmo giusto: continua così.' };
  }

  // Minuti per intensità: facile < 90% della soglia, media 90–95%, alta oltre. Usa i dati al minuto o i km, se ci sono, altrimenti la FC media
  function fasce(lg, L) {
    var o = [0, 0, 0], add = function (hr, m) { o[hr < L * 0.9 ? 0 : hr < L * 0.95 ? 1 : 2] += m; };
    if (lg.hb && Object.keys(lg.hb).length) Object.keys(lg.hb).forEach(function (b) { add(+b + 2, lg.hb[b]); });
    else if (lg.sp && lg.sp.filter(function (s) { return s[1]; }).length >= 3) lg.sp.forEach(function (s) { add(s[1] || lg.hr, s[0] / 60); });
    else if (lg.hr) add(lg.hr, lg.min);
    return o;
  }
  function intensita(l, L) {
    if (!L) return null; var t = [0, 0, 0], n = 0;
    l.forEach(function (x) { if (x.lg.tipo !== 'corsa' || !x.lg.hr) return; n++; fasce(x.lg, L).forEach(function (m, i) { t[i] += m; }); });
    var s = t[0] + t[1] + t[2]; if (!s) return null;
    return { corse: n, facile: Math.round(t[0] / s * 100), media: Math.round(t[1] / s * 100), alta: Math.round(t[2] / s * 100), minuti: Math.round(s) };
  }

  // Deriva cardiaca: quanto cala il rapporto velocità/FC tra prima e seconda metà (senza il primo km). Ha senso solo su corse regolari
  function deriva(lg) {
    var s = (lg.sp || []).filter(function (x) { return x[0] > 0 && x[1] > 60; }); if (s.length < 6) return null;
    s = s.slice(1); var v = s.map(function (x) { return 1000 / x[0]; }); if (sd(v) / mean(v) > 0.07) return null;
    var h = Math.floor(s.length / 2), e = function (a) { var t = 0, b = 0; a.forEach(function (x) { t += x[0]; b += x[0] * x[1]; }); return a.length * 1000 / t / (b / t); };
    return r1((1 - e(s.slice(-h)) / e(s.slice(0, h))) * 100);
  }
  // metri al minuto per battito: cresce quando corri più veloce a parità di FC
  function ef(lg) { return lg.tipo === 'corsa' && lg.km > 2 && lg.min >= 20 && lg.hr > 80 && !lg.parziale ? lg.km * 1000 / lg.min / lg.hr : null; }
  function efficienza(l, oggi) {
    var a = [], b = []; l.forEach(function (x) { var e = ef(x.lg); if (!e) return; if (x.k > shift(oggi, -21)) a.push(e); else if (x.k > shift(oggi, -63)) b.push(e); });
    if (a.length < 3 || b.length < 3) return null; return { delta: r1((median(a) / median(b) - 1) * 100), recenti: a.length, prima: b.length };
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

  // Lettura della singola seduta
  function leggi(lg, st, prevista) {
    var L = st && st.soglia && st.soglia.bpm, o = [], c = carico(lg, L);
    if (lg.tipo !== 'corsa') { o.push('Carico ' + c + (lg.rpeStimata ? ' (fatica stimata: correggila se serve)' : '') + '.'); return { carico: c, note: o }; }
    var pc = L && lg.hr ? lg.hr / L : null, f = L && lg.hr ? fasce(lg, L) : null, tot = f ? f[0] + f[1] + f[2] : 0, d = deriva(lg);
    if (pc) {
      var facile = tot ? f[0] / tot : (pc < 0.9 ? 1 : 0);
      if (prevista === 'RUN' || prevista === 'LONG') o.push(facile >= 0.75 ? 'Facile davvero, come doveva essere.' : 'Troppo forte per una corsa facile: ' + (facile < 0.1 ? 'quasi tutta sopra la zona facile' : 'solo il ' + Math.round(facile * 100) + '% del tempo in zona facile') + ". La prossima resta sotto " + Math.round(L * 0.9) + ' battiti.');
      else if (prevista === 'Q') o.push(f && f[2] >= 8 ? Math.round(f[2]) + "' ad alta intensità: stimolo centrato." : 'Poca intensità per una seduta di qualità.');
      else o.push(pc < 0.9 ? 'Intensità facile (' + Math.round(pc * 100) + '% della soglia).' : pc < 0.95 ? 'Intensità media (' + Math.round(pc * 100) + '% della soglia): faticosa, ma rende meno di facile o soglia.' : 'Intensità alta (' + Math.round(pc * 100) + '% della soglia).');
    }
    if (d != null) o.push(d <= 5 ? 'Deriva cardiaca ' + String(d).replace('.', ',') + '%: base aerobica solida a questo ritmo.' : 'Deriva cardiaca ' + String(d).replace('.', ',') + '%: nel finale il cuore è salito a parità di ritmo, parti più piano.');
    return { carico: c, deriva: d, note: o };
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

  G.MOTORE = { controlli: controlli, oraRoma: oraRoma, carico: carico, stato: stato, soglia: soglia, fasce: fasce, deriva: deriva, leggi: leggi, tettoKm: tettoKm, bersagli: bersagli, passiDaTesto: passiDaTesto, durataPassi: durataPassi, kmPassi: kmPassi, r1: r1, descrivi: descrivi, mmss: mmss, shift: shift };
})(typeof globalThis !== 'undefined' ? globalThis : window);
