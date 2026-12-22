// Le lien entre la page et le GPU.
//
// `map.setShader` couvre le terrain et l'image entière, mais pas les points LiDAR, et ne prend pas d'uniform.
// Ce module ajoute les deux, sans toucher au fichier du SDK :
//   1. il retouche le WGSL des points et du terrain au moment où le SDK le compile ;
//   2. il glisse ses valeurs, à chaque image, dans des emplacements que Douar n'utilise pas ici.
// Cela s'appuie sur l'intérieur du SDK : la version est donc figée dans vendor/ (0.9.2). Une retouche qui ne
// trouve plus son texte est signalée dans la console, et la carte reste utilisable sans l'effet.

import { COMMUN, FORET, TERRAIN } from './shaders.js';

/** Tout ce que les shaders lisent. Positions en Lambert 93 (m), angles en radians. */
export const etat = {
  onde: { x: 0, y: 0, rayon: -400, bande: 85, vague: 0 },
  lampe: { x: 0, y: 0, rayon: 0 },
  relief: 1.6, zRef: 0,
  azimut: (315 * Math.PI) / 180, hauteur: (24 * Math.PI) / 180,
  braise: [1.0, 0.52, 0.14],
  force: 1,
  /** Le fond ancien : rayon de l'anneau (m), négatif sans fond. */
  temps: -1,
  /** Le laser : centre du carré, position nord-sud du faisceau (Lambert 93), rayons X et rideau de 0 à 1. */
  laser: { x: 0, y: 0, ligne: 0, rayonsX: 0, rideau: 0 },
  /** Le tracé relevé : 52 rayons (m) depuis l'est, sens direct ; hauteur imaginée du mur (m), avancée 0 à 1. */
  murs: { x: 0, y: 0, hauteur: 5, avance: -1, dome: false, rayons: new Float32Array(52) },
};

export const defauts = [];

function retoucher(code, retouches, nom) {
  for (const [avant, apres] of retouches) {
    if (code.split(avant).length !== 2) {
      const m = `retouche « ${nom} » introuvable : ${avant.slice(0, 60)}`;
      defauts.push(m);
      console.error(m);
      return null;
    }
    code = code.replace(avant, () => apres);
  }
  return code;
}

/** À appeler avant DouarMap.create : le SDK compile les points dès le départ. */
export function greffer() {
  if (typeof GPUDevice === 'undefined') return;
  const origine = GPUDevice.prototype.createShaderModule;
  GPUDevice.prototype.createShaderModule = function (d) {
    let code = null;
    if (d.label === 'points') {
      const corps = retoucher(d.code, FORET, 'points');
      code = corps && corps.replace('@vertex\nfn vs', () => `${COMMUN}\n@vertex\nfn vs`);
    } else if (d.code.includes('fn slfReveal') && d.code.includes('struct Terrain')) {
      code = retoucher(d.code, TERRAIN, 'terrain');
    }
    return origine.call(this, code ? { ...d, code } : d);
  };
}

/** Pose les valeurs de `etat` dans chaque image dessinée. */
export function piloter(map) {
  const moteur = map.renderer, dessiner = moteur.render.bind(moteur);
  const u = new Float32Array(76), retro = [1, 0, 0, 0, 0, 0, 0, 0], image = [0, 0, 0, 0];
  // La passe d'image a quatre flottants de réserve, que le SDK remet à zéro : on les remplit au moment de l'envoi.
  const file = moteur.device.queue, envoyer = file.writeBuffer.bind(file);
  file.writeBuffer = (tampon, ou, d, ...reste) => {
    if (d === moteur.composeData) { d[35] = image[0]; d[39] = image[1]; d[42] = image[2]; d[43] = image[3]; }
    return envoyer(tampon, ou, d, ...reste);
  };
  moteur.render = (p, cible) => {
    const [cx, cy] = p.camera, { onde, lampe, laser, murs } = etat;
    u.set([onde.x - cx, onde.y - cy, onde.rayon, onde.bande], 0);
    u.set([lampe.x - cx, lampe.y - cy, lampe.rayon, etat.temps], 4);
    u.set([etat.relief, etat.zRef, etat.azimut, etat.hauteur], 8);
    u.set([...etat.braise, onde.vague], 12);
    u.set([laser.ligne - cy, laser.rayonsX, laser.x - cx, laser.y - cy], 16);
    u.set([murs.x - cx, murs.y - cy, murs.hauteur, murs.avance < 0 ? -1 : murs.avance + (murs.dome ? 10 : 0)], 20);
    u.set(murs.rayons, 24);
    image[0] = laser.ligne - cy; image[1] = laser.rideau; image[2] = laser.x - cx; image[3] = laser.y - cy;
    p.compose.contourInterval = etat.zRef;
    p.carte = { palette: u, outline: 0 };
    retro[2] = etat.azimut;
    retro[6] = etat.hauteur;
    retro[7] = etat.force;
    p.compose.retro = retro;
    return dessiner(p, cible);
  };
}

/** Confie un tracé du détecteur (rayons comptés depuis l'est, vers le sud) au shader. */
export function poserTrace(x, y, rayons, { hauteur = 5, dome = false } = {}) {
  const n = rayons.length;
  for (let i = 0; i < 52; i++) {
    const t = (((-i / 52) % 1) + 1) % 1 * n, a = Math.floor(t) % n, f = t - Math.floor(t);
    etat.murs.rayons[i] = rayons[a] * (1 - f) + rayons[(a + 1) % n] * f;
  }
  Object.assign(etat.murs, { x, y, hauteur, dome, avance: 0 });
}

/**
 * Le SDK écarte les tuiles hors champ d'après leur vraie altitude ; exagérées, elles peuvent y rentrer. L'étirement
 * est affine en z : on étire donc les plans du champ dans l'autre sens, et le tri redevient exact.
 */
export function elargirLeTri(map) {
  const etirer = (plans, camZ) => {
    const e = etat.relief, d = (camZ - etat.zRef) * (e - 1);
    return plans.map(([a, b, c, w]) => [a, b, c * e, w + c * d]);
  };
  for (const [objet, nom] of [[map.meshes, 'frame'], [map.tiles, 'drawList']]) {
    const origine = objet[nom].bind(objet);
    objet[nom] = (pos, plans, ...reste) => origine(pos, etirer(plans, pos[2]), ...reste);
  }
}

/** L'altitude à laquelle un point du sol est dessiné, exagération comprise. */
export const altitudeVue = (z) => etat.zRef + (z - etat.zRef) * etat.relief;

/** Le point du sol sous un pixel CSS, en marchant le long du regard ; null au-dessus de l'horizon. */
export function solSous(map, px, py) {
  const { camera } = map, { fwd, right, up } = camera.basis(), r = map.canvas.getBoundingClientRect();
  const t = Math.tan(camera.fovY / 2), a = ((2 * px) / r.width - 1) * t * (r.width / r.height), b = (1 - (2 * py) / r.height) * t;
  const d = [0, 1, 2].map((i) => fwd[i] + right[i] * a + up[i] * b), o = camera.pos;
  const ecart = (s) => {
    const z = map.groundHeight(o[0] + d[0] * s, o[1] + d[1] * s);
    return z === null ? null : o[2] + d[2] * s - altitudeVue(z);
  };
  let avant = 0;
  for (let s = 5; s < 4000; s *= 1.045) {
    const e = ecart(s);
    if (e !== null && e < 0) {
      let lo = avant, hi = s;
      for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2, v = ecart(m); if (v !== null && v < 0) hi = m; else lo = m; }
      return [o[0] + d[0] * hi, o[1] + d[1] * hi];
    }
    avant = s;
  }
  return null;
}
