// Le clip vertical à partager : la carte est recopiée image par image dans un canevas 9:16, avec son titre.
const L = 720, H = 1280;
const TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];

export const filmable = () => typeof MediaRecorder !== 'undefined' && TYPES.some((t) => MediaRecorder.isTypeSupported(t));

/** Joue `scene` en l'enregistrant. `titres(t)` rend les textes à l'instant t (s) : { haut, titre, bas }. Rend le fichier. */
export async function filmer(map, scene, titres) {
  const toile = document.createElement('canvas'), g = toile.getContext('2d', { alpha: false });
  toile.width = L; toile.height = H;
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)), t0 = performance.now(), morceaux = [];
  const lignes = (texte, max) => {
    const l = [];
    let c = '';
    for (const m of texte.split(' ')) { const e = c ? `${c} ${m}` : m; if (g.measureText(e).width > max && c) { l.push(c); c = m; } else c = e; }
    return [...l, c];
  };
  const image = () => {
    const c = map.canvas, h = c.height, l = Math.min(c.width, (h * L) / H), t = (performance.now() - t0) / 1000;
    g.drawImage(c, (c.width - l) / 2, 0, l, h, 0, 0, L, H);
    const { haut, titre, bas } = titres(t);
    const v = g.createLinearGradient(0, 0, 0, 380);
    v.addColorStop(0, 'rgb(5 8 10 / .8)'); v.addColorStop(1, 'rgb(5 8 10 / 0)');
    g.fillStyle = v; g.fillRect(0, 0, L, 380);
    const w = g.createLinearGradient(0, H - 260, 0, H);
    w.addColorStop(0, 'rgb(5 8 10 / 0)'); w.addColorStop(1, 'rgb(5 8 10 / .88)');
    g.fillStyle = w; g.fillRect(0, H - 260, L, 260);
    g.textAlign = 'center'; g.shadowColor = '#000'; g.shadowBlur = 14;
    if (haut) { g.fillStyle = '#ff9a3c'; g.font = '600 27px "Segoe UI", system-ui, sans-serif'; g.fillText(haut, L / 2, 92); }
    if (titre) { g.fillStyle = '#ece5d8'; g.font = '58px "Palatino Linotype", Palatino, Georgia, serif'; lignes(titre, L - 90).forEach((x, i) => g.fillText(x, L / 2, 162 + i * 64)); }
    if (bas) { g.fillStyle = '#ece5d8'; g.font = '25px "Segoe UI", system-ui, sans-serif'; lignes(bas, L - 100).forEach((x, i, a) => g.fillText(x, L / 2, H - 92 - (a.length - 1 - i) * 34)); }
    g.fillStyle = 'rgb(236 229 216 / .7)'; g.font = '19px "Segoe UI", system-ui, sans-serif';
    g.fillText('Sous la forêt · LiDAR HD de l’IGN', L / 2, H - 38);
    g.shadowBlur = 0;
  };
  image();
  const m = new MediaRecorder(toile.captureStream(30), { mimeType: type, videoBitsPerSecond: 9_000_000 });
  m.ondataavailable = (e) => { if (e.data.size) morceaux.push(e.data); };
  const fini = new Promise((ok) => { m.onstop = ok; });
  map.on('render', image);
  m.start(500);
  try { await scene(); } finally { m.stop(); map.off('render', image); }
  await fini;
  const base = type.split(';')[0];
  return new File([new Blob(morceaux, { type: base })], `sous-la-foret.${base.endsWith('mp4') ? 'mp4' : 'webm'}`, { type: base });
}
