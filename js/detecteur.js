// Le détecteur : dans un carré de sol nu, les formes que la nature fait rarement seule. Tourne dans un Worker.
//
//   1. le relief local : l'altitude moins la pente générale ;
//   2. les lignes : crêtes et creux allongés, plus hauts (ou plus bas) que leurs DEUX côtés. Le bord d'un plateau,
//      haut d'un seul côté, est ainsi écarté ;
//   3. les enceintes : autour d'un centre, le tour fermé qui suit le mieux ces lignes (programmation dynamique) ;
//   4. les tertres : bosses rondes isolées ;
//   5. les levées : longues lignes très droites.
//
// Aucun apprentissage : chaque note se lit et se discute. x, y en mètres depuis le coin nord-ouest du carré.

const PI2 = Math.PI * 2;
const borne = (v, a, b) => (v < a ? a : v > b ? b : v);
const lisse = (a, b, v) => { const t = borne((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Flou gaussien approché : trois moyennes glissantes. */
function flou(src, n, sigma) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let a = Float32Array.from(src), b = new Float32Array(n * n);
  const passe = (de, vers, pas, saut) => {
    const k = 1 / (2 * r + 1);
    for (let l = 0; l < n; l++) {
      const o = l * saut;
      let s = de[o] * r;
      for (let i = 0; i < r; i++) s += de[o + Math.min(n - 1, i) * pas];
      for (let i = 0; i < n; i++) {
        s += de[o + Math.min(n - 1, i + r) * pas];
        vers[o + i * pas] = s * k;
        s -= de[o + Math.max(0, i - r) * pas];
      }
    }
  };
  for (let p = 0; p < 3; p++) { passe(a, b, 1, n); passe(b, a, n, 1); }
  return a;
}

function boucher(z, n) {
  let vides = 0, somme = 0;
  for (const v of z) if (v === v) somme += v; else vides++;
  if (!vides || vides === z.length) return vides / z.length;
  const moyenne = somme / (z.length - vides), plein = new Float32Array(n * n), poids = new Float32Array(n * n);
  for (let i = 0; i < z.length; i++) if (z[i] === z[i]) { plein[i] = z[i] - moyenne; poids[i] = 1; }
  const a = flou(plein, n, 12), b = flou(poids, n, 12);
  for (let i = 0; i < z.length; i++) if (z[i] !== z[i]) z[i] = moyenne + (b[i] > 0.01 ? a[i] / b[i] : 0);
  return vides / z.length;
}

/** Les lignes d'un signe (1 : crêtes, -1 : creux) : force de 0 à 1, normale, hauteur sur le côté le moins marqué. */
function lignes(g, relief, n, signe) {
  const force = new Float32Array(n * n), nx = new Float32Array(n * n), ny = new Float32Array(n * n), haut = new Float32Array(n * n), brut = new Float32Array(n * n);
  const h = 2, bord = 10;
  for (let y = bord; y < n - bord; y++) for (let x = bord; x < n - bord; x++) {
    const i = y * n + x, c = g[i];
    const xx = (g[i + h] + g[i - h] - 2 * c) / (h * h), yy = (g[i + h * n] + g[i - h * n] - 2 * c) / (h * h);
    const xy = (g[i + h + h * n] + g[i - h - h * n] - g[i + h - h * n] - g[i - h + h * n]) / (4 * h * h);
    const m = (xx + yy) / 2, d = Math.hypot((xx - yy) / 2, xy), l = signe > 0 ? m - d : m + d, autre = signe > 0 ? m + d : m - d;
    const courbe = -signe * l;
    if (courbe <= 0.004) continue;
    // La normale : la direction où le sol se courbe le plus.
    let vx = xy, vy = l - xx;
    if (Math.abs(vx) + Math.abs(vy) < 1e-7) { vx = Math.abs(xx) > Math.abs(yy) ? 1 : 0; vy = 1 - vx; }
    const v = Math.hypot(vx, vy); vx /= v; vy /= v;
    let cote = 0;
    for (const e of [5, 8]) {
      const a = Math.round(y + vy * e) * n + Math.round(x + vx * e), b = Math.round(y - vy * e) * n + Math.round(x - vx * e);
      cote = Math.max(cote, Math.min(signe * (relief[i] - relief[a]), signe * (relief[i] - relief[b])));
    }
    if (cote < 0.06) continue;
    nx[i] = vx; ny[i] = vy; haut[i] = cote;
    brut[i] = cote * borne(1 - Math.abs(autre) / (courbe + 1e-6), 0.25, 1);
  }
  // Un talus de 20 cm compte dans une forêt plate, pas dans un pierrier.
  const bruit = flou(brut, n, 45);
  for (let y = bord; y < n - bord; y++) for (let x = bord; x < n - bord; x++) {
    const i = y * n + x;
    if (!brut[i]) continue;
    // La ligne doit continuer : on moyenne le long d'elle, sur 7 m de part et d'autre.
    const tx = -ny[i], ty = nx[i];
    let s = 0;
    for (let k = -7; k <= 7; k++) {
      const j = Math.round(y + ty * k) * n + Math.round(x + tx * k);
      if (brut[j]) s += brut[j] * Math.abs(nx[j] * nx[i] + ny[j] * ny[i]) ** 2;
    }
    s /= 15;
    force[i] = lisse(0.07, 0.3, s) * lisse(1.3, 3.4, s / (bruit[i] + 0.015));
  }
  return { force, nx, ny, haut };
}

/** Les centres entourés de lignes : chaque ligne vote des deux côtés, secteur par secteur. */
function centres(L, n, r0, r1) {
  const P = 4, m = n / P, vus = new Uint32Array(m * m);
  for (let y = 0; y < n; y += 2) for (let x = 0; x < n; x += 2) {
    const i = y * n + x;
    if (L.force[i] < 0.25) continue;
    for (const s of [1, -1]) {
      const a = Math.atan2(-s * L.ny[i], -s * L.nx[i]), bit = 1 << (Math.floor((a / PI2 + 1) * 24) % 24);
      for (let r = r0; r <= r1; r += 3) {
        // Un éventail de ±20° : un carré ou un ovale ne pointent pas tous vers le même centre.
        for (const e of [-0.35, 0, 0.35]) {
          const c = Math.cos(e), q = Math.sin(e), dx = s * (L.nx[i] * c - L.ny[i] * q), dy = s * (L.nx[i] * q + L.ny[i] * c);
          const X = Math.round((x + dx * r) / P), Y = Math.round((y + dy * r) / P);
          if (X >= 0 && Y >= 0 && X < m && Y < m) vus[Y * m + X] |= bit;
        }
      }
    }
  }
  const compte = (v) => { let c = 0; while (v) { v &= v - 1; c++; } return c; };
  const notes = new Uint8Array(m * m), sortie = [];
  for (let i = 0; i < m * m; i++) notes[i] = compte(vus[i]);
  for (let y = 2; y < m - 2; y++) for (let x = 2; x < m - 2; x++) {
    const v = notes[y * m + x];
    if (v < 13) continue;
    let somme = 0, max = true;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const w = notes[(y + b) * m + x + a]; somme += w; if (w > v) max = false; }
    if (max) sortie.push({ x: x * P, y: y * P, v: v + somme / 100 });
  }
  return sortie.sort((a, b) => b.v - a.v).slice(0, 260);
}

const K = 72;
/** Le tour fermé le mieux suivi autour d'un centre, ou null. */
function tour(L, n, cx, cy, r0, r1) {
  const pas = 2, R = Math.floor((r1 - r0) / pas) + 1, val = new Float32Array(K * R);
  for (let k = 0; k < K; k++) {
    const a = (k / K) * PI2, c = Math.cos(a), s = Math.sin(a);
    for (let q = 0; q < R; q++) {
      const r = r0 + q * pas, x = Math.round(cx + c * r), y = Math.round(cy + s * r);
      if (x < 2 || y < 2 || x >= n - 2 || y >= n - 2) { val[k * R + q] = -0.3; continue; }
      let best = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const i = (y + dy) * n + x + dx;
        if (L.force[i] > 0) best = Math.max(best, L.force[i] * lisse(0.45, 0.85, Math.abs(L.nx[i] * c + L.ny[i] * s)));
      }
      val[k * R + q] = best;
    }
  }
  // Deux tours d'affilée : le second oublie d'où l'on est parti, le chemin se referme de lui-même.
  const N = 2 * K, vient = new Int16Array(N * R);
  let avant = new Float32Array(R), apres = new Float32Array(R);
  for (let k = 0; k < N; k++) {
    for (let q = 0; q < R; q++) {
      const saut = Math.max(1, Math.ceil(((r0 + q * pas) * PI2) / K / pas));
      let m = -1e9, d = q;
      for (let p = Math.max(0, q - saut); p <= Math.min(R - 1, q + saut); p++) {
        const v = avant[p] - (0.16 * Math.abs(p - q)) / saut;
        if (v > m) { m = v; d = p; }
      }
      apres[q] = m + val[(k % K) * R + q]; vient[k * R + q] = d;
    }
    [avant, apres] = [apres, avant];
  }
  let q = 0;
  for (let i = 1; i < R; i++) if (avant[i] > avant[q]) q = i;
  const rayons = new Float32Array(K), forces = new Float32Array(K);
  for (let k = N - 1; k >= 0; k--) {
    if (k >= K) { rayons[k - K] = r0 + q * pas; forces[k - K] = Math.max(0, val[(k - K) * R + q]); }
    q = vient[k * R + q];
  }
  let couvert = 0, trou = 0, long = 0;
  for (let k = 0; k < 2 * K; k++) {
    if (forces[k % K] > 0.3) { if (k < K) couvert++; long = 0; } else { long++; trou = Math.max(trou, long); }
  }
  return { rayons, forces, fermeture: couvert / K, trou: Math.min(trou, K) / K };
}

function mesurer(L, n, cx, cy, t) {
  const pts = [];
  let hauteur = 0, poids = 0;
  for (let k = 0; k < K; k++) {
    const a = (k / K) * PI2, x = cx + Math.cos(a) * t.rayons[k], y = cy + Math.sin(a) * t.rayons[k];
    pts.push([x, y]);
    let h = 0;
    for (let b = -2; b <= 2; b++) for (let c = -2; c <= 2; c++) h = Math.max(h, L.haut[borne(Math.round(y) + b, 0, n - 1) * n + borne(Math.round(x) + c, 0, n - 1)]);
    if (t.forces[k] > 0.3) { hauteur += h; poids++; }
  }
  let aire = 0, perimetre = 0;
  for (let k = 0; k < K; k++) { const p = pts[k], q = pts[(k + 1) % K]; aire += p[0] * q[1] - q[0] * p[1]; perimetre += Math.hypot(p[0] - q[0], p[1] - q[1]); }
  aire = Math.abs(aire) / 2;
  // Carré ou rond ? L'harmonique d'ordre 4 du rayon ressort pour un carré ; un cercle n'a pas d'harmonique.
  const moy = t.rayons.reduce((s, r) => s + r, 0) / K, harmo = (o) => {
    let c = 0, s = 0;
    for (let k = 0; k < K; k++) { const a = (k / K) * PI2 * o; c += (t.rayons[k] - moy) * Math.cos(a); s += (t.rayons[k] - moy) * Math.sin(a); }
    return (2 * Math.hypot(c, s)) / K / moy;
  };
  const h2 = harmo(2), h3 = harmo(3), h4 = harmo(4), ecart = Math.sqrt(t.rayons.reduce((s, r) => s + (r - moy) ** 2, 0) / K) / moy;
  const plan = h4 > 0.045 && h4 > 1.3 * h3 ? 'carre' : ecart < 0.09 && h2 < 0.09 ? 'rond' : 'libre';
  return { pts, hauteur: hauteur / Math.max(1, poids), aire, compacite: (4 * Math.PI * aire) / perimetre ** 2, plan, moyen: moy };
}

/** Le désordre dedans et autour : un vrai enclos est net sur un sol calme, un ravin est agité partout. */
function desordre(calme, n, x, y, rayons) {
  const part = (a, b) => {
    let s = 0, c = 0;
    for (let k = 0; k < K; k += 2) for (let f = a; f <= b; f += (b - a) / 6) {
      const r = rayons[k] * f, X = Math.round(x + Math.cos((k / K) * PI2) * r), Y = Math.round(y + Math.sin((k / K) * PI2) * r);
      if (X >= 0 && Y >= 0 && X < n && Y < n) { s += calme[Y * n + X]; c++; }
    }
    return c ? s / c : 0;
  };
  return { dedans: part(0.1, 0.72), dehors: part(1.35, 2.1) };
}

function enceintes(L, n, signe, sol) {
  const trouvees = [];
  for (const [r0, r1] of [[10, 34], [24, 84], [64, 190]]) {
    for (const c of centres(L, n, r0, r1)) {
      let { x, y } = c, t = tour(L, n, x, y, r0 * 0.75, r1);
      if (t.fermeture < 0.4) continue;
      // Recentrer une fois sur le tour trouvé : le chemin y gagne.
      let sx = 0, sy = 0;
      for (let k = 0; k < K; k++) { const a = (k / K) * PI2; sx += Math.cos(a) * t.rayons[k]; sy += Math.sin(a) * t.rayons[k]; }
      const x2 = x + sx / K, y2 = y + sy / K, t2 = tour(L, n, x2, y2, r0 * 0.75, r1);
      if (t2.fermeture >= t.fermeture - 0.02) { x = x2; y = y2; t = t2; }
      if (t.fermeture < 0.58 || t.trou > 0.24) continue;
      const m = mesurer(L, n, x, y, t);
      if (m.hauteur < 0.18 || m.compacite < 0.5) continue;
      const net = t.forces.reduce((s, v) => s + v, 0) / K;
      const note = 0.42 * lisse(0.55, 0.92, t.fermeture) + 0.2 * lisse(0.3, 0.75, net) + 0.16 * lisse(0.18, 0.9, m.hauteur)
        + 0.12 * lisse(0.55, 0.85, m.compacite) + (m.plan === 'libre' ? 0 : 0.1);
      // Rapporté à la hauteur du tour : 1, l'intérieur est aussi agité que le talus lui-même.
      const d = desordre(sol.agite, n, x, y, t.rayons), trouble = (0.65 * d.dedans + 0.35 * d.dehors) / (m.hauteur + 0.12);
      const i = borne(Math.round(y), 0, n - 1) * n + borne(Math.round(x), 0, n - 1), raide = sol.raideur[i];
      const calme = (1 - 0.5 * lisse(0.28, 0.85, trouble)) * (1 - 0.4 * lisse(0.14, 0.38, raide));
      trouvees.push({ trouble, raide, genre: signe > 0 ? 'talus' : 'fosse', x, y, rayons: Array.from(t.rayons), contour: m.pts, fermeture: t.fermeture, hauteur: m.hauteur, aire: m.aire, diametre: 2 * Math.sqrt(m.aire / Math.PI), plan: m.plan, note: note * calme });
    }
  }
  return trouvees;
}

/** Bosses rondes : tertres, mottes, tumulus. */
function tertres(z, n, sol) {
  const sortie = [], fin = flou(z, n, 0.6);
  // De la terre ne tient pas au-delà d'une cinquantaine de degrés : plus raide, c'est un mur, une cuve, un blockhaus.
  const paroi = (x, y, R) => {
    let raides = 0;
    for (let k = 0; k < 16; k++) {
      const c = Math.cos((k / 16) * PI2), s = Math.sin((k / 16) * PI2);
      let max = 0, avant = fin[y * n + x];
      for (let r = 1.5; r <= R * 1.45; r += 1.5) { const v = fin[Math.round(y + s * r) * n + Math.round(x + c * r)]; max = Math.max(max, (avant - v) / 1.5); avant = v; }
      if (max > 1.15) raides++;
    }
    return raides >= 6;
  };
  for (const R of [6, 10, 16, 26]) {
    const g = flou(z, n, R * 0.45), l = flou(z, n, R * 1.5), P = 3, B = Math.ceil(R * 1.7) + 2;
    const d = (x, y) => g[y * n + x] - l[y * n + x];
    for (let y = B; y < n - B; y += P) for (let x = B; x < n - B; x += P) {
      const v = d(x, y);
      if (v < 0.16 || v < d(x + P, y) || v < d(x - P, y) || v < d(x, y + P) || v < d(x, y - P)) continue;
      // La bosse doit retomber de tous les côtés, à peu près autant.
      const c = g[y * n + x], chutes = [];
      for (let k = 0; k < 16; k++) { const a = (k / 16) * PI2; chutes.push(c - g[Math.round(y + Math.sin(a) * R * 1.45) * n + Math.round(x + Math.cos(a) * R * 1.45)]); }
      const tri = [...chutes].sort((a, b) => a - b), mediane = tri[8], faible = tri[2];
      if (mediane < 0.45 || faible < 0.5 * mediane || tri[13] > 1.9 * mediane || paroi(x, y, R)) continue;
      const rond = faible / mediane, contour = Array.from({ length: K }, (_, k) => [x + Math.cos((k / K) * PI2) * R * 1.15, y + Math.sin((k / K) * PI2) * R * 1.15]);
      const raide = sol.raideur[y * n + x], autour = desordre(sol.agite, n, x, y, Array(K).fill(R * 1.7)).dehors / (mediane + 0.12);
      const calme = (1 - 0.55 * lisse(0.2, 0.6, autour)) * (1 - 0.6 * lisse(0.1, 0.3, raide));
      sortie.push({
        raide, trouble: autour, genre: 'tertre', x, y, rayons: Array(K).fill(R * 1.15), contour, fermeture: rond, hauteur: mediane, aire: Math.PI * (R * 1.15) ** 2, diametre: R * 2.3, plan: 'rond',
        note: calme * (0.3 + 0.3 * lisse(0.5, 0.9, rond) + 0.3 * lisse(0.45, 2.2, mediane) + 0.1 * lisse(8, 20, R)),
      });
    }
  }
  return sortie;
}

/** Longues lignes très droites : remparts qui barrent un plateau, levées, voies. */
function levees(L, n) {
  const vu = new Uint8Array(n * n), sortie = [], pile = [];
  for (let i0 = 0; i0 < n * n; i0++) {
    if (vu[i0] || L.force[i0] < 0.55 || L.haut[i0] < 0.35) continue;
    const pts = [], ax = L.nx[i0], ay = L.ny[i0];
    pile.push(i0); vu[i0] = 1;
    while (pile.length) {
      const i = pile.pop(), x = i % n, y = (i / n) | 0;
      pts.push(i);
      for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) {
        const X = x + a, Y = y + b, j = Y * n + X;
        if (X < 0 || Y < 0 || X >= n || Y >= n || vu[j] || L.force[j] < 0.4 || Math.abs(L.nx[j] * ax + L.ny[j] * ay) < 0.94) continue;
        vu[j] = 1; pile.push(j);
      }
    }
    if (pts.length < 120) continue;
    let mx = 0, my = 0, h = 0;
    for (const i of pts) { mx += i % n; my += (i / n) | 0; h += L.haut[i]; }
    mx /= pts.length; my /= pts.length; h /= pts.length;
    let xx = 0, yy = 0, xy = 0;
    for (const i of pts) { const a = (i % n) - mx, b = ((i / n) | 0) - my; xx += a * a; yy += b * b; xy += a * b; }
    const ang = 0.5 * Math.atan2(2 * xy, xx - yy), c = Math.cos(ang), s = Math.sin(ang);
    let lo = 1e9, hi = -1e9, large = 0;
    for (const i of pts) { const a = (i % n) - mx, b = ((i / n) | 0) - my, t = a * c + b * s; lo = Math.min(lo, t); hi = Math.max(hi, t); large += (b * c - a * s) ** 2; }
    const long = hi - lo; large = Math.sqrt(large / pts.length);
    if (long < 110 || large > 4.5) continue;
    sortie.push({ genre: 'levee', x: mx + (c * (lo + hi)) / 2, y: my + (s * (lo + hi)) / 2, contour: [[mx + c * lo, my + s * lo], [mx + c * hi, my + s * hi]], rayons: null, fermeture: 0, hauteur: h, aire: 0, diametre: long, plan: 'droit',
      note: 0.3 + 0.35 * lisse(110, 420, long) + 0.35 * lisse(0.35, 2, h) });
  }
  return sortie;
}

/** La même forme vue plusieurs fois : on garde la mieux notée. */
function trier(formes) {
  const garde = [];
  for (const f of formes.sort((a, b) => b.note - a.note)) {
    const double = garde.some((g) => {
      const d = Math.hypot(f.x - g.x, f.y - g.y);
      if (f.genre === 'levee' || g.genre === 'levee') return f.genre === g.genre && d < 40;
      const petit = Math.min(f.diametre, g.diametre), grand = Math.max(f.diametre, g.diametre);
      return d < 0.55 * grand && (petit > 0.3 * grand || f.note < 0.85) || d < 0.45 * (petit + grand) && petit > 0.5 * grand;
    });
    if (!double) garde.push(f);
  }
  return garde;
}

export function detecter(z, n) {
  const t0 = performance.now(), vides = boucher(z, n);
  if (vides > 0.85) return { vides, formes: [], relief: new Float32Array(n * n), ms: 0 };
  const g = flou(z, n, 1.9), pente = flou(z, n, 15), relief = new Float32Array(n * n);
  for (let i = 0; i < relief.length; i++) relief[i] = g[i] - pente[i];
  // L'agitation du sol à 10 m près, et sa pente générale à 50 m près.
  const ecart = new Float32Array(n * n), raideur = new Float32Array(n * n), large = flou(z, n, 25);
  for (let i = 0; i < ecart.length; i++) ecart[i] = Math.abs(relief[i]);
  for (let y = 6; y < n - 6; y++) for (let x = 6; x < n - 6; x++) { const i = y * n + x; raideur[i] = Math.hypot(large[i + 6] - large[i - 6], large[i + 6 * n] - large[i - 6 * n]) / 12; }
  const sol = { agite: flou(ecart, n, 4), raideur };
  const cretes = lignes(g, relief, n, 1), creux = lignes(g, relief, n, -1);
  const formes = trier([...enceintes(cretes, n, 1, sol), ...enceintes(creux, n, -1, sol), ...tertres(z, n, sol), ...levees(cretes, n)]);
  // L'image garde plus de détail que la recherche.
  const fin = flou(z, n, 0.7), vue = new Float32Array(n * n);
  for (let i = 0; i < vue.length; i++) vue[i] = fin[i] - pente[i];
  return { vides, formes, relief: vue, ms: performance.now() - t0 };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data }) => {
    const r = detecter(data.z, data.n);
    self.postMessage({ id: data.id, ...r }, [r.relief.buffer]);
  };
}
