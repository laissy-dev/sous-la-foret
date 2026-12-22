// Le sol nu d'un carré d'un kilomètre : une altitude par mètre, sans les arbres (MNT LiDAR HD, par l'API Douar).
// Format des réponses : https://douar.parcelx.fr/documentation/reference/api-http (DTG1, DTM1).
import { apiClient } from '../vendor/douar-0.9.2.js';
import { CLE_DOUAR } from './config.js';

const SUD = 6_000_000, MAILLES = 64, BLOC = 250;
export const COTE = 1000;
const adresse = apiClient(undefined, CLE_DOUAR);

/** Le carré d'un kilomètre autour d'un point, calé sur la grille des tuiles (Lambert 93). */
export function carre(x, y) {
  const caler = (v) => Math.round((v - COTE / 2) / BLOC) * BLOC;
  return { x0: caler(x), y0: caler(y - SUD) + SUD, cote: COTE };
}

/** Une tuile DTM1 : 65 × 65 altitudes, du sud-ouest au nord-est. */
function tuile(octets) {
  const v = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  if (octets.length < 32 || octets[5] !== MAILLES || octets[6] & 4) return null;
  const n = (MAILLES + 1) ** 2, bas = v.getFloat32(16, true), pas = v.getFloat32(20, true), z = new Float32Array(n);
  let q = 0;
  for (let i = 0; i < n; i++) {
    const d = octets[32 + i] + 256 * octets[32 + n + i];
    q = (q + (d % 2 ? -(d + 1) / 2 : d / 2)) & 0xffff;
    z[i] = q === 0xffff ? NaN : bas + q * pas;
  }
  return z;
}

async function bloc(bx, by, signal) {
  for (let essai = 0; ; essai++) {
    const r = await fetch(adresse(`/api/v1/terrain/13/${bx}/${by}/children?depth=2`), { signal });
    if (r.status === 404) return [];
    if (r.status === 402) throw new Error('Le quota de cartes est épuisé. Revenez plus tard.');
    if (r.status === 401 || r.status === 403) throw new Error('La clé de la carte est refusée ici.');
    if (r.ok) {
      const o = new Uint8Array(await r.arrayBuffer()), v = new DataView(o.buffer), n = v.getUint32(4, true), sortie = [];
      let ou = 8 + 16 * n;
      for (let i = 0; i < n; i++) {
        const e = 8 + 16 * i, long = v.getUint32(e + 12, true), z = long ? tuile(o.subarray(ou, ou + long)) : null;
        if (z) sortie.push([v.getUint32(e + 4, true), v.getUint32(e + 8, true), z]);
        ou += long;
      }
      return sortie;
    }
    if (essai >= 2) throw new Error(`Le relevé ne répond pas (${r.status}). Réessayez dans un instant.`);
    await new Promise((ok) => setTimeout(ok, 1500 * (essai + 1)));
  }
}

/** Les altitudes du carré, première ligne au nord ; NaN sans donnée. `dire(part)` suit la lecture. */
export async function lireSol(c, signal, dire = () => {}) {
  const n = c.cote, z = new Float32Array(n * n).fill(NaN), file = [];
  for (let j = 0; j < n / BLOC; j++) for (let i = 0; i < n / BLOC; i++) file.push([c.x0 / BLOC + i, (c.y0 - SUD) / BLOC + j]);
  const total = file.length, T = BLOC / 4, maille = T / MAILLES;
  let fait = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let b; (b = file.shift());) {
      for (const [tx, ty, h] of await bloc(b[0], b[1], signal)) {
        const ox = tx * T - c.x0, oy = ty * T + SUD - c.y0;
        for (let y = Math.max(0, Math.floor(oy)); y < Math.min(n, oy + T); y++) for (let x = Math.max(0, Math.floor(ox)); x < Math.min(n, ox + T); x++) {
          const u = (x + 0.5 - ox) / maille, v = (y + 0.5 - oy) / maille;
          if (u < 0 || v < 0 || u >= MAILLES || v >= MAILLES) continue;
          const a = u | 0, d = v | 0, fu = u - a, fv = v - d, k = d * (MAILLES + 1) + a;
          z[(n - 1 - y) * n + x] = (h[k] * (1 - fu) + h[k + 1] * fu) * (1 - fv) + (h[k + MAILLES + 1] * (1 - fu) + h[k + MAILLES + 2] * fu) * fv;
        }
      }
      dire(++fait / total);
    }
  }));
  return z;
}
