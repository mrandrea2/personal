// Funzioni condivise dalle API (i file che iniziano con _ non diventano indirizzi su Vercel)
import { createHash, timingSafeEqual } from 'node:crypto';

const TOKEN_SHA256 = '2916d9ceea0915f537ac06c396e8c62ac60a48adddfe002a90d66fc4f9813e25';

function authorized(req) {
  const h = req.headers.authorization || '';
  const t = (h.startsWith('Bearer ') ? h.slice(7) : (req.headers['x-token'] || '')).trim();
  if (!t) return false;
  const a = Buffer.from(createHash('sha256').update(t).digest('hex'));
  const b = Buffer.from(TOKEN_SHA256);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Cerca le variabili di Upstash anche se Vercel le ha create con un prefisso (es. STORAGE_KV_REST_API_URL)
function redisConf() {
  const env = process.env;
  const pairs = [['KV_REST_API_URL', 'KV_REST_API_TOKEN'], ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']];
  for (const [u, t] of pairs) {
    for (const k of Object.keys(env)) {
      if (!k.endsWith(u)) continue;
      const prefix = k.slice(0, k.length - u.length);
      const url = env[k], token = env[prefix + t];
      if (url && token && /^https?:\/\//.test(url)) return { url: url.replace(/\/$/, ''), token };
    }
  }
  return null;
}
async function redis(conf, cmds) {
  const r = await fetch(conf.url + '/pipeline', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + conf.token, 'content-type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!r.ok) throw new Error('Redis ' + r.status);
  return r.json();
}


export { authorized, redisConf, redis };
