// L'enquête : où sonder autour d'une commune, et que savent déjà les bases publiques de ce qu'on trouve.
//
//   zonesAutour   les forêts les plus prometteuses : du couvert, et des noms de lieux qui parlent
//   sonder        le sol nu, le détecteur, le croisement ; rend des pistes classées
//
// Sources : BD TOPO de l'IGN (forêts, lieux-dits, routes, bâti, eau, carrières, vestiges) et Wikidata.
// La carte archéologique nationale n'est pas publique : « non répertorié » veut dire « absent de ces bases ».
import { toWgs84 } from '../vendor/douar-0.9.2.js';
import { carre, COTE, lireSol } from './sol.js';

const PARLANT = /(?<!\p{L})(mottes?|ch[aâ]tel\p{L}*|ch[aâ]teau\p{L}*|castel\p{L}*|cast[eé]r\p{L}*|c[aâ]tel\p{L}*|kastell?\p{L}*|camps?|enceintes?|oppidum|forteresses?|fert[eé]|tomb\p{L}*|tumulus|tertres?|foss[eé]s?|redoutes?|retranch\p{L}*|remparts?|c[eé]sar|romain\p{L}*|gaulois\p{L}*|sarrasins?|ruines?|mazures?|masures?|vieill?es?\s+\p{L}+|abbaye|prieur[eé]|ermitage|maladrerie|moutiers?|murs|muraille|murets?)(?!\p{L})/iu;
const SITE = /arch[ée]olog|motte|enceinte|oppidum|tumulus|château|camp|fort|m[ée]galith|dolmen|menhir|villa|n[ée]cropole|abbaye|prieur[ée]|ruine|castrum|manoir|temple|théâtre/i;

let nationaux = null;
const vestiges = () => (nationaux ??= fetch('data/vestiges.json').then((r) => r.json()).catch(() => []));

async function wfs(couche, [x0, y0, x1, y1], signal, champs) {
  const q = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:2154', COUNT: '5000', TYPENAMES: `BDTOPO_V3:${couche}`, BBOX: `${x0},${y0},${x1},${y1},EPSG:2154` });
  if (champs) q.set('PROPERTYNAME', champs);
  const r = await fetch(`https://data.geopf.fr/wfs/ows?${q}`, { signal });
  if (!r.ok) throw new Error(`IGN ${r.status}`);
  return (await r.json()).features;
}
/** Les anneaux ou lignes d'une géométrie, chacun en liste de points. */
function traces(g) {
  const s = [];
  const lire = (v) => { if (typeof v?.[0]?.[0] === 'number') s.push(v); else if (Array.isArray(v?.[0])) v.forEach(lire); else if (typeof v?.[0] === 'number') s.push([v]); };
  if (g) lire(g.coordinates);
  return s;
}
const milieu = (g) => { const p = traces(g).flat(); return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]; };
function dedans(x, y, a) {
  let d = false;
  for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i][1] > y) !== (a[j][1] > y) && x < ((a[j][0] - a[i][0]) * (y - a[i][1])) / (a[j][1] - a[i][1]) + a[i][0]) d = !d;
  return d;
}

/** Les carrés d'un kilomètre à sonder autour d'un point, le plus prometteur d'abord. */
export async function zonesAutour(x, y, signal, portee = 5000) {
  const P = 125, m = (2 * portee) / P, ox = Math.round((x - portee) / 250) * 250, oy = Math.round((y - portee) / 250) * 250;
  const boite = [ox, oy, ox + 2 * portee, oy + 2 * portee];
  const [bois, ...noms] = await Promise.all([
    wfs('zone_de_vegetation', boite, signal, 'nature,geometrie'),
    ...['lieu_dit_non_habite', 'detail_orographique', 'zone_d_habitation'].map((c) => wfs(c, boite, signal, 'toponyme,geometrie').catch(() => [])),
  ]);
  const foret = new Uint8Array(m * m);
  for (const f of bois) {
    if (!/for[êe]t|bois/i.test(f.properties.nature ?? '')) continue;
    const anneaux = traces(f.geometry);
    let a = 1e12, b = 1e12, c = -1e12, d = -1e12;
    for (const t of anneaux) for (const p of t) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }
    for (let j = Math.max(0, Math.floor((b - oy) / P)); j <= Math.min(m - 1, (d - oy) / P); j++) for (let i = Math.max(0, Math.floor((a - ox) / P)); i <= Math.min(m - 1, (c - ox) / P); i++) {
      const px = ox + (i + 0.5) * P, py = oy + (j + 0.5) * P;
      if (anneaux.filter((t) => dedans(px, py, t)).length % 2) foret[j * m + i] = 1;
    }
  }
  const indices = [...noms.flat().flatMap((f) => { const n = f.properties.toponyme; if (!n || !PARLANT.test(n)) return []; const [a, b] = milieu(f.geometry); return [{ nom: n, x: a, y: b }]; })];
  const zones = [], w = COTE / P;
  for (let j = 0; j + w <= m; j += 2) for (let i = 0; i + w <= m; i += 2) {
    let s = 0;
    for (let b = 0; b < w; b++) for (let a = 0; a < w; a++) s += foret[(j + b) * m + i + a];
    const part = s / (w * w);
    if (part < 0.62) continue;
    const zx = ox + i * P + COTE / 2, zy = oy + j * P + COTE / 2;
    const pres = indices.map((n) => ({ ...n, d: Math.hypot(n.x - zx, n.y - zy) })).filter((n) => n.d < 520).sort((a, b) => a.d - b.d);
    zones.push({ x: zx, y: zy, foret: part, indice: pres[0]?.nom ?? null, distance: Math.hypot(zx - x, zy - y), note: part + (pres.length ? 0.6 - pres[0].d / 1300 : 0) - Math.hypot(zx - x, zy - y) / 11000 });
  }
  const garde = [];
  for (const z of zones.sort((a, b) => b.note - a.note)) if (!garde.some((g) => Math.abs(g.x - z.x) < 900 && Math.abs(g.y - z.y) < 900)) garde.push(z);
  return garde.slice(0, 12);
}

async function wikidata(c, signal) {
  const [lon, lat] = toWgs84(c.x0 + COTE / 2, c.y0 + COTE / 2);
  const q = `SELECT ?i ?iLabel ?c ?mh (GROUP_CONCAT(DISTINCT ?t;separator=", ") AS ?g) WHERE { SERVICE wikibase:around { ?i wdt:P625 ?c. bd:serviceParam wikibase:center "Point(${lon.toFixed(5)} ${lat.toFixed(5)})"^^geo:wktLiteral; wikibase:radius "0.9". } OPTIONAL { ?i wdt:P380 ?mh } OPTIONAL { ?i wdt:P31/rdfs:label ?t FILTER(LANG(?t)="fr") } SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". } } GROUP BY ?i ?iLabel ?c ?mh LIMIT 150`;
  const r = await fetch(`https://query.wikidata.org/sparql?${new URLSearchParams({ query: q, format: 'json' })}`, { signal });
  if (!r.ok) throw new Error(`Wikidata ${r.status}`);
  return (await r.json()).results.bindings.flatMap((l) => {
    const p = /Point\((\S+) (\S+)\)/.exec(l.c.value), genre = l.g?.value ?? '';
    return p && (l.mh || SITE.test(genre)) ? [{ nom: l.iLabel.value, genre: genre.split(', ')[0], lonlat: [+p[1], +p[2]], source: 'Wikidata', lien: l.i.value.replace('http:', 'https:') }] : [];
  });
}

/** Tout ce que les bases savent du carré. Une source muette est nommée, sans bloquer le reste. */
async function contexte(c, versL93, signal) {
  const muettes = new Set(), boite = [c.x0 - 150, c.y0 - 150, c.x0 + COTE + 150, c.y0 + COTE + 150], court = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  const essai = (nom, p) => p.catch(() => { muettes.add(nom); return []; });
  const [voies, fer, bati, eau, zones, lieux, orog, wiki, tous] = await Promise.all([
    essai('IGN', wfs('troncon_de_route', boite, court, 'nature,geometrie')), essai('IGN', wfs('troncon_de_voie_ferree', boite, court, 'nature,geometrie')),
    essai('IGN', wfs('batiment', boite, court, 'nature,geometrie')), essai('IGN', wfs('plan_d_eau', boite, court, 'nature,geometrie')),
    essai('IGN', wfs('zone_d_activite_ou_d_interet', boite, court, 'nature,nature_detaillee,toponyme,geometrie')),
    essai('IGN', wfs('lieu_dit_non_habite', boite, court, 'toponyme,geometrie')), essai('IGN', wfs('detail_orographique', boite, court, 'toponyme,geometrie')),
    essai('Wikidata', wikidata(c, court)), vestiges(),
  ]);
  const n = COTE, moderne = new Uint8Array(n * n);
  // Les voies, élargies de 6 m : un contour qui les suit n'a rien d'ancien, ou rien de sûr.
  for (const f of [...voies, ...fer]) for (const t of traces(f.geometry)) for (let i = 1; i < t.length; i++) {
    const [ax, ay] = t[i - 1], [bx, by] = t[i], d = Math.hypot(bx - ax, by - ay);
    for (let s = 0; s <= d; s += 3) {
      const X = Math.round(ax + ((bx - ax) * s) / (d || 1) - c.x0), Y = Math.round(c.y0 + n - ay - ((by - ay) * s) / (d || 1));
      for (let b = -6; b <= 6; b += 2) for (let a = -6; a <= 6; a += 2) if (a * a + b * b <= 40) for (const [e, g] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const u = X + a + e, v = Y + b + g; if (u >= 0 && v >= 0 && u < n && v < n) moderne[v * n + u] = 1; }
    }
  }
  const local = (g) => { const [x, y] = milieu(g); return [x - c.x0, c.y0 + n - y]; };
  const connus = [
    ...zones.filter((f) => /vestige|m[ée]galith|ruine/i.test(f.properties.nature ?? '')).map((f) => { const [x, y] = local(f.geometry); return { nom: f.properties.toponyme || f.properties.nature_detaillee || f.properties.nature, genre: f.properties.nature_detaillee || f.properties.nature, x, y, source: 'IGN, BD TOPO' }; }),
    ...wiki.map((w) => { const [x, y] = versL93(...w.lonlat); return { ...w, x: x - c.x0, y: c.y0 + n - y }; }),
    ...tous.flatMap((v) => { const [x, y] = versL93(v[2], v[3]); return Math.abs(x - c.x0 - n / 2) < 650 && Math.abs(y - c.y0 - n / 2) < 650 ? [{ nom: v[0], genre: v[1] || 'Vestige archéologique', x: x - c.x0, y: c.y0 + n - y, source: 'IGN, BD TOPO' }] : []; }),
  ];
  return {
    moderne, connus, muettes: [...muettes],
    batis: bati.map((f) => local(f.geometry)), eaux: eau.map((f) => local(f.geometry)),
    carrieres: zones.filter((f) => /carri[èe]re|d[ée]chet|parc [ée]olien|sport|golf|camping/i.test(`${f.properties.nature} ${f.properties.nature_detaillee}`)).flatMap((f) => traces(f.geometry).map((t) => t.map(([x, y]) => [x - c.x0, c.y0 + n - y]))),
    noms: [...lieux, ...orog].flatMap((f) => { if (!f.properties.toponyme || !PARLANT.test(f.properties.toponyme)) return []; const [x, y] = local(f.geometry); return [{ nom: f.properties.toponyme, x, y }]; }),
  };
}

const NOMS = {
  carre: ['Enclos carré', 'Un camp, une ferme gauloise ou gallo-romaine, une maison forte. Ou un enclos forestier récent.'],
  rond: ['Enclos rond', 'Une enceinte, un site fossoyé médiéval, un grand tumulus arasé. Ou une ancienne mare aménagée.'],
  libre: ['Enceinte', 'Un camp, un enclos agricole ancien, un site défensif. Ou une parcelle bordée de talus.'],
  butte: ['Grande butte', 'Une motte féodale ou un tertre funéraire. Ou un remblai.'],
  tertre: ['Tertre', 'Un tumulus, une plateforme de charbonnier. Ou un simple tas de terre.'],
  droit: ['Longue levée', 'Un rempart qui barre un plateau, une voie ancienne. Ou une limite de parcelle, une digue.'],
};
const metres = (v) => (v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v).toLocaleString('fr-FR'));

function qualifier(formes, c, ctx) {
  const pistes = [];
  let ecartees = 0;
  for (const f of formes) {
    const pts = f.genre === 'levee' ? Array.from({ length: 40 }, (_, i) => [0, 1].map((k) => f.contour[0][k] + ((f.contour[1][k] - f.contour[0][k]) * i) / 39)) : f.contour;
    const sur = pts.filter(([x, y]) => ctx.moderne[Math.max(0, Math.min(COTE - 1, Math.round(y))) * COTE + Math.max(0, Math.min(COTE - 1, Math.round(x)))]).length / pts.length;
    const loin = (o) => Math.hypot(o.x - f.x, o.y - f.y), dansF = ([x, y]) => (f.rayons ? dedans(x, y, f.contour) : false);
    const connu = ctx.connus.filter((s) => loin(s) < Math.max(65, f.diametre * 0.6)).sort((a, b) => loin(a) - loin(b))[0] ?? null;
    const moderne = sur > 0.3 ? 'route' : ctx.batis.filter(dansF).length ? 'bâtiment' : ctx.eaux.some(dansF) ? 'plan d’eau' : ctx.carrieres.some((a) => dedans(f.x, f.y, a)) ? 'carrière' : null;
    if (moderne && !connu) { ecartees += f.note > 0.7 ? 1 : 0; continue; }
    if (f.note < (connu ? 0.45 : 0.7)) continue;
    const indice = ctx.noms.map((s) => ({ ...s, d: loin(s) })).filter((s) => s.d < 450).sort((a, b) => a.d - b.d)[0] ?? null;
    const cle = f.genre === 'tertre' ? (f.hauteur > 2.4 && f.diametre > 24 ? 'butte' : 'tertre') : f.genre === 'levee' ? 'droit' : f.plan, [nom, idee] = NOMS[cle];
    const preuves = [
      f.genre === 'levee' ? `Une ligne droite de ${metres(f.diametre)} m` : f.genre === 'tertre' ? `Une bosse ronde de ${metres(f.diametre)} m de large` : `Un tour de talus${f.genre === 'fosse' ? ' ou de fossé' : ''} fermé à ${Math.round(f.fermeture * 100)} %`,
      `${metres(f.hauteur)} m de relief${f.genre === 'tertre' || f.genre === 'levee' ? '' : `, ${metres(f.diametre)} m de large`}`,
      ...(ctx.muettes.includes('IGN') ? [] : [sur > 0.08 ? 'Une route ou un chemin la touche en partie' : 'Ni route, ni bâtiment, ni étang ne l’explique']),
      ...(indice ? [`À ${Math.round(indice.d / 10) * 10} m, un lieu-dit : « ${indice.nom} »`] : []),
    ];
    pistes.push({
      ...f, nom: connu?.nom ?? nom, type: nom, idee, preuves, connu, indice, sorte: cle,
      // En Lambert 93 : le centre et le tour.
      X: c.x0 + f.x, Y: c.y0 + COTE - f.y, tour: f.contour.map(([x, y]) => [c.x0 + x, c.y0 + COTE - y]),
      score: Math.min(1, f.note) + (indice ? 0.06 : 0) + (f.genre === 'talus' || f.genre === 'fosse' ? 0.08 : 0) + (connu ? 0.02 : 0),
    });
  }
  // Un site connu ne nomme qu'une forme : la plus nette.
  const pris = new Set();
  pistes.sort((a, b) => b.score - a.score);
  for (const p of pistes) if (p.connu) { if (pris.has(p.connu.nom)) { p.connu = null; p.nom = p.type; } else pris.add(p.connu.nom); }
  return { pistes: pistes.filter((p) => p.connu || p.note >= 0.7).slice(0, 7), ecartees };
}

let ouvrier = null, numero = 0;
function detecter(z) {
  ouvrier ??= new Worker(new URL('./detecteur.js', import.meta.url), { type: 'module' });
  const id = ++numero;
  return new Promise((ok, non) => {
    const f = ({ data }) => { if (data.id === id) { ouvrier.removeEventListener('message', f); ok(data); } };
    ouvrier.addEventListener('message', f);
    ouvrier.addEventListener('error', (e) => non(new Error(e.message)), { once: true });
    ouvrier.postMessage({ id, z, n: COTE }, [z.buffer]);
  });
}

/**
 * Sonde un carré. `dire(etape, part)` : 'sol', 'formes', 'bases'. Une forme qui touche le bord est coupée :
 * on relit alors le terrain autour d'elle, et on ne la garde que si elle tient toujours.
 */
export async function sonder(c, versL93, signal, dire) {
  const r = await sonderUn(c, versL93, signal, dire), coupees = r.pistes.filter((p) => p.rayons && Math.min(p.x, p.y, COTE - p.x, COTE - p.y) < p.diametre * 0.5 + 45).slice(0, 3);
  for (const p of coupees) {
    const e = await sonderUn(carre(p.X, p.Y), versL93, signal, () => dire('bord', 0)), loin = (q) => Math.hypot(q.X - p.X, q.Y - p.Y);
    const q = e.pistes.filter((q) => q.rayons && loin(q) < Math.max(60, p.diametre * 0.75)).sort((a, b) => b.score - a.score)[0];
    const i = r.pistes.indexOf(p);
    if (q && !r.pistes.some((o) => o !== p && Math.hypot(o.X - q.X, o.Y - q.Y) < 30)) r.pistes[i] = { ...q, relief: e.relief }; else r.pistes.splice(i, 1);
  }
  r.pistes.sort((a, b) => b.score - a.score);
  return r;
}
async function sonderUn(c, versL93, signal, dire) {
  const ctx = contexte(c, versL93, signal);
  ctx.catch(() => {});
  const z = await lireSol(c, signal, (p) => dire('sol', p));
  signal.throwIfAborted();
  dire('formes', 0);
  const r = await detecter(z);
  signal.throwIfAborted();
  if (r.vides > 0.85) throw new Error('Le LiDAR HD ne couvre pas encore cette forêt.');
  dire('bases', 0);
  const s = await ctx;
  signal.throwIfAborted();
  return { ...qualifier(r.formes, c, s), muettes: s.muettes, relief: r.relief, ms: r.ms, c };
}

/** Le relief local autour d'une piste, peint en or et bleu. */
export function vignette(p, relief, px = 132) {
  const t = document.createElement('canvas'), g = t.getContext('2d'), im = g.createImageData(px, px), large = Math.max(70, p.diametre * 1.7), n = COTE;
  t.width = t.height = px;
  const lire = (x, y) => { const u = Math.max(0, Math.min(n - 1.01, x)), v = Math.max(0, Math.min(n - 1.01, y)), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * n + i; return (relief[k] * (1 - a) + relief[k + 1] * a) * (1 - b) + (relief[k + n] * (1 - a) + relief[k + n + 1] * a) * b; };
  const force = 1 / Math.max(0.5, p.hauteur * 0.8);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const X = p.x + (x / px - 0.5) * large, Y = p.y + (y / px - 0.5) * large, h = lire(X, Y), o = (h - lire(X + 1, Y + 1)) * 150 * Math.min(1.6, force), v = Math.max(-1, Math.min(1, h * force)), k = (y * px + x) * 4;
    im.data[k] = 96 + o + (v > 0 ? 130 : 74) * v; im.data[k + 1] = 94 + o + (v > 0 ? 82 : 56) * v; im.data[k + 2] = 90 + o + (v > 0 ? 10 : 22) * v; im.data[k + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return t;
}
