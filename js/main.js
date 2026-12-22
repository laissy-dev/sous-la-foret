// Sous la forêt : la mise en scène.
//   shaders.js    les effets                      moteur.js   leur branchement sur le SDK
//   enquete.js    où sonder, quoi en penser       detecteur.js, sol.js   lire le sol et y chercher
//   epoques.js    les fonds anciens               film.js     le clip à partager
import { DouarMap, toL93, toWgs84, UnsupportedError } from '../vendor/douar-0.9.2.js';
import { CLE_DOUAR } from './config.js';
import { sonder, vignette, zonesAutour } from './enquete.js';
import { EPOQUES, machineATemps } from './epoques.js';
import { filmable, filmer } from './film.js';
import { carteDeFrance } from './france.js';
import { altitudeVue, defauts, elargirLeTri, etat, greffer, piloter, poserTrace, solSous } from './moteur.js';
import { IMAGE, SOL } from './shaders.js';
import { SITES } from './sites.js';
import { carre, COTE } from './sol.js';
import * as son from './son.js';

const $ = (id) => document.getElementById(id);
const corps = document.body.classList;
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
const borne = (v, a, b) => Math.min(b, Math.max(a, v));
const doux = (t) => t * t * (3 - 2 * t);
const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(pointer: coarse)').matches;
const RAD = Math.PI / 180;
/** Rayons de l'onde (m) : forêt entière, et tout parti. */
const INTACT = -200, PARTI = 6000;
const PARAMS = new URLSearchParams(location.search);
const QUALITE = PARAMS.get('qualite') ?? (mobile ? 'medium' : 'high');

let map, temps;
let site = null;
/** Change à chaque nouveau lieu : une suite d'étapes périmée s'arrête d'elle-même. */
let voyage = 0;
let levee = false, ronde = !calme, tourneSoleil = !calme, souris = null, plein = false;
/** La caméra de cinéma ; fausse quand le visiteur la tient. */
let camera = false;
const calque = { x: 0, y: 0, z: 0, distance: 900, cap: 0, pente: -50 };

// ---------------------------------------------------------------- animer une valeur
const anims = new Map();
/** Mène `nom` de sa valeur à `vers` ; remplace l'animation du même nom. Rend vrai si elle va au bout. */
function animer(nom, de, vers, duree, poser, courbe = doux) {
  anims.get(nom)?.ok(false);
  return new Promise((ok) => {
    const t0 = performance.now(), a = { ok: (v) => { anims.delete(nom); ok(v); }, pas(t) { const u = borne((t - t0) / Math.max(1, duree), 0, 1); poser(de + (vers - de) * courbe(u), u); if (u >= 1) a.ok(true); } };
    anims.set(nom, a);
  });
}
const cesser = (nom) => anims.get(nom)?.ok(false);

// ---------------------------------------------------------------- l'onde
/** Le curseur « Forêt levée » va de 0 à 100 ; au-delà du site, le rayon s'envole jusqu'à l'horizon. */
const rayonDe = (p) => (p <= 85 ? INTACT + (p / 85) * (site.rayon - INTACT) : site.rayon + ((p - 85) / 15) ** 2 * (PARTI - site.rayon));
const partDe = (r) => (r <= site.rayon ? borne((r - INTACT) / (site.rayon - INTACT), 0, 1) * 85 : 85 + Math.sqrt((r - site.rayon) / (PARTI - site.rayon)) * 15);
async function onde(vers, duree) {
  const de = partDe(etat.onde.rayon);
  const fini = await animer('onde', de, vers, duree, (p, u) => {
    etat.onde.rayon = rayonDe(p);
    etat.onde.vague = calme ? 0 : 7 * Math.sin(Math.PI * Math.min(1, u * 1.1));
    montrerPart(p);
  }, vers > de ? (u) => u ** 1.25 : doux);
  etat.onde.vague = 0;
  return fini;
}
function montrerPart(p) { $('leve').value = p; $('leve-valeur').textContent = `${Math.round(p)} %`; }

const recul = (v) => ({ ...v, distance: v.distance * 1.35, pente: v.pente - 8 });
async function lever(oui = !levee, duree = oui ? 9000 : 4500) {
  if (!site) return;
  const moi = voyage;
  levee = oui;
  boutons();
  if (!calme) son.souffle((duree * 0.78) / 1000, oui);
  if (!oui) {
    reperer(false); $('fiche').classList.add('cachee');
    void dresser(false);
    await remonter(null);
    affiner(false);
  }
  // Le vol accompagne l'onde : la caméra descend vers les ruines pendant que les arbres montent.
  if (camera) cadrer(oui ? site.vue : recul(site.vue), duree * 0.95);
  const fini = await onde(oui ? 100 : 0, calme ? 400 : duree);
  if (moi !== voyage || !fini || !oui) return;
  affiner(true);
  reperer(true);
  if (!corps.contains('intro')) $('fiche').classList.remove('cachee');
  await dresser(true);
}
/** La forêt partie, le relief passe au plus fin ; les points, eux, restent ceux déjà chargés. */
function affiner(oui) {
  if (oui === plein) return;
  plein = oui;
  if (oui) { map.set({ freezeLod: true }); map.set({ quality: mobile ? 'high' : 'ultra' }); }
  else { map.set({ quality: QUALITE }); map.set({ freezeLod: false }); }
}
function boutons() {
  $('foret').firstChild.textContent = levee ? 'Faire repousser ' : 'Arracher la forêt ';
  $('murs').hidden = !levee || !site?.trace;
  $('epoques').hidden = !levee;
}

// ---------------------------------------------------------------- les murs
/** Redresse, ou recouche, ce que dit le tracé relevé. */
async function dresser(oui) {
  const m = etat.murs;
  if (!site?.trace) { m.avance = -1; return; }
  $('murs').setAttribute('aria-pressed', String(oui));
  $('murs').textContent = site.trace.dome ? (oui ? 'Rendre au sol' : 'Redonner sa hauteur') : oui ? 'Coucher les murs' : 'Redresser les murs';
  $('f-murs').hidden = !oui;
  if (oui) { const t = site.trace; if (m.avance < 0) poserTrace(t.x, t.y, t.rayons, t); }
  if (m.avance < 0) return;
  const fini = await animer('murs', m.avance, oui ? 1 : 0, calme ? 200 : oui ? 3600 : 1300, (v) => { m.avance = v; });
  if (fini && !oui) m.avance = -1;
}
function traceDe(p) {
  if (!p.rayons) return null;
  const dome = p.genre === 'tertre';
  // Le rempart se tient en deçà du fossé, pas dedans.
  const rayons = p.genre === 'fosse' ? p.rayons.map((r) => Math.max(4, r - 6)) : p.rayons;
  return { x: p.X, y: p.Y, rayons, dome, hauteur: dome ? borne(p.hauteur * 0.45, 0.8, 2.6) : borne(2.6 + p.hauteur * 1.4, 3.5, 7) };
}

// ---------------------------------------------------------------- les époques
async function remonter(e) {
  if (e === (temps.epoque ?? null)) return;
  const moi = voyage;
  for (const b of $('epoques').children) b.setAttribute('aria-pressed', String((b.dataset.epoque || null) === e));
  if (etat.temps > 0) await animer('temps', etat.temps, 0, 700, (v) => { etat.temps = v; });
  etat.temps = -1;
  if (e) dire(`${EPOQUES[e].nom} arrive…`);
  await temps.aller(e, e ? 9000 : 6000);
  if (moi !== voyage || temps.epoque !== e) return;
  void animer('force', etat.force, e ? 0.3 : 1, 900, (v) => { etat.force = v; });
  if (!e) return dire('');
  dire(EPOQUES[e].legende);
  await animer('temps', 1, 900, calme ? 200 : 3000, (v) => { etat.temps = v; });
}

// ---------------------------------------------------------------- le laser
/** Balaie le carré, aller et retour, jusqu'à ce qu'on l'arrête ; il finit toujours au sud, forêt lue. */
function laser(x, y, duree = 4200) {
  const l = etat.laser, haut = y + COTE / 2 + 25, bas = y - COTE / 2 - 25;
  Object.assign(l, { x, y, ligne: haut, rayonsX: 1 });
  let stop = false, fin;
  const boucle = (async () => {
    void animer('rideau', 0, 1, 600, (v) => { l.rideau = v; });
    for (let descend = true; ; descend = !descend) {
      if (!descend && stop) break;
      if (!await animer('laser', descend ? haut : bas, descend ? bas : haut, calme ? 100 : duree, (v) => { l.ligne = v; }, (u) => u)) return false;
      if (calme) await attendre(900);
    }
    void animer('rideau', 1, 0, 700, (v) => { l.rideau = v; });
    return true;
  })();
  fin = boucle.catch(() => false);
  return { finir() { stop = true; return fin; } };
}
function eteindre(duree = 1100) {
  cesser('laser');
  $('rayonsx').checked = false;
  void animer('rideau', etat.laser.rideau, 0, 300, (v) => { etat.laser.rideau = v; });
  return animer('rayonsX', etat.laser.rayonsX, 0, duree, (v) => { etat.laser.rayonsX = v; });
}

// ---------------------------------------------------------------- la caméra
function cadrer(v, duree) {
  const de = { ...calque }, a = { ...v, cap: de.cap + (((v.cap - de.cap + 540) % 360) - 180) }, champs = ['distance', 'pente', 'cap', 'x', 'y', 'z'].filter((c) => Number.isFinite(a[c]));
  // De loin en loin, on prend de la hauteur à mi-chemin.
  const saut = 'x' in a ? Math.min(500, Math.hypot(a.x - de.x, a.y - de.y) * 0.35) : 0;
  let tourne = 0;
  return animer('camera', 0, 1, duree, (k) => {
    if (ronde) tourne += dernierPas * 3.2;
    for (const c of champs) calque[c] = de[c] + (a[c] - de[c]) * k;
    calque.distance += saut * 4 * k * (1 - k);
    calque.cap += tourne;
  });
}
function poser() {
  // Le regard vise un peu à côté du site : la fiche occupe la gauche de l'écran, ou le bas sur téléphone.
  const grand = innerWidth > 900, film = corps.contains('film'), large = grand && !film && !corps.contains('intro') ? 0.13 * calque.distance : 0, loin = grand || film ? 1 : 1.3, bas = grand || film ? 0 : 0.3 * calque.distance, c = calque.cap * RAD;
  map.jumpTo({ target: [calque.x - Math.cos(c) * large - Math.sin(c) * bas, calque.y + Math.sin(c) * large - Math.cos(c) * bas, calque.z], distance: calque.distance * loin, bearing: calque.cap, pitch: calque.pente });
}
function lacher() { if (corps.contains('film')) return; camera = false; cesser('camera'); $('ronde').checked = false; }
function reprendre() {
  const { pos } = map.camera, dx = calque.x - pos[0], dy = calque.y - pos[1], dz = calque.z - pos[2], plat = Math.hypot(dx, dy);
  Object.assign(calque, { distance: borne(Math.hypot(plat, dz), 120, 4000), cap: Math.atan2(dx, dy) / RAD, pente: borne(Math.atan2(dz, plat) / RAD, -85, -12) });
  camera = true;
  void cadrer({ ...site.vue, cap: calque.cap }, 2500);
}

// ---------------------------------------------------------------- chaque image
let avant = performance.now(), dernierPas = 0;
function image(t) {
  const dt = (dernierPas = Math.min(0.1, (t - avant) / 1000));
  avant = t;
  for (const a of [...anims.values()]) a.pas(t);
  if (tourneSoleil) { etat.azimut += dt * 4.2 * RAD; dessinerSoleil(); }
  if (camera) { if (ronde && !anims.has('camera')) calque.cap += dt * 3.2; poser(); }
  // La lampe suit le curseur avec un léger retard, et s'ouvre ou se ferme en douceur.
  const l = etat.lampe, vise = $('lampe').checked && souris ? solSous(map, souris[0], souris[1]) : null, but = vise ? Math.max(30, map.controls.focusDist * 0.13) : 0;
  if (vise) { const k = l.rayon < 1 ? 1 : 1 - Math.exp(-dt * 14); l.x += (vise[0] - l.x) * k; l.y += (vise[1] - l.y) * k; }
  l.rayon += (but - l.rayon) * (1 - Math.exp(-dt * 8));
  if (l.rayon < 0.6 && !but) l.rayon = 0;
  if (!document.hidden) map.invalidate();
  requestAnimationFrame(image);
}

// ---------------------------------------------------------------- les repères
let reperes = [];
function poserReperes(liste) {
  reperes = liste.map(({ x, y, texte, agir, connu }) => {
    const el = document.createElement('div'), s = document.createElement(agir ? 'button' : 'span');
    el.className = `repere${connu ? ' connu' : ''}`; s.textContent = texte; el.append(s);
    if (agir) s.addEventListener('click', agir);
    return { x, y, el };
  });
  $('reperes').replaceChildren(...reperes.map((r) => r.el));
}
function reperer(oui) { for (const [i, r] of reperes.entries()) setTimeout(() => r.el.classList.toggle('vu', oui), oui ? 220 * i : 0); }
function placerReperes() {
  for (const r of reperes) {
    const z = map.groundHeight(r.x, r.y), p = z === null ? null : map.project([r.x, r.y, altitudeVue(z)]);
    r.el.style.visibility = p ? '' : 'hidden';
    if (p) r.el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px)`;
  }
}

// ---------------------------------------------------------------- charger, dire
const dire = (m) => { $('etat').textContent = m; };
function avancement() {
  const l = map.progress.layers, k = ['terrain', 'points', 'imagery'];
  const voulu = k.reduce((s, c) => s + l[c].wanted, 0), fait = k.reduce((s, c) => s + l[c].loaded + l[c].failed, 0);
  return { part: voulu ? fait / voulu : 0, pret: l.terrain.wanted > 0 && l.points.wanted > 0 && k.every((c) => l[c].loaded + l[c].failed >= (c === 'imagery' ? 0.6 : 0.92) * l[c].wanted) };
}
/** Attend que la forêt soit là ; rend faux si l'on est parti ailleurs entre-temps. */
async function chargee(moi, max, parler = dire) {
  const t0 = performance.now();
  await attendre(500);
  while (performance.now() - t0 < max && moi === voyage) {
    const a = avancement();
    if (a.pret) break;
    const p = Math.round(a.part * 100);
    parler(performance.now() - t0 > 9000 && map.caching ? `Première visite de cette forêt : une minute environ (${p} %)` : `La forêt se charge, point par point (${p} %)`);
    await attendre(150);
  }
  if (moi === voyage) parler('');
  return moi === voyage;
}
/** En montagne, exagérer autant qu'en plaine cacherait tout derrière les pentes. */
function reliefDuLieu(x, y, r = 300) {
  let bas = Infinity, haut = -Infinity;
  for (let a = -r; a <= r; a += r / 5) for (let b = -r; b <= r; b += r / 5) { const z = map.groundHeight(x + a, y + b); if (z !== null) { bas = Math.min(bas, z); haut = Math.max(haut, z); } }
  return haut > bas ? borne(2.8 - ((haut - bas) / r) * 3.2, 1.2, 2.8) : 2;
}
function reglerRelief(v, duree = 0) {
  $('relief').value = v; $('relief-valeur').textContent = `× ${v.toFixed(1).replace('.', ',')}`;
  if (duree) void animer('relief', etat.relief, v, duree, (r) => { etat.relief = r; }); else { cesser('relief'); etat.relief = v; }
}

/** Le noir, puis la caméra posée au-dessus d'un point, forêt intacte. */
async function arriver(moi, x, y, vue) {
  for (const n of [...anims.keys()]) cesser(n);
  $('noir').classList.remove('leve');
  for (const p of ['fiche', 'resultats']) $(p).classList.add('cachee');
  $('foret').disabled = true;
  if (calque.x) await attendre(700);
  if (moi !== voyage) return false;
  levee = false; Object.assign(etat, { temps: -1, force: 1 }); etat.murs.avance = -1;
  Object.assign(etat.laser, { rideau: 0, rayonsX: 0 });
  $('rayonsx').checked = false;
  affiner(false); poserReperes([]);
  void temps.aller(null, 1);
  for (const b of $('epoques').children) b.setAttribute('aria-pressed', String(!b.dataset.epoque));
  const z = await map.queryElevation(...toWgs84(x, y)).catch(() => 200);
  if (moi !== voyage) return false;
  Object.assign(calque, { x, y, z: Number.isFinite(z) ? z : 200, ...vue });
  Object.assign(etat.onde, { x, y, rayon: INTACT, vague: 0 });
  etat.zRef = calque.z; etat.azimut = (vue.cap + 265) * RAD;
  camera = true; ronde = !calme; $('ronde').checked = ronde;
  poser(); dessinerSoleil();
  $('noir').classList.add('leve');
  return true;
}

// ---------------------------------------------------------------- un site connu
function remplirFiche() {
  const s = site, p = s.piste;
  $('fiche').classList.toggle('inedit', !!p && !p.connu);
  $('fiche').scrollTop = 0;
  $('retour').hidden = !p;
  $('f-lieu').textContent = s.lieu; $('f-epoque').textContent = s.epoque; $('f-titre').textContent = s.titre; $('f-texte').textContent = s.texte;
  $('f-chiffres').replaceChildren(...(s.chiffres ?? []).map(([v, n]) => {
    const d = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = n; dd.textContent = v; d.append(dt, dd);
    return d;
  }));
  $('f-preuves').replaceChildren(...(s.preuves ?? []).map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  $('f-pied').hidden = !s.source; $('f-alerte').hidden = !p; $('f-murs').hidden = true;
  if (s.source) { $('f-source').textContent = s.source[0]; $('f-source').href = s.source[1]; }
  $('filmer').hidden = !filmable();
  $('garder').hidden = !p;
  $('garder').textContent = p && carnet().some((c) => c.id === idDe(p)) ? 'Dans votre carnet' : 'Garder';
}

async function aller(s, seul = false) {
  const moi = ++voyage, [x, y] = toL93(...s.centre);
  corps.remove('sondage', 'enquete');
  enquete = null;
  for (const [i, b] of [...$('sites').children].entries()) b.setAttribute('aria-current', String(SITES[i] === s));
  if (!await arriver(moi, x, y, { distance: s.vue.distance * 1.9, cap: s.vue.cap - 50, pente: -58 })) return;
  site = { ...s, trace: null };
  boutons(); remplirFiche(); montrerPart(0); reglerRelief(s.relief);
  const [lon, lat] = s.centre;
  poserReperes((s.reperes ?? []).map(([est, nord, texte]) => { const [a, b] = toL93(lon + est / (111320 * Math.cos(lat * RAD)), lat + nord / 111320); return { x: a, y: b, texte }; }));
  // Le détecteur relève aussi les sites connus : de quoi redresser leurs murs.
  if (s.releve) void releverSite(moi, x + s.releve[0], y + s.releve[1]);
  if (!await chargee(moi, 75000, seul ? direAccueil : dire)) return;
  $('foret').disabled = false;
  if (s.auto) reglerRelief(reliefDuLieu(x, y));
  if (seul) return;
  // Le temps de voir la forêt entière avant qu'elle parte.
  void cadrer(recul(s.vue), 3800);
  await attendre(calme ? 300 : 3000);
  if (moi === voyage && !levee && etat.onde.rayon === INTACT) void lever(true);
}
async function releverSite(moi, x, y) {
  try {
    const r = await sonder(carre(x, y), toL93, AbortSignal.timeout(90000), () => {});
    const p = r.pistes.filter((q) => q.rayons && Math.hypot(q.X - x, q.Y - y) < Math.max(45, q.diametre * 0.35))[0];
    if (!p || moi !== voyage) return;
    site.trace = traceDe(p);
    boutons();
    if (levee && etat.onde.rayon >= PARTI - 1) void dresser(true);
  } catch (e) { console.warn('relevé', e.message); }
}

const degres = (v) => `${v.toFixed(4).replace('.', ',')}°`;
/** Un vestige de la base IGN, ou un lieu cherché : même mise en scène, sans récit. */
function ailleurs({ nom, genre, centre }) {
  const connu = SITES.find((s) => Math.hypot(s.centre[0] - centre[0], (s.centre[1] - centre[1]) * 1.4) < 0.004);
  if (connu) return aller(connu);
  if (genre.startsWith('Lieu')) return enqueter({ nom, centre });
  return aller({
    nom, centre, titre: nom, lieu: `${degres(centre[1])} N, ${degres(Math.abs(centre[0]))} ${centre[0] < 0 ? 'O' : 'E'}`, epoque: genre || 'Vestige',
    texte: 'Ce lieu est recensé comme vestige archéologique dans la BD TOPO de l’IGN, qui n’en dit pas plus. Le point peut tomber à côté de l’ouvrage : promenez la lampe autour.',
    vue: { distance: 480, cap: 20, pente: -42 }, relief: 1.5, auto: true, rayon: 480, releve: [0, 0], source: ['IGN, BD TOPO', 'https://geoservices.ign.fr/bdtopo'],
  });
}

// ---------------------------------------------------------------- l'enquête
let enquete = null, coupure = null;
const nombre = (n, un, des) => `${n === 0 ? 'Aucune' : n === 1 ? 'Une' : n} ${n > 1 ? des : un}`;

/** Cherche les forêts autour d'un lieu, puis sonde la plus prometteuse. */
async function enqueter({ nom, centre, zone = null, viser = null }) {
  corps.remove('intro'); corps.add('sondage', 'enquete');
  son.eveiller();
  const moi = ++voyage;
  coupure?.abort(); coupure = new AbortController();
  for (const p of ['fiche', 'resultats']) $(p).classList.add('cachee');
  reperer(false);
  for (const b of $('sites').children) b.setAttribute('aria-current', 'false');
  dire(`On cherche une forêt près de ${nom}…`);
  try {
    const [x, y] = toL93(...centre), zones = zone ? [zone] : await zonesAutour(x, y, coupure.signal);
    if (moi !== voyage) return;
    if (!zones.length) { dire(`Pas de forêt assez grande à moins de 5 km de ${nom}. Essayez une autre commune.`); corps.add('intro'); direAccueil(`Pas de forêt assez grande à moins de 5 km de ${nom}. Essayez une autre commune.`); return; }
    enquete = { nom, zones, i: 0, viser, vides: 0, fin: coupure };
    await sonderZone();
  } catch (e) { if (moi === voyage && !coupure.signal.aborted) echec(e); }
}
function echec(e) { console.warn(e); dire(`${e.message || 'La recherche a échoué.'} `); $('resultats').classList.remove('cachee'); $('r-titre').textContent = 'Sondage interrompu'; $('r-texte').textContent = e.message || ''; $('r-pistes').replaceChildren(); $('r-note').textContent = ''; eteindre(); }

function preparer(q, zone) {
  zone.travail = sonder(carre(zone.x, zone.y), toL93, q.fin.signal, (e, p) => { zone.etape = [e, p]; zone.suivre?.(e, p); });
  zone.travail.catch(() => { zone.travail = null; });
}
async function sonderZone() {
  const moi = ++voyage, q = enquete, zone = q.zones[q.i], c = carre(zone.x, zone.y), x = c.x0 + COTE / 2, y = c.y0 + COTE / 2;
  corps.add('sondage');
  const [lon, lat] = toWgs84(x, y);
  const ou = fetch(`https://geo.api.gouv.fr/communes?lon=${lon.toFixed(4)}&lat=${lat.toFixed(4)}&fields=nom`).then((r) => r.json()).then((l) => l[0]?.nom).catch(() => null);
  const suivre = (e, p) => {
    if (moi !== voyage) return;
    dire(e === 'sol' ? `Le laser lit le sol sous les arbres (${Math.round(p * 100)} %)` : e === 'bord' ? 'Une forme dépasse du carré : on relit autour d’elle…' : e === 'formes' ? 'On cherche ce qui n’a pas l’air naturel…' : 'On compare aux bases de l’IGN et de Wikidata…');
    // Le sol d'ici est lu : on prend de l'avance sur la forêt suivante, sans rien montrer.
    const apres = q.zones[q.i + 1];
    if (e === 'formes' && apres && !apres.travail) preparer(q, apres);
  };
  // Cette forêt était peut-être déjà en route.
  const travail = zone.travail ?? sonder(c, toL93, q.fin.signal, suivre);
  zone.travail = travail; zone.suivre = suivre;
  if (zone.etape) suivre(...zone.etape);
  travail.catch(() => { zone.travail = null; });
  if (!await arriver(moi, x, y, { distance: 1500, cap: 10, pente: -56 })) return;
  site = { nom: 'zone', vue: { distance: 1180, cap: 40, pente: -47 }, rayon: 800, trace: null };
  reglerRelief(1.7);
  void cadrer(site.vue, 9000);
  await Promise.race([chargee(moi, 30000, () => {}), attendre(6000)]);
  if (moi !== voyage) return;
  const faisceau = laser(x, y);
  if (!calme) son.souffle(4, true);
  let r;
  try { r = await travail; } catch (e) { if (moi === voyage) echec(e); return; }
  await faisceau.finir();
  if (moi !== voyage) return;
  const commune = (await ou) ?? q.nom;
  Object.assign(q, { r, commune, x, y });
  if (!r.pistes.length && q.i + 1 < q.zones.length && q.vides < 3) {
    q.i++; q.vides++;
    dire(`Rien de net près de ${commune}. On passe à la forêt suivante…`);
    await attendre(1800);
    if (moi === voyage) await sonderZone();
    return;
  }
  q.vides = 0;
  montrerResultats();
  if (!r.pistes.length) return;
  poserReperes(r.pistes.map((p) => ({ x: p.X, y: p.Y, texte: p.nom, connu: p.connu, agir: () => void ouvrir(p) })));
  reperer(true);
  // On laisse lire le compte, puis on va voir la plus parlante.
  const vise = q.viser && r.pistes.map((p) => [Math.hypot(p.X - q.viser[0], p.Y - q.viser[1]), p]).sort((a, b) => a[0] - b[0])[0];
  await attendre(vise ? 900 : 3600);
  if (moi === voyage && camera) void ouvrir(vise && vise[0] < 60 ? vise[1] : r.pistes[0]);
}

function montrerResultats() {
  const { r, commune, zones, i } = enquete, z = zones[i], inedites = r.pistes.filter((p) => !p.connu).length;
  dire('');
  $('r-lieu').textContent = `Forêt près de ${commune}, 1 km² sondé`;
  $('r-titre').textContent = r.pistes.length ? `${nombre(r.pistes.length, 'forme', 'formes')} sous ces arbres` : 'Rien de net ici';
  $('r-texte').textContent = r.pistes.length
    ? inedites === 0 ? 'Toutes sont déjà répertoriées.' : inedites === r.pistes.length ? (inedites > 1 ? 'Aucune ne figure dans les bases publiques.' : 'Elle ne figure pas dans les bases publiques.') : `${inedites} ${inedites > 1 ? 'ne figurent' : 'ne figure'} pas dans les bases publiques.`
    : `Le sol a été lu en entier, sans forme assez nette.${z.indice ? ` Le nom « ${z.indice} » nous avait pourtant attirés là.` : ''}`;
  $('r-pistes').replaceChildren(...r.pistes.map((p) => {
    const li = document.createElement('li'), b = document.createElement('button'), t = document.createElement('span'), n = document.createElement('b'), s = document.createElement('small'), e = document.createElement('small');
    n.textContent = p.nom;
    s.textContent = `${Math.round(p.diametre)} m ${p.genre === 'levee' ? 'de long' : 'de large'}, ${p.hauteur.toFixed(1).replace('.', ',')} m de relief`;
    e.textContent = p.connu ? 'Répertorié' : 'Non répertorié'; if (!p.connu) e.className = 'inedit';
    t.append(n, s, e); b.append(vignette(p, p.relief ?? r.relief), t);
    b.addEventListener('click', () => void ouvrir(p));
    li.append(b);
    return li;
  }));
  $('r-note').textContent = `${r.ecartees ? `${nombre(r.ecartees, 'forme écartée', 'formes écartées')} : route, bâtiment, étang ou carrière. ` : ''}${r.muettes.length ? `Sans réponse : ${r.muettes.join(', ')}. ` : ''}Bases publiques seulement : le service régional de l’archéologie en sait souvent plus.`;
  $('suivante').hidden = i + 1 >= zones.length;
  $('resultats').scrollTop = 0;
  $('resultats').classList.remove('cachee');
}

const idDe = (p) => `${Math.round(p.X / 20)}/${Math.round(p.Y / 20)}`;
/** Va voir une forme : la forêt revient, on s'approche, puis elle s'arrache. */
async function ouvrir(p) {
  const moi = ++voyage, q = enquete;
  cesser('onde'); cesser('murs'); cesser('temps');
  corps.remove('sondage');
  $('resultats').classList.add('cachee'); $('fiche').classList.add('cachee');
  dire(''); poserReperes([]);
  const taille = p.genre === 'levee' ? p.diametre * 0.75 : p.diametre, vue = { distance: borne(taille * 2.5 + 90, 190, 900), cap: calque.cap + 40, pente: -40 };
  site = {
    piste: p, nom: p.nom, titre: p.nom, lieu: `Près de ${q.commune}`, epoque: p.connu ? 'Répertorié' : 'Non répertorié',
    texte: p.connu ? `${p.type}. ${p.connu.genre ? `Connu comme : ${p.connu.genre.toLowerCase()}.` : ''}` : p.idee,
    preuves: p.preuves, vue, rayon: taille / 2 + 190, trace: traceDe(p), source: p.connu ? [p.connu.source, p.connu.lien ?? 'https://geoservices.ign.fr/bdtopo'] : null,
  };
  if (levee) { etat.murs.avance = -1; void remonter(null); etat.onde.rayon = INTACT; }
  levee = false; affiner(false); boutons(); remplirFiche(); montrerPart(0);
  $('foret').disabled = false;
  Object.assign(etat.onde, { x: p.X, y: p.Y, rayon: INTACT });
  etat.murs.avance = -1;
  if (!camera) { camera = true; ronde = !calme; $('ronde').checked = ronde; }
  const z = map.groundHeight(p.X, p.Y) ?? calque.z;
  void eteindre(1800);
  // On garde la même référence d'altitude : le sol ne saute pas pendant le vol.
  reglerRelief(reliefDuLieu(p.X, p.Y, Math.max(60, taille * 0.8)), 3000);
  await cadrer({ ...recul(vue), x: p.X, y: p.Y, z: altitudeVue(z) }, calme ? 300 : 3200);
  if (moi !== voyage) return;
  calque.z = altitudeVue(z);
  let parler = true;
  await Promise.race([chargee(moi, 15000, (m) => { if (parler) dire(m); }), attendre(5000)]);
  parler = false;
  if (moi !== voyage) return;
  dire('');
  await lever(true, 7000);
}

// ---------------------------------------------------------------- carnet, partage, film
const carnet = () => { try { return JSON.parse(localStorage.getItem('slf-carnet')) ?? []; } catch { return []; } };
function compter() { const n = carnet().length; $('carnet-compte').textContent = n || ''; }
function garder() {
  const p = site?.piste;
  if (!p) return;
  const l = carnet().filter((c) => c.id !== idDe(p));
  l.unshift({ id: idDe(p), nom: p.nom, commune: enquete.commune, connu: !!p.connu, large: Math.round(p.diametre), forme: [p.X, p.Y], zone: [enquete.x, enquete.y] });
  try { localStorage.setItem('slf-carnet', JSON.stringify(l.slice(0, 200))); $('garder').textContent = 'Dans votre carnet'; } catch { $('garder').textContent = 'Le navigateur refuse'; }
  compter();
}
function montrerCarnet() {
  const l = carnet();
  $('carnet-liste').replaceChildren(...(l.length ? l.map((c) => {
    const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
    s.textContent = `Près de ${c.commune}, ${c.large} m, ${c.connu ? 'répertorié' : 'non répertorié'}`;
    b.append(c.nom, s);
    b.addEventListener('click', () => { $('carnet').close(); void enqueter({ nom: c.commune, centre: toWgs84(...c.zone), zone: { x: c.zone[0], y: c.zone[1] }, viser: c.forme }); });
    li.append(b);
    return li;
  }) : [Object.assign(document.createElement('li'), { textContent: 'Rien pour l’instant. Le bouton « Garder » d’une forme la range ici.' })]));
  $('carnet').showModal();
}
/** Le lien mène au carré d'un kilomètre, jamais au point exact d'une forme non répertoriée. */
function lien() {
  const u = new URL(location.origin + location.pathname), i = SITES.findIndex((s) => s.nom === site?.nom);
  if (enquete) { const [lon, lat] = toWgs84(enquete.x, enquete.y); u.searchParams.set('foret', `${lon.toFixed(3)},${lat.toFixed(3)}`); } else if (i >= 0) u.searchParams.set('site', i + 1);
  return u.href;
}
async function partager() {
  const b = $('partager');
  try { await navigator.clipboard.writeText(lien()); b.textContent = 'Lien copié'; } catch { b.textContent = 'Copie refusée'; }
  setTimeout(() => { b.textContent = 'Copier le lien'; }, 2200);
}

async function filmerSite() {
  if (corps.contains('film')) return;
  const moi = voyage, s = site, p = s.piste, vue = { ...s.vue, distance: s.vue.distance * 1.12 };
  corps.add('film');
  $('filmer').disabled = true;
  $('fiche').classList.add('cachee'); reperer(false);
  cesser('onde'); cesser('murs');
  await remonter(null);
  etat.murs.avance = -1; levee = false; etat.onde.rayon = INTACT;
  camera = true; ronde = true; Object.assign(calque, { distance: vue.distance * 1.7, pente: -56 });
  dire('On tourne : douze secondes…');
  await attendre(500);
  try {
    const t0 = performance.now();
    const f = await filmer(map, async () => {
      void cadrer({ ...vue, cap: calque.cap + 30 }, 9000);
      await attendre(1100);
      levee = true;
      son.souffle(5, true);
      await onde(100, 6200);
      await dresser(true);
      await attendre(s.trace ? 1400 : 3200);
    }, (t) => ({
      haut: p ? `Sous la forêt, près de ${enquete.commune}` : s.lieu,
      titre: t < 5.6 ? 'Qu’y a-t-il sous ces arbres ?' : s.titre,
      bas: t < 6.4 ? '' : p ? (p.connu ? 'Un site répertorié' : 'Une forme absente des bases publiques. À vérifier.') : s.epoque,
    }));
    console.info('clip', Math.round(performance.now() - t0), 'ms', f.type, f.size);
    if (moi !== voyage) return;
    const url = URL.createObjectURL(f), v = $('film-video');
    if (v.src) URL.revokeObjectURL(v.src);
    v.src = url; $('film-lien').href = url; $('film-lien').download = f.name;
    const envoi = { files: [f], title: s.titre, text: 'Qu’y a-t-il sous votre forêt ?' };
    $('film-partage').hidden = !navigator.canShare?.(envoi);
    $('film-partage').onclick = () => navigator.share(envoi).catch(() => {});
    $('film').showModal();
    void v.play().catch(() => {});
  } catch (e) { dire(`Le film a échoué : ${e.message}`); } finally {
    corps.remove('film'); $('filmer').disabled = false;
    if (moi === voyage) { boutons(); montrerPart(100); affiner(true); reperer(true); dire(''); $('fiche').classList.remove('cachee'); }
  }
}

// ---------------------------------------------------------------- l'accueil
const direAccueil = (m) => { $('accueil-etat').textContent = m; };
let trouves = [], tourSaisie = 0, minuterie = 0;
async function chercherLieu(texte) {
  const moi = ++tourSaisie, r = await map.geocode(texte, { limit: 6 }).catch(() => []);
  if (moi !== tourSaisie) return null;
  // Une commune d'abord : on sonde autour, pas à l'adresse.
  return r.sort((a, b) => (b.type === 'municipality') - (a.type === 'municipality')).slice(0, 5);
}
function proposer(l) {
  trouves = l ?? [];
  $('suggestions').hidden = !trouves.length;
  $('suggestions').replaceChildren(...trouves.map((r) => {
    const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
    b.type = 'button'; s.textContent = r.context ?? r.city ?? ''; b.append(r.name ?? r.label, s);
    b.addEventListener('click', () => partirDe(r));
    li.append(b);
    return li;
  }));
}
function partirDe(r) {
  proposer([]); $('lieu').value = r.name ?? r.label;
  void enqueter({ nom: r.city ?? r.name ?? r.label, centre: r.center });
}
function accueil() {
  voyage++; coupure?.abort();
  corps.remove('sondage'); corps.add('intro');
  direAccueil(''); $('lieu').value = '';
  if (!mobile) $('lieu').focus();
  void aller(SITES[0], true).then(ambiance);
}
/** Derrière l'accueil, le laser passe et repasse sur La Mothe. */
let ronronne = null;
function ambiance() {
  if (!corps.contains('intro') || !site) return;
  void cadrer({ distance: 1050, pente: -44, cap: calque.cap }, 9000);
  if (!calme) ronronne = laser(calque.x, calque.y, 7000);
}

// ---------------------------------------------------------------- les réglages
function dessinerSoleil() {
  const deg = ((etat.azimut / RAD) % 360 + 360) % 360, a = deg * RAD, x = Math.sin(a) * 44, y = -Math.cos(a) * 44, nx = Math.cos(a) * 9, ny = Math.sin(a) * 9;
  $('soleil-astre').setAttribute('cx', x); $('soleil-astre').setAttribute('cy', y);
  $('soleil-rayon').setAttribute('d', `M${x} ${y}L${nx - x * 0.5} ${ny - y * 0.5}L${-nx - x * 0.5} ${-ny - y * 0.5}Z`);
  $('soleil').setAttribute('aria-valuenow', Math.round(deg) % 360);
}
const cocher = (id) => { $(id).checked = !$(id).checked; $(id).dispatchEvent(new Event('change')); };

function brancher() {
  $('soleil-graduations').innerHTML = [['N', 0, -54], ['E', 54, 0], ['S', 0, 54], ['O', -54, 0]].map(([l, x, y]) => `<text x="${x}" y="${y}">${l}</text>`).join('')
    + Array.from({ length: 24 }, (_, i) => `<line x1="0" y1="-41" x2="0" y2="-47" transform="rotate(${i * 15})"/>`).join('');
  const figer = () => { tourneSoleil = false; $('tourne-soleil').checked = false; };
  const viser = (e) => { const r = $('soleil').getBoundingClientRect(); etat.azimut = Math.atan2(e.clientX - r.left - r.width / 2, -(e.clientY - r.top - r.height / 2)); dessinerSoleil(); };
  $('soleil').addEventListener('pointerdown', (e) => { figer(); $('soleil').setPointerCapture(e.pointerId); viser(e); });
  $('soleil').addEventListener('pointermove', (e) => { if (e.buttons) viser(e); });
  $('soleil').addEventListener('keydown', (e) => { const d = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); figer(); etat.azimut += d * RAD; dessinerSoleil(); } });
  $('tourne-soleil').addEventListener('change', (e) => { tourneSoleil = e.target.checked; });
  $('relief').addEventListener('input', (e) => reglerRelief(Number(e.target.value)));
  $('leve').addEventListener('input', (e) => {
    const p = Number(e.target.value);
    cesser('onde');
    etat.onde.rayon = rayonDe(p); montrerPart(p);
    levee = p > 50; boutons(); reperer(p > 80);
    if (p < 80) { etat.murs.avance = -1; $('murs').setAttribute('aria-pressed', 'false'); }
    $('fiche').classList.toggle('cachee', p < 80);
  });
  $('rayonsx').addEventListener('change', (e) => {
    if (!e.target.checked) return void eteindre();
    e.target.checked = true;
    Object.assign(etat.laser, { x: calque.x, y: calque.y, rayonsX: 1, rideau: 1, ligne: calque.y + COTE / 2 });
    void animer('laser', calque.y + COTE / 2, calque.y - COTE / 2 - 20, calme ? 100 : 3200, (v) => { etat.laser.ligne = v; }, (u) => u).then((ok) => ok && animer('rideau', 1, 0, 500, (v) => { etat.laser.rideau = v; }));
  });
  $('ronde').addEventListener('change', (e) => { ronde = e.target.checked; if (ronde && !camera) reprendre(); });
  $('son').addEventListener('change', (e) => son.couper(!e.target.checked));
  const clic = (id, f) => $(id).addEventListener('click', (e) => { e.currentTarget.blur(); f(e); });
  clic('foret', () => void lever());
  clic('murs', () => void dresser($('murs').getAttribute('aria-pressed') !== 'true'));
  for (const b of $('epoques').children) b.addEventListener('click', () => { b.blur(); void remonter(b.dataset.epoque || null); });
  clic('reglages', () => $('reglages').setAttribute('aria-expanded', String($('instruments').classList.toggle('ouvert'))));
  clic('retour', () => {
    voyage++; $('fiche').classList.add('cachee'); montrerResultats();
    reperer(false);
  });
  clic('suivante', () => { enquete.i++; void sonderZone(); });
  clic('filmer', () => void filmerSite()); clic('garder', garder); clic('partager', () => void partager());
  clic('ouvrir-carnet', montrerCarnet); clic('nouvelle', accueil); clic('marque', accueil);
  for (const b of document.querySelectorAll('dialog .fermer')) b.addEventListener('click', () => b.closest('dialog').close());
  for (const d of document.querySelectorAll('dialog')) { d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); d.addEventListener('close', () => { document.activeElement?.blur(); if (d.id === 'film') $('film-video').pause(); }); }

  $('lieu').addEventListener('input', () => { clearTimeout(minuterie); const t = $('lieu').value.trim(); if (t.length < 3) return proposer([]); minuterie = setTimeout(async () => proposer(await chercherLieu(t)), 220); });
  $('chercher').addEventListener('submit', async (e) => {
    e.preventDefault(); clearTimeout(minuterie);
    const t = $('lieu').value.trim();
    if (t.length < 3) return direAccueil('Trois lettres au moins.');
    const r = trouves[0] ?? (await chercherLieu(t))?.[0];
    if (r) partirDe(r); else direAccueil(`On ne trouve pas « ${t} ».`);
  });
  $('autour-moi').addEventListener('click', () => {
    if (!navigator.geolocation) return direAccueil('Votre navigateur ne donne pas sa position.');
    direAccueil('Où êtes-vous ? Votre navigateur vous demande l’accord.');
    navigator.geolocation.getCurrentPosition(({ coords: { longitude: a, latitude: b } }) => {
      if (a < -5.5 || a > 9.8 || b < 41.2 || b > 51.3) return direAccueil('Vous semblez hors de France métropolitaine. Tapez plutôt une commune.');
      void enqueter({ nom: 'chez vous', centre: [a, b] });
    }, () => direAccueil('Position refusée. Tapez plutôt votre commune.'), { timeout: 12000, maximumAge: 600000 });
  });
  $('entrer').addEventListener('click', () => {
    son.eveiller(); corps.remove('intro');
    void eteindre(1500);
    if (site?.nom !== SITES[0].nom || $('foret').disabled) return void aller(SITES[0]);
    void cadrer(recul(site.vue), 3000);
    const moi = voyage;
    setTimeout(() => { if (moi === voyage && !levee) void lever(true); }, calme ? 200 : 2200);
  });
  $('sites').replaceChildren(...SITES.map((s) => { const b = document.createElement('button'); b.textContent = s.nom; b.addEventListener('click', () => { b.blur(); void aller(s); }); return b; }));
  // Un geste sur la carte rend la caméra au visiteur.
  const c = map.canvas;
  c.addEventListener('pointerdown', lacher, { capture: true });
  c.addEventListener('wheel', lacher, { capture: true, passive: true });
  c.addEventListener('pointermove', (e) => { const r = c.getBoundingClientRect(); souris = [e.clientX - r.left, e.clientY - r.top]; });
  c.addEventListener('pointerleave', () => { souris = null; });
  addEventListener('keydown', (e) => {
    if (corps.contains('intro') || corps.contains('sondage') || corps.contains('film') || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
    const i = SITES.findIndex((s) => s.nom === site?.nom), n = SITES.length;
    if (e.code === 'Space' && !/^(BUTTON|INPUT|A)$/.test(e.target.tagName)) { e.preventDefault(); if (!$('foret').disabled) void lever(); }
    else if (e.target.type === 'range') return;
    else if (e.key === 'ArrowRight') void aller(SITES[(i + 1) % n]);
    else if (e.key === 'ArrowLeft') void aller(SITES[(i - 1 + n) % n]);
    else { const id = { l: 'lampe', r: 'ronde', s: 'son', x: 'rayonsx' }[e.key.toLowerCase()]; if (id) cocher(id); }
  });
}

// ---------------------------------------------------------------- départ
async function demarrer() {
  greffer();
  const n = Number(PARAMS.get('site')), foret = PARAMS.get('foret')?.split(',').map(Number);
  try {
    map = await DouarMap.create({
      container: 'carte', accessKey: CLE_DOUAR, theme: 'dark', loader: false, keyboard: false,
      center: SITES[0].centre, elevation: 400, distance: 1700, bearing: 0, pitch: -58,
      settings: {
        terrain: 'mesh', vegetation: 'points', buildings: 'points', roads: 'hidden', water: 'hidden', labels: 'hidden',
        colorMode: 'ortho', ramp: 'gray', orthoVivid: 0.7, exposure: 1.5, edl: true, edlStrength: 0.4,
        fog: 0, distanceFog: true, viewDistance: 900, viewHeight: 2.2, fogDepth: 0.35, skyColor: '#060a0d', fogColor: '#060a0d',
        appearFx: 'dither', quality: QUALITE, budgetMB: mobile ? 512 : 1536, maxDpr: 1.5,
      },
    });
  } catch (e) {
    $('noir').classList.add('leve');
    direAccueil(e instanceof UnsupportedError ? 'Cette page demande WebGPU : Chrome ou Edge récents, Safari 26 ou Firefox 141.' : `La carte n’a pas pu démarrer. ${e.message ?? ''}`);
    return;
  }
  piloter(map); elargirLeTri(map);
  temps = machineATemps(map);
  map.on('error', (e) => { dire(e.message); direAccueil(e.message); });
  map.on('lost', () => { dire('La carte graphique a lâché la page : rechargez-la.'); });
  map.on('render', placerReperes);
  for (const [couche, code] of [['terrain', SOL], ['post', IMAGE]]) for (const m of await map.setShader(couche, code)) { defauts.push(`${couche} ${m.line}:${m.column} ${m.message}`); console.error(`shader ${couche}, ligne ${m.line}:${m.column}`, m.message); }
  window.slf = { map, etat, defauts, aller, lever, enqueter, ouvrir, dresser, remonter, SITES, toWgs84, toL93, get site() { return site; }, get enquete() { return enquete; } };
  brancher(); compter();
  requestAnimationFrame(image);
  void carteDeFrance(ailleurs, (t) => map.geocode(t, { limit: 4 }));
  $('lancer').disabled = false;
  if (foret?.length === 2 && foret.every(Number.isFinite)) { const [x, y] = toL93(...foret); return void enqueter({ nom: 'ce lieu', centre: foret, zone: { x, y } }); }
  if (n >= 1 && n <= SITES.length) { corps.remove('intro'); return void aller(SITES[n - 1]); }
  if (!mobile) $('lieu').focus();
  await aller(SITES[0], true);
  if (!corps.contains('intro')) return;
  $('entrer').disabled = false;
  ambiance();
}
void demarrer();
