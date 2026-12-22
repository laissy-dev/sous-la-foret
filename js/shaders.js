// Les shaders WGSL de « Sous la forêt ».
//
//   COMMUN   le front de l'onde, partagé par la forêt et le sol : les deux doivent s'accorder au mètre près
//   FORET    greffé dans le shader des points LiDAR : chaque point quitte le sol, s'embrase, disparaît
//   SOL      couche `terrain` : lumière rasante, exagération du relief, front incandescent
//   IMAGE    couche `post` : relief local multi-échelle, ombres portées, halo, ciel
//
// Les réglages vivants arrivent par `F.palette` (voir moteur.js), dont Douar ne se sert qu'en coloration `carte` :
//   [0] onde   : centre x, y depuis la caméra (m), rayon (m), largeur de la bande (m)
//   [1] lampe  : centre x, y depuis la caméra (m), rayon (m), -
//   [2] relief : exagération, altitude de référence (m), azimut et hauteur du soleil (rad)
//   [3] braise : couleur, amplitude de la vague dans le sol (m)
//   [1].w temps : rayon de l'anneau qui drape le fond ancien (m), négatif : aucun
//   [4] laser  : position nord-sud depuis la caméra (m), force des rayons X, centre x, y du carré depuis la caméra
//   [5] murs   : centre x, y du tracé depuis la caméra, hauteur (m), avancée 0 à 1 (+10 : un dôme ; -1 : rien)
//   [6 à 18]   : les 52 rayons du tracé, depuis l'est, sens direct

export const COMMUN = /* wgsl */ `
fn slfHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn slfCell(i: vec2f, n: f32) -> f32 { return slfHash(i - n * floor(i / n)); }
fn slfNoise(p: vec2f, n: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(slfCell(i, n), slfCell(i + vec2f(1.0, 0.0), n), u.x),
             mix(slfCell(i + vec2f(0.0, 1.0), n), slfCell(i + vec2f(1.0, 1.0), n), u.x), u.y);
}
// Avancement de l'arrachement en un point du sol : < 0 intact, de 0 à 1 en vol, > 1 parti. x : l'onde, y : la lampe.
fn slfFront(rel: vec2f) -> vec2f {
  let onde = F.palette[0];
  let lampe = F.palette[1];
  let monde = rel + F.carte.zw;
  let gros = slfNoise(monde / 32.0, 32.0) - 0.5;
  let fin = slfNoise(monde / 8.0, 128.0) - 0.5;
  let a = (onde.z - length(rel - onde.xy) + 70.0 * gros + 16.0 * fin) / onde.w;
  let b = (lampe.z - length(rel - lampe.xy) + 9.0 * fin) / max(lampe.z * 0.35, 5.0);
  return vec2f(a, select(-9.0, b, lampe.z > 0.5));
}
// Le laser balaie le carré du nord au sud. x : mètres derrière le faisceau (> 0 : déjà lu), y : 1 dans le carré.
fn slfLaser(rel: vec2f) -> vec2f {
  let l = F.palette[4];
  let e = abs(rel - l.zw);
  return vec2f(rel.y - l.x, 1.0 - smoothstep(492.0, 500.0, max(e.x, e.y)));
}
/** Part des rayons X en un point : 0 forêt pleine, 1 forêt fantôme. */
fn slfX(rel: vec2f) -> f32 {
  let l = slfLaser(rel);
  return F.palette[4].y * l.y * smoothstep(0.0, 14.0, l.x);
}
fn slfReveal(rel: vec2f) -> f32 {
  let f = slfFront(rel);
  return max(smoothstep(-0.02, 0.4, max(f.x, f.y)), 0.92 * slfX(rel));
}
// Le tracé relevé : 52 rayons autour de son centre. x : distance signée au tracé (m), y : part du tour (0 à 1), z : rayon.
fn slfTrace(rel: vec2f) -> vec3f {
  let d = rel - F.palette[5].xy;
  let r = length(d);
  let part = fract(atan2(d.y, d.x) / 6.2831853 + 1.0);
  let t = part * 52.0;
  let i = u32(t) % 52u;
  let j = (i + 1u) % 52u;
  let a = F.palette[6u + i / 4u][i % 4u];
  let b = F.palette[6u + j / 4u][j % 4u];
  let R = mix(a, b, fract(t));
  let pente = (b - a) / 0.1208 / max(R, 1.0);
  return vec3f((r - R) / sqrt(1.0 + pente * pente), part, R);
}
// De combien le sol se redresse le long du tracé (m). Hauteur imaginée : seul le tracé est mesuré.
fn slfMur(rel: vec2f) -> f32 {
  let m = F.palette[5];
  if (m.w < 0.0) { return 0.0; }
  let t = slfTrace(rel);
  if (t.x > 6.0) { return 0.0; }
  if (m.w >= 10.0) {
    let q = clamp((t.x + t.z) / max(t.z, 1.0), 0.0, 1.0);
    return m.z * (m.w - 10.0) * (1.0 - q * q);
  }
  // Le mur pousse en faisant le tour.
  let pousse = smoothstep(0.0, 1.0, m.w * 1.7 - t.y * 0.7);
  return m.z * pousse * (1.0 - smoothstep(1.5, 3.0, abs(t.x)));
}
// Le sol tel qu'on le montre : exagéré autour de l'altitude de référence, soulevé au passage de l'onde.
fn slfLift(rel: vec2f, zAbs: f32) -> f32 {
  let k = (length(rel - F.palette[0].xy) - F.palette[0].z) / 26.0;
  return (zAbs - F.palette[2].y) * (F.palette[2].x - 1.0) + F.palette[3].w * exp(-k * k);
}
`;

/** Les retouches du shader des points : [texte d'origine, texte de remplacement]. */
export const FORET = [
  ['@location(0) color: vec3f,\n  @location(1) uv: vec2f,', '@location(0) color: vec3f,\n  @location(3) slf: f32,\n  @location(1) uv: vec2f,'],
  ['let rel = T.offset + q * T.step;', /* wgsl */ `var rel = T.offset + q * T.step;
  var slfGlow = 0.0;
  var slfSize = 1.0;
  var slfHot = vec3f(0.0);
  let slfRel0 = rel.xy;
  // Le sol, l'eau et les bâtiments restent ; tout le reste est de la forêt.
  if (cls != 2u && cls != 6u && cls != 9u && cls != 17u && cls != 66u && cls != 250u) {
    let f = slfFront(rel.xy);
    let h = slfHash(vec2f(q.x * 0.731 + q.z * 0.137 + T.minZ, q.y * 0.917 - q.z * 0.311));
    let h2 = fract(h * 57.31);
    let a = f.x - 0.4 * h;
    let b = f.y - 0.3 * h;
    let monde = rel.xy + F.carte.zw;
    if (max(a, b) >= 1.0) {
      // Un point sur cent reste en l'air au-dessus des ruines : des lucioles.
      let d = length(rel.xy - F.palette[0].xy);
      if (a < 1.3 || h2 < 0.988 || d > 240.0) {
        o.pos = vec4f(0.0, 0.0, -1.0, 1.0);
        return o;
      }
      let vie = fract(h * 91.7 + F.time * (0.025 + 0.03 * h));
      rel += vec3f(sin(F.time * 0.5 + h * 60.0) * 5.0, cos(F.time * 0.43 + h * 80.0) * 5.0, 2.0 + 26.0 * vie - q.z * T.step.z * 0.5);
      slfGlow = 1.0;
      slfSize = 0.85 * sin(3.1415927 * vie) * (1.0 - smoothstep(140.0, 240.0, d));
      slfHot = mix(F.palette[3].rgb, vec3f(1.0, 0.9, 0.65), 0.5 + 0.5 * sin(F.time * 3.0 + h * 200.0));
    } else {
    // Un souffle dans la canopée, puis le tremblement qui précède l'arrachement.
    let brise = F.time * 0.9 + 6.28 * slfNoise(monde / 16.0, 64.0);
    rel += vec3f(sin(brise), cos(brise * 0.8), 0.0) * 0.12;
    let peur = smoothstep(-0.7, 0.0, a) * (1.0 - smoothstep(0.0, 0.3, a));
    rel += vec3f(sin(F.time * 31.0 + h * 40.0), cos(F.time * 27.0 + h2 * 40.0), sin(F.time * 35.0 + h * 90.0)) * 0.4 * peur;
    let u = clamp(a, 0.0, 1.0);
    let v = clamp(b, 0.0, 1.0);
    if (u > 0.0) {
      // Dans l'onde : le point monte, tourne autour du centre et dérive.
      let bras = rel.xy - F.palette[0].xy;
      let tour = vec2f(-bras.y, bras.x) / max(length(bras), 1.0);
      let trouble = vec2f(slfNoise(monde / 16.0 + F.time * 0.5, 64.0), slfNoise(monde / 16.0 - F.time * 0.4 + 19.0, 64.0)) - 0.5;
      rel += vec3f(tour * u * u * (14.0 + 46.0 * h2) + trouble * u * 38.0, u * u * (26.0 + 84.0 * h) + 5.0 * u);
    }
    // Sous la lampe : il s'écarte à peine et s'efface.
    rel.z += v * v * (6.0 + 12.0 * h);
    let w = max(u, v);
    slfGlow = max(smoothstep(-0.1, 0.06, a), 0.75 * smoothstep(0.0, 0.25, b)) * (1.0 - smoothstep(0.7, 1.0, w));
    slfSize = mix(1.0, 0.55, smoothstep(0.0, 0.4, w)) * (1.0 - smoothstep(0.72, 1.0, w));
    slfHot = mix(vec3f(1.0, 0.93, 0.74), F.palette[3].rgb, smoothstep(0.02, 0.3, w)) * mix(1.0, 0.5, smoothstep(0.35, 1.0, w));
      // Rayons X : la forêt devient un fantôme bleu-vert, et le faisceau l'éclaire en passant.
      let las = slfLaser(slfRel0);
      let fant = slfX(slfRel0) * (1.0 - slfGlow);
      let trait = F.palette[4].y * las.y * exp(-abs(las.x) / 3.5);
      let glace = vec3f(0.36, 1.0, 0.84);
      if (fant > 0.0) {
        slfSize *= mix(1.0, select(0.0, 0.85, h2 < 0.13), fant);
        let vapeur = exp(-max(las.x, 0.0) / 60.0);
        slfHot = mix(slfHot, glace * (0.52 + 0.45 * vapeur + 0.12 * sin(F.time * 1.7 + h * 50.0)), fant);
        slfGlow = max(slfGlow, fant * 0.92);
      }
      if (trait > 0.02) {
        slfHot = mix(slfHot, vec3f(0.85, 1.0, 0.96), trait);
        slfGlow = max(slfGlow, trait);
      }
    }
  }`],
  ['let vp = F.view * vec4f(rel, 1.0);\n  let depth = -vp.z;', 'rel.z += slfLift(slfRel0, T.minZ + q.z * T.step.z);\n  let vp = F.view * vec4f(rel, 1.0);\n  let depth = -vp.z;'],
  ['1.0, 48.0 * F.sizeScale);', '1.0, 48.0 * F.sizeScale) * slfSize;'],
  ['  o.color = col;\n', '  o.color = mix(col, slfHot, slfGlow);\n  o.slf = slfGlow;\n'],
  // L'alpha de la couleur ne sert à rien d'autre : il dit à la passe d'image ce qui brille.
  ['o.color = vec4f(i.color * (1.0 - 0.12 * r2), 1.0);', 'o.color = vec4f(i.color * (1.0 - 0.12 * r2), i.slf);'],
];

/** La retouche du terrain : l'alpha porte la part dévoilée du sol. */
export const TERRAIN = [
  ['  // Ground class (2), appearance progress for the compose pass.', '  o.color.a = slfReveal(i.rel.xy);'],
];

export const SOL = /* wgsl */ `${COMMUN}
fn slfLigne(x: f32, periode: f32) -> f32 {
  let w = max(fwidth(x), 1e-4);
  let d = abs(fract(x / periode - 0.5) - 0.5) * periode;
  return (1.0 - smoothstep(w * 0.6, w * 1.6, d)) * (1.0 - smoothstep(0.12, 0.45, w / periode));
}

fn vertex(v: Vertex) -> vec3f {
  return v.position + vec3f(0.0, 0.0, slfLift(v.position.xy, v.world.z) + slfMur(v.position.xy));
}

fn surface(s: Surface) -> vec3f {
  let f = slfFront(s.position.xy);
  let ouvert = slfReveal(s.position.xy);
  let relief = F.palette[2];
  let braise = F.palette[3].rgb;
  // La normale est celle du vrai sol : on la penche comme le relief exagéré.
  let n = normalize(vec3f(s.normal.xy * relief.x * 1.15, s.normal.z));
  let soleil = vec3f(sin(relief.z) * cos(relief.w), cos(relief.z) * cos(relief.w), sin(relief.w));
  let contre = normalize(vec3f(-soleil.y, soleil.x, 0.9));
  let jour = dot(n, soleil) - soleil.z;
  let doux = dot(n, contre) - contre.z;
  let clair = clamp(0.46 + 1.0 * jour + 0.30 * doux, 0.03, 1.25);
  // Pierre calcaire au soleil, ardoise à l'ombre.
  var sol = mix(vec3f(0.17, 0.23, 0.30), vec3f(0.98, 0.90, 0.77), clamp(clair, 0.0, 1.0)) * (0.42 + 0.64 * clair);
  sol *= 0.95 + 0.1 * slfNoise(s.world.xy, 1024.0);
  // Courbes de niveau au mètre : vives derrière le front, puis elles refroidissent.
  let z = relief.y + (s.world.z - relief.y) / max(relief.x, 0.01);
  let courbes = max(slfLigne(z, 1.0) * 0.6, slfLigne(z, 5.0));
  let sillage = smoothstep(0.0, 0.4, f.x) * (1.0 - smoothstep(1.2, 5.5, f.x));
  sol += braise * courbes * (0.035 + 0.9 * sillage);
  sol += braise * 0.22 * sillage * (1.0 - smoothstep(0.4, 3.0, f.x));
  // L'anneau du temps : la carte ou la photo ancienne se pose sur le relief.
  let glace = vec3f(0.36, 1.0, 0.84);
  if (F.palette[1].w > 0.0) {
    let k = F.palette[1].w - length(s.position.xy - F.palette[0].xy) + 14.0 * (slfNoise(s.world.xy / 16.0, 64.0) - 0.5);
    let vieux = min(s.color * (0.62 + 0.55 * clair) * 1.12, vec3f(1.0));
    sol = mix(sol, vieux, smoothstep(-3.0, 3.0, k));
    sol += vec3f(0.75, 0.88, 1.0) * exp(-abs(k) / 3.0) * 0.9;
  }
  // Le tracé relevé et le mur qui s'y dresse, comme de l'ambre éclairé de l'intérieur.
  let M = F.palette[5];
  let pos = s.position;
  let facette = cross(dpdx(pos), dpdy(pos));
  if (M.w >= 0.0) {
    let t = slfTrace(s.position.xy);
    let dome = M.w >= 10.0;
    let avance = select(M.w, M.w - 10.0, dome);
    let passe = smoothstep(0.0, 0.25, avance * 1.7 - t.y * 0.7);
    let nf = normalize(facette) * sign(facette.z + 1e-6);
    let h = slfMur(s.position.xy);
    let corps = smoothstep(0.03, 0.35, h / max(M.z, 0.1)) * passe;
    let assises = 0.5 + 0.5 * cos(h * 6.2831853 / 0.9);
    let face = max(dot(nf, soleil), 0.0);
    // De la pierre chaude : sombre au pied, rougeoyante entre les assises, claire sur la crête.
    let k = clamp(h / max(M.z, 0.1), 0.0, 1.0);
    let bloc = slfNoise(vec2f(t.y * t.z * 6.2831853 / 1.6, h / 0.9), 4096.0);
    let joint = pow(assises, 6.0);
    let tranche = pow(1.0 - abs(dot(nf, normalize(-s.position))), 2.0);
    let mur = mix(vec3f(0.27, 0.16, 0.10), vec3f(0.86, 0.72, 0.52), clamp(0.12 + 0.75 * face + 0.35 * (bloc - 0.5), 0.0, 1.0)) * (0.5 + 0.5 * k)
            + braise * (0.34 * joint * (1.0 - 0.5 * face) + 0.30 * tranche);
    let crete = smoothstep(0.86, 0.99, h / max(M.z, 0.1));
    let couleurMur = mix(mur, vec3f(1.0, 0.88, 0.66), 0.38 * crete);
    sol = mix(sol, couleurMur, corps * select(0.94, 0.55, dome));
    let ligne = exp(-pow(t.x / max(1.1, s.depth * 0.0035), 2.0));
    let coureur = pow(fract(t.y - F.time * 0.16), 14.0);
    sol += (braise * 0.75 + vec3f(1.0, 0.9, 0.7) * coureur) * ligne * passe * (1.0 - 0.75 * corps);
  }
  // Sous les rayons X, le sol est froid ; le faisceau laisse une traîne de courbes.
  let las = slfLaser(s.position.xy);
  let fx = slfX(s.position.xy) * (1.0 - smoothstep(-0.02, 0.4, max(f.x, f.y)));
  let traine = exp(-max(las.x, 0.0) / 75.0);
  sol = mix(sol, sol * vec3f(0.66, 0.92, 0.95) + glace * (courbes * (0.05 + 0.7 * traine) + 0.10 * traine), fx);
  var c =mix(s.color * vec3f(0.74, 0.80, 0.78), sol, ouvert);
  // Le front lui-même : une ligne chauffée à blanc.
  let feu = exp(-pow((f.x - 0.03) / 0.09, 2.0));
  let bord = exp(-pow((f.y - 0.12) / 0.10, 2.0));
  c = mix(c, vec3f(1.0, 0.92, 0.72), feu);
  c += braise * (0.55 * exp(-pow((f.x - 0.1) / 0.3, 2.0)) + 0.7 * bord);
  c = mix(c, vec3f(0.85, 1.0, 0.96), F.palette[4].y * las.y * exp(-abs(las.x) / 1.6));
  return min(c, vec3f(1.0));
}`;

// Emplacements libres de la passe d'image (l'effet rétro est éteint) :
//   C.retro.z azimut du soleil, C.retro2.z hauteur du soleil, C.retro2.w force du relief local.
export const IMAGE = /* wgsl */ `
fn slfDir(px: vec2f) -> vec3f {
  let uv = px / C.size.xy;
  return C.fwd.xyz + C.right.xyz * (uv.x * 2.0 - 1.0) * C.right.w + C.up.xyz * (1.0 - uv.y * 2.0) * C.up.w;
}
// Point de la scène (m, depuis la caméra) et sa classe ; classe 0 : rien.
fn slfTap(px: vec2f) -> vec4f {
  if (any(px < vec2f(0.0)) || any(px >= C.size.xy)) { return vec4f(0.0); }
  let raw = textureLoad(dataTex, vec2i(px * C.size.z), 0);
  if (raw.x == 0u) { return vec4f(0.0); }
  return vec4f(slfDir(px) * bitcast<f32>(raw.x), f32(raw.y & 255u));
}
fn slfGrain(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }

// Relief local à l'échelle r (m) : de combien le point dépasse la corde tendue entre ses voisins opposés.
fn slfRelief(P: vec3f, px: vec2f, r: f32, tourne: f32) -> f32 {
  let focale = 0.5 * C.size.y / C.up.w;
  let rayon = r * focale / max(dot(P, C.fwd.xyz), 1.0);
  if (rayon < 1.2) { return 0.0; }
  let couche = clamp(-normalize(P).z, 0.28, 1.0);
  var somme = 0.0;
  var poids = 0.0;
  for (var k = 0; k < 4; k++) {
    let a = (f32(k) + tourne) * 0.78539816;
    let o = vec2f(cos(a), sin(a) * couche) * min(rayon, 160.0);
    let A = slfTap(px + o);
    let B = slfTap(px - o);
    if (abs(A.w - 2.0) > 0.5 || abs(B.w - 2.0) > 0.5) { continue; }
    let la = length(A.xy - P.xy);
    let lb = length(B.xy - P.xy);
    let corde = ((A.z - P.z) * lb + (B.z - P.z) * la) / max(la + lb, 0.01);
    somme -= corde;
    poids += 1.0;
  }
  return somme / max(poids, 1.0) / r;
}

// Ombre portée : on remonte vers le soleil dans l'image de profondeur.
fn slfOmbre(P: vec3f, grain: f32) -> f32 {
  let az = C.retro.z;
  let el = C.retro2.z;
  let L = vec3f(sin(az) * cos(el), cos(az) * cos(el), sin(el));
  var noir = 0.0;
  for (var i = 0; i < 14; i++) {
    let t = (f32(i) + grain) / 14.0;
    let Q = P + L * (0.8 + 55.0 * t * t) + vec3f(0.0, 0.0, 0.25);
    let d = dot(Q, C.fwd.xyz);
    if (d < 1.0) { break; }
    let ndc = vec2f(dot(Q, C.right.xyz) / C.right.w, dot(Q, C.up.xyz) / C.up.w) / d;
    let S = slfTap(vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * C.size.xy);
    if (abs(S.w - 2.0) > 0.5) { continue; }
    let derriere = d - dot(S.xyz, C.fwd.xyz);
    noir = max(noir, smoothstep(0.15, 0.9, derriere) * (1.0 - smoothstep(9.0, 16.0, derriere)) * (1.0 - 0.6 * t));
  }
  return noir;
}

// Halo : ce qui brille déborde sur ses voisins, en spirale.
fn slfHalo(px: vec2f, grain: f32) -> vec3f {
  var c = vec3f(0.0);
  let s = C.size.y / 1080.0;
  for (var i = 0; i < 26; i++) {
    let k = (f32(i) + 0.5) / 26.0;
    let a = (f32(i) + grain) * 2.39996;
    let q = px + vec2f(cos(a), sin(a)) * k * 46.0 * s;
    if (any(q < vec2f(0.0)) || any(q >= C.size.xy)) { continue; }
    let t = vec2i(q * C.size.z);
    let e = textureLoad(colorTex, t, 0);
    let sol = (textureLoad(dataTex, t, 0).y & 255u) == 2u;
    let vif = select(e.a, smoothstep(0.93, 1.0, e.r) * smoothstep(0.75, 0.9, e.g) * (1.0 - e.a * e.a), sol);
    c += e.rgb * vif * (1.0 - k) * (1.0 - k);
  }
  return c * 0.12;
}

// Le rideau du laser : un plan de lumière vertical, est-ouest, qui traverse la forêt.
//   C.fx.w position nord-sud, C.mist.w force, C.eye.zw centre du carré, C.edl.z altitude du sol.
fn slfRideau(p: Pixel, grain: f32) -> vec3f {
  if (C.mist.w <= 0.001) { return vec3f(0.0); }
  let d = slfDir(p.pixel);
  let t = C.fx.w / select(d.y, 1e-5, abs(d.y) < 1e-5);
  if (t <= 1.0 || (p.depth > 0.0 && t > p.depth + 1.5)) { return vec3f(0.0); }
  let X = d * t;
  let cote = 1.0 - smoothstep(490.0, 500.0, abs(X.x - C.eye.z));
  let haut = C.fwd.w + X.z - C.edl.z;
  let fondu = exp(-max(haut - 12.0, 0.0) / 34.0) * smoothstep(-160.0, -40.0, haut);
  let fils = 0.55 + 0.45 * pow(0.5 + 0.5 * cos((X.x - C.eye.z) * 6.2831853 / 5.0), 6.0);
  let trame = 0.75 + 0.25 * sin(haut * 1.9 - p.time * 9.0);
  return vec3f(0.30, 1.0, 0.82) * cote * fondu * fils * trame * C.mist.w * (0.24 + 0.05 * grain);
}

fn post(p: Pixel) -> vec3f {
  let grain = slfGrain(p.pixel);
  var c = p.color;
  if (p.depth == 0.0) {
    // La nuit : un horizon à peine bleu, quelques étoiles.
    let el = max(p.ray.z, 0.0);
    c = mix(vec3f(0.022, 0.034, 0.043), vec3f(0.006, 0.009, 0.016), smoothstep(0.0, 0.5, el));
    let g = floor(p.ray.xy / (1.2 + p.ray.z) * 260.0);
    let e = fract(sin(dot(g, vec2f(127.1, 311.7))) * 43758.5453);
    c += vec3f(0.7, 0.8, 1.0) * smoothstep(0.9965, 1.0, e) * smoothstep(0.02, 0.3, el) * (0.4 + 0.3 * sin(p.time * 1.3 + e * 900.0));
  } else if (p.kind == 2u) {
    let ouvert = textureLoad(colorTex, vec2i(p.pixel * C.size.z), 0).a;
    if (ouvert > 0.01) {
      let P = slfDir(p.pixel) * p.depth;
      let r = 4.2 * slfRelief(P, p.pixel, 3.5, grain) + 6.5 * slfRelief(P, p.pixel, 11.0, grain);
      let k = clamp(r * C.retro2.w, -1.0, 1.0) * ouvert;
      let bosse = max(k, 0.0);
      let creux = max(-k, 0.0);
      // Or sur ce qui dépasse, bleu profond dans ce qui creuse.
      c = mix(c, c * vec3f(1.26, 1.02, 0.66) + vec3f(0.15, 0.090, 0.015), bosse * 0.85);
      c = mix(c, c * vec3f(0.24, 0.46, 0.62) + vec3f(0.0, 0.022, 0.045), creux * 0.92);
      let ombre = slfOmbre(P, grain) * ouvert;
      c = mix(c, c * vec3f(0.30, 0.38, 0.50), ombre * 0.85);
    }
  } else {
    let braise = textureLoad(colorTex, vec2i(p.pixel * C.size.z), 0).a;
    // La forêt au crépuscule, sauf ce qui brûle.
    let gris = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c = mix(mix(vec3f(gris), c, 0.85) * vec3f(0.98, 1.10, 1.04), c * 1.05, braise);
  }
  c += slfHalo(p.pixel, grain) + slfRideau(p, grain);
  let q = p.uv - 0.5;
  c *= 1.0 - 0.5 * smoothstep(0.18, 0.75, dot(q, q) * 1.7);
  c += (grain - 0.5) * 0.012;
  return clamp(c, vec3f(0.0), vec3f(1.0));
}`;
