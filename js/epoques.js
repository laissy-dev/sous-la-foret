// Le voyage dans le temps : les fonds anciens de l'IGN, drapés sur le relief à la place de la photo du jour.
// Douar tient l'image drapée en niveaux emboîtés (map.ortho) ; on lui fait charger d'autres couches, même cadrage.

export const EPOQUES = {
  1950: { nom: '1950', legende: 'Photo aérienne, 1950-1965', couche: 'ORTHOIMAGERY.ORTHOPHOTOS.1950-1965', format: 'image/png' },
  1850: { nom: '1850', legende: 'Carte de l’état-major, 1820-1866', couche: 'GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR40', format: 'image/jpeg' },
  1750: { nom: '1750', legende: 'Carte de Cassini, XVIIIᵉ siècle : décalée de plusieurs centaines de mètres par endroits', couche: 'BNF-IGNF_GEOGRAPHICALGRIDSYSTEMS.CASSINI', format: 'image/jpeg' },
};
const PX = 1024;

export function machineATemps(map) {
  const o = map.ortho, want = o.want.bind(o), load = o.load.bind(o);
  let epoque = null;
  o.want = (n) => (epoque ? `epoque-${epoque}` : want(n));
  o.load = async (n) => {
    if (!epoque) return load(n);
    const t = o.levels[n], centre = o.wanted(t), d = t.extent / 2, moi = epoque, e = EPOQUES[moi];
    o.busy = true; t.loading = true;
    try {
      o.nextAt = performance.now() + 250;
      const q = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: e.couche, STYLES: '', CRS: 'EPSG:2154', FORMAT: e.format, WIDTH: PX, HEIGHT: PX, BBOX: `${centre[0] - d},${centre[1] - d},${centre[0] + d},${centre[1] + d}` });
      const r = await fetch(`https://data.geopf.fr/wms-r/wms?${q}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const im = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (o.dead || epoque !== moi) return im.close();
      o.renderer.uploadOrtho(n, im);
      im.close();
      Object.assign(t, { center: centre, src: `epoque-${moi}`, server: false, fallback: false, failed: false });
      o.onChange?.();
    } catch (err) {
      t.failed = true; o.nextAt = performance.now() + 3000;
      console.warn('époque', moi, err.message);
    } finally { t.loading = false; o.busy = false; o.pump(); }
  };
  return {
    get epoque() { return epoque; },
    /** Change le fond ; résolu quand l'image est là (ou après `max` ms). */
    async aller(e, max = 9000) {
      if (e === epoque) return;
      epoque = e;
      for (const t of o.levels) t.center = null;
      o.pump();
      const fin = performance.now() + max, voulu = () => o.levels.filter((t, i) => i > 0 && o.needed(i));
      while (performance.now() < fin && epoque === e && !voulu().every((t) => t.center && (!e || t.src === `epoque-${e}`))) await new Promise((ok) => setTimeout(ok, 100));
    },
  };
}
