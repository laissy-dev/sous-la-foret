// Le son, entièrement synthétisé : un bourdon grave, et un souffle quand la forêt se lève.
let ctx = null, sortie = null, bruit = null;
let actif = true;

export function eveiller() {
  if (ctx) { void ctx.resume(); return; }
  ctx = new AudioContext();
  sortie = ctx.createGain();
  sortie.gain.value = actif ? 0.5 : 0;
  sortie.connect(ctx.destination);
  bruit = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
  const d = bruit.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  // Le bourdon : trois sinus presque accordés, qui battent lentement.
  for (const [f, v] of [[55, 0.09], [55.4, 0.09], [82.6, 0.04]]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(v, ctx.currentTime + 4);
    o.connect(g).connect(sortie);
    o.start();
  }
}

export function couper(oui) {
  actif = !oui;
  if (ctx) sortie.gain.setTargetAtTime(actif ? 0.5 : 0, ctx.currentTime, 0.15);
}

/** Le souffle de l'onde, `duree` secondes ; vers l'aigu quand la forêt part, vers le grave quand elle revient. */
export function souffle(duree, monte = true) {
  if (!ctx) return;
  const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = bruit; s.loop = true;
  f.type = 'bandpass'; f.Q.value = 0.8;
  f.frequency.setValueAtTime(monte ? 90 : 1400, t);
  f.frequency.exponentialRampToValueAtTime(monte ? 1700 : 90, t + duree);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + duree * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duree * 1.15);
  s.connect(f).connect(g).connect(sortie);
  s.start(t); s.stop(t + duree * 1.2);
  if (!monte) return;
  // Le choc du départ.
  const o = ctx.createOscillator(), h = ctx.createGain();
  o.frequency.setValueAtTime(95, t);
  o.frequency.exponentialRampToValueAtTime(28, t + 1.3);
  h.gain.setValueAtTime(0.8, t);
  h.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
  o.connect(h).connect(sortie);
  o.start(t); o.stop(t + 1.9);
}
