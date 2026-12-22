// La carte de France des vestiges : 1 345 lieux nommés « vestige archéologique » par la BD TOPO de l'IGN.
// Format de data/vestiges.json : [nom, genre, longitude, latitude].

const $ = (id) => document.getElementById(id);
const simple = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** `choisir({ nom, genre, centre })` est appelé au clic ; `geocoder(texte)` cherche une adresse ou une commune. */
export async function carteDeFrance(choisir, geocoder) {
  const [vestiges, contour] = await Promise.all(['data/vestiges.json', 'data/france.json'].map((u) => fetch(u).then((r) => r.json())));
  const dialogue = $('france'), toile = $('france-carte'), ctx = toile.getContext('2d'), champ = $('france-recherche');
  const LON = [-5.3, 9.7], LAT = [41.2, 51.2], K = Math.cos((46.5 * Math.PI) / 180);
  let trouves = vestiges, survol = null, ech = 1, ox = 0, oy = 0;
  const pt = (lon, lat) => [ox + (lon - LON[0]) * K * ech, oy + (LAT[1] - lat) * ech];

  function dessiner() {
    const r = toile.getBoundingClientRect(), d = devicePixelRatio;
    if (!r.width) return;
    toile.width = r.width * d; toile.height = r.height * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ech = Math.min(r.width / ((LON[1] - LON[0]) * K), r.height / (LAT[1] - LAT[0])) * 0.96;
    ox = (r.width - (LON[1] - LON[0]) * K * ech) / 2; oy = (r.height - (LAT[1] - LAT[0]) * ech) / 2;
    ctx.beginPath();
    for (const a of contour) a.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...pt(p[0], p[1])));
    ctx.fillStyle = '#10191c'; ctx.fill();
    ctx.strokeStyle = 'rgb(236 229 216 / .22)'; ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    const vus = new Set(trouves);
    for (const v of vestiges) {
      const [x, y] = pt(v[2], v[3]), oui = vus.has(v);
      ctx.fillStyle = oui ? 'rgb(255 140 50 / .13)' : 'rgb(120 130 130 / .05)';
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
      ctx.fillStyle = oui ? '#ffb468' : 'rgb(130 140 140 / .4)';
      ctx.beginPath(); ctx.arc(x, y, oui ? 1.5 : 1, 0, 7); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    if (survol) {
      const [x, y] = pt(survol[2], survol[3]);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.stroke(); ctx.lineWidth = 1;
      ctx.font = '16px "Palatino Linotype", serif';
      const w = ctx.measureText(survol[0]).width, tx = Math.min(Math.max(8, x - w / 2), r.width - w - 8), ty = y < 40 ? y + 28 : y - 14;
      ctx.fillStyle = 'rgb(8 13 16 / .9)'; ctx.fillRect(tx - 7, ty - 16, w + 14, 23);
      ctx.fillStyle = '#ece5d8'; ctx.fillText(survol[0], tx, ty);
    }
  }
  const partir = (v) => { dialogue.close(); choisir({ nom: v[0], genre: v[1], centre: [v[2], v[3]] }); };

  function lister(lieux = []) {
    const total = trouves.length.toLocaleString('fr-FR');
    $('france-compte').textContent = trouves.length ? `${total} vestige${trouves.length > 1 ? 's' : ''}. Cliquez un point ou un nom.`
      : lieux.length ? 'Aucun vestige de ce nom, mais ces lieux existent :' : 'Aucun vestige de ce nom.';
    $('france-resultats').replaceChildren(...[...lieux.map((l) => [l.label, 'Lieu, hors liste des vestiges', ...l.center]), ...trouves.slice(0, 120)].map((v) => {
      const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
      s.textContent = v[1] || 'Vestige archéologique';
      b.append(v[0], s);
      b.addEventListener('click', () => partir(v));
      b.addEventListener('pointerenter', () => { survol = v; dessiner(); });
      li.append(b);
      return li;
    }));
  }

  let minuterie = 0, tour = 0;
  champ.addEventListener('input', () => {
    const q = simple(champ.value.trim()), moi = ++tour;
    trouves = q ? vestiges.filter((v) => simple(`${v[0]} ${v[1]}`).includes(q)) : vestiges;
    survol = null; lister(); dessiner();
    clearTimeout(minuterie);
    if (q.length >= 3) minuterie = setTimeout(async () => {
      const l = await geocoder(champ.value.trim()).catch(() => []);
      if (moi === tour) lister(l.slice(0, 4));
    }, 350);
  });
  const proche = (e) => {
    const r = toile.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let m = null, d = 14;
    for (const v of trouves) { const [a, b] = pt(v[2], v[3]), k = Math.hypot(a - x, b - y); if (k < d) { d = k; m = v; } }
    return m;
  };
  toile.addEventListener('pointermove', (e) => { const v = proche(e); if (v !== survol) { survol = v; dessiner(); } });
  toile.addEventListener('click', (e) => { const v = proche(e); if (v) partir(v); });
  $('ouvrir-france').addEventListener('click', () => { dialogue.showModal(); lister(); dessiner(); });
  addEventListener('resize', () => { if (dialogue.open) dessiner(); });
}
