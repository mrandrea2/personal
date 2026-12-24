// Scrive un file .workout per l'app Allenamento dell'Apple Watch (WorkoutPlan di WorkoutKit in protobuf binario).
// Apple non pubblica il formato: i campi seguono la mappa pubblica dei progetti dotworkout e bibixx/workoutkit; il codice è nostro.
import { randomUUID } from 'node:crypto';

const varint = n => { const o = []; n = BigInt(n); while (n > 127n) { o.push(Number(n & 127n) | 128); n >>= 7n; } o.push(Number(n)); return Buffer.from(o); };
const u = (f, n) => Buffer.concat([varint(f << 3), varint(n)]);
const dbl = (f, x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return Buffer.concat([varint((f << 3) | 1), b]); };
const len = (f, b) => { const x = typeof b === 'string' ? Buffer.from(b, 'utf8') : b; return Buffer.concat([varint((f << 3) | 2), varint(x.length), x]); };
const msg = (...p) => Buffer.concat(p.filter(Boolean));

const quant = (unit, value) => msg(u(1, unit), dbl(2, value)); // distanza: 1 m, 2 km · tempo: 1 s, 2 min
const goal = s => s.km ? msg(u(1, 3), len(4, quant(2, s.km))) : s.sec ? msg(u(1, 1), len(2, s.sec % 60 ? quant(1, s.sec) : quant(2, s.sec / 60))) : msg(u(1, 4));
const speed = secKm => msg(len(1, quant(1, 1000 / secKm)), len(2, quant(1, 1))); // metri in 1 secondo
function alert(s) {
  if (s.passo) return msg(u(1, 1), u(2, 2), len(4, len(2, msg(len(1, speed(Math.max(...s.passo))), len(2, speed(Math.min(...s.passo))))))); // velocità media, prima il limite lento
  if (s.fc) return msg(u(1, 5), u(2, 2), len(7, len(2, msg(len(1, dbl(1, s.fc[0])), len(2, dbl(1, s.fc[1]))))));
  return null;
}
const step = s => { const a = alert(s); return msg(len(1, goal(s)), a && len(2, a), s.nome && len(3, s.nome)); };

export function workoutFile(nome, blocchi) {
  let warm = null, cool = null; const b = [];
  for (const x of blocchi) {
    if (x.fuori) { if (x.fuori.t === 'riscaldamento' && !warm && !b.length) { warm = x.fuori; continue; } if (x.fuori.t === 'defaticamento' && !cool) { cool = x.fuori; continue; } }
    const passi = x.fuori ? [x.fuori] : x.passi;
    b.push(msg(...passi.map(s => len(1, msg(u(1, s.t === 'recupero' ? 2 : 1), len(2, step(s))))), u(2, x.fuori ? 1 : x.ripeti)));
  }
  const custom = msg(u(1, 37), u(2, 3), len(3, nome), warm && len(4, step(warm)), ...b.map(x => len(5, x)), cool && len(6, step(cool)));
  return msg(len(9, randomUUID().toUpperCase()), len(11, custom), u(1000, 1), u(1002, 5));
}

// Controlla e ripulisce i passi che arrivano dall'app
export function pulisci(blocchi) {
  const num = (x, a, b) => typeof x === 'number' && x >= a && x <= b ? x : null;
  const paio = (x, a, b) => Array.isArray(x) && x.length === 2 && num(x[0], a, b) && num(x[1], a, b) && x[0] !== x[1] ? [Math.min(...x), Math.max(...x)] : null;
  const P = s => { if (!s) return null; const km = num(s.km, 0.05, 50), sec = num(s.sec, 5, 14400); if (!km && !sec) return null;
    const o = { t: ['riscaldamento', 'lavoro', 'recupero', 'defaticamento'].includes(s.t) ? s.t : 'lavoro', nome: String(s.nome || '').slice(0, 30) }; if (km) o.km = km; else o.sec = Math.round(sec);
    const p = paio(s.passo, 150, 900), f = paio(s.fc, 60, 210); if (p) o.passo = p; else if (f) o.fc = f; return o; };
  const out = [];
  for (const x of (Array.isArray(blocchi) ? blocchi : []).slice(0, 30)) {
    if (x && x.fuori) { const s = P(x.fuori); if (s) out.push({ fuori: s }); continue; }
    const passi = ((x && x.passi) || []).slice(0, 10).map(P).filter(Boolean); if (passi.length) out.push({ ripeti: Math.min(98, Math.max(1, Math.round(x.ripeti) || 1)), passi });
  }
  return out;
}
