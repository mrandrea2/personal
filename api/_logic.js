// Recupero, carico, analisi e decisione stanno in /public/motore.js, lo stesso file dell'app: qui solo l'ora di Roma e i testi delle notifiche.
// stato = quello che l'app salva in coach:stato { testi, run, registro }.
import { riserva } from './_plan.js';
import '../public/motore.js';
const M = globalThis.MOTORE;
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
export function romeNow(ms = Date.now()) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { key: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, wd };
}
export const shiftKey = M.shift, hm = M.ore;
export function carichi(days, k, stato) {
  const g = {}, reg = (stato && stato.registro) || {};
  for (const d of new Set([...Object.keys(days), ...Object.keys(reg)])) { const l = M.seduteDi((days[d] || {}).wlog, reg[d]); if (l.length) g[d] = l; }
  return M.stato(g, k, (stato && stato.run) || {});
}
// La decisione del giorno con gli stessi dati e la stessa funzione dell'app
export function decidi(days, k, stato) {
  const S = stato || {}, testi = { ...(S.testi || {}) }; testi[k] = testi[k] || riserva(k); testi[shiftKey(k, 1)] = testi[shiftKey(k, 1)] || riserva(shiftKey(k, 1));
  if (!testi[k]) return null;
  const q = M.dolore(S.registro || {}, k), C = carichi(days, k, S), A = M.recupero(days, k);
  testi[k] = { ...testi[k], dol: q ? q.v : 0 };
  return { A, C, D: M.decidi(testi, k, A, C.giudizio.liv === 'rischio') };
}
const alle = D => (D.ora ? ` Ore ${D.ora.split('–')[0]}.` : '');
export function morningMessage(days, k, stato) {
  const x = decidi(days, k, stato); if (!x || !x.D || !x.A) return null;
  return { title: `${x.D.titolo.replace(/\.$/, '')} · recupero ${x.A.score}/100`, body: `${x.D.testo}${alle(x.D)}${x.D.allena && x.C.giudizio.liv === 'rischio' ? ' Carico alto: niente extra.' : ''}`, zone: x.D.zona };
}
export function promemoriaSeduta(days, k, stato, ora) {
  const x = decidi(days, k, stato); if (!x || !x.D || !x.D.allena) return null;
  return { title: x.D.titolo.replace(/\.$/, ''), body: `${x.D.cosa}.${x.D.ora && +x.D.ora.slice(0, 2) >= (ora || 0) ? alle(x.D) : ''}` };
}
// Analisi scritta subito dopo l'allenamento: la mostra il comando «Allenamento» sull'iPhone
export function dopoAllenamento(days, k, lg, stato) {
  const S = stato || {}, C = carichi(days, k, S), pv = ((S.registro || {})[k] || {}).pv, d = (S.testi || {})[shiftKey(k, 1)] || riserva(shiftKey(k, 1)), v = n => M.vir(M.r1(n));
  const prev = lg.tipo === 'corsa' && pv ? { id: pv.id, facile: !!pv.f, test: !!pv.te, min: pv.min, km: pv.km, lavoro: pv.l, passo: M.bersagli(S.run || {}, C).facile.passo } : null;
  const R = M.analizza(lg, C, prev, M.rifPrima(C, k)), out = [R.titolo];
  out.push([lg.km ? `${v(lg.km)} km${lg.parziale ? ' (parziali)' : ''}` : null, `${lg.min} minuti`, lg.km && !lg.parziale ? `${M.mmss(M.passo(lg))}/km` : null, lg.hr ? `${lg.hr} battiti` : null].filter(Boolean).join(' · '));
  if (R.righe.length) out.push('', ...R.righe.map(r => `${{ ok: '✓', warn: '!', bad: '!', info: '·' }[r.s]} ${r.n}: ${r.v}`));
  if (R.lezione) out.push('', 'La prossima volta: ' + R.lezione.charAt(0).toLowerCase() + R.lezione.slice(1));
  if (lg.parziale) out.push('', 'Km incompleti: in Comandi, nelle due azioni che cercano battiti e distanza, spegni «Limite».');
  if (d) out.push('', `Domani: ${d.id === 'RIPOSO' ? 'riposo' : String(d.t).replace(/^Forza [AB] · /, 'forza, ').replace(/^./, c => c.toLowerCase())}.`);
  return out.join('\n');
}
