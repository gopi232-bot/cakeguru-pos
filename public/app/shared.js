// Labels and lines several screens draw the same way.
import { STATUS_LABEL, esc, money, round2 } from './basics.js';
import { cakePhotos, fmtQty } from './item-pickers.js';

export const badge = status => `<span class="badge ${status}">${STATUS_LABEL[status] || status}</span>`;
export const balanceOf = o => round2(o.total - o.paid);
export const payBadge = o => {
  const bal = balanceOf(o);
  if (o.status === 'cancelled') return '';
  if (bal <= 0.009) return '<span class="badge paid">Paid</span>';
  return `<span class="badge due">Due ${money(bal)}</span>`;
};
// "Chocolate" when every entry matches, else "Chocolate / Vanilla / Chocolate" (bottom first).
export const sameOrList = picks => {
  const names = (picks || []).map(p => p?.name).filter(Boolean);
  return names.length && names.every(n => n === names[0]) ? names[0] : names.join(' / ');
};
export const tierLabel = (i, n) => (n === 1 ? 'Cake' : i === 0 ? 'Tier 1 (bottom)' : i === n - 1 ? `Tier ${i + 1} (top)` : `Tier ${i + 1}`);
export const isCake = i => i.details?.kind === 'cake';
export const isAddon = i => i.details?.kind === 'cake_addon';
// R78: the green, red or yellow dot for Veg, Non-veg or Eggless.
export const foodDot = p =>
  p.food_type ? `<span class="ft-dot ft-${p.food_type.toLowerCase().replace(/[^a-z]/g, '')}" title="${esc(p.food_type)}"></span> ` : '';
// R78: a line with its add-ons, for documents that print only one name.
export const itemLabel = i =>
  i.details?.kind === 'choice' && i.details.addons?.length ? `${i.name} + ${i.details.addons.map(x => x.name).join(', ')}` : i.name;
export const bundleText = d => d.groups.flatMap(g => g.items.map(i => `${i.qty}× ${i.name}`)).join(', ');
// One-line summary for the cart and lists.
export function cakeSummary(d) {
  if (d.kind === 'bundle') return [bundleText(d), d.notes].filter(Boolean).join(' · ');
  if (d.kind === 'choice') return d.addons?.length ? `+ ${d.addons.map(a => a.name).join(', ')}` : '';
  if (d.version === 3)
    return [
      d.flavours.map(f => f.name).join(' + '),
      d.cake_type,
      d.message && `“${d.message}”`,
      cakePhotos(d).length && `📷 ${cakePhotos(d).length}`,
      d.voice_notes?.length && `🎤 ${d.voice_notes.length}`,
    ]
      .filter(Boolean)
      .join(' · ');
  if (d.version !== 2) return [d.flavor, d.frosting, d.inscription && `“${d.inscription}”`].filter(Boolean).join(' · ');
  return [
    sameOrList(d.tiers.flatMap(t => t.layers)),
    sameOrList(d.tiers.map(t => t.frosting)),
    d.inscription && `“${d.inscription}”`,
    d.photos?.length && `📷 ${d.photos.length}`,
    d.voice_notes?.length && `🎤 ${d.voice_notes.length}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
// "1:05" from seconds.
export const fmtSecs = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
// Players for a cake's voice notes (order detail and production).
export const voicePlayers = d =>
  d?.voice_notes?.length
    ? `<div class="voice-list">${d.voice_notes
        .map(
          (v, i) => `<div class="voice-note"><span class="small">🎤 ${i + 1}${v.secs ? ` · ${fmtSecs(v.secs)}` : ''}</span>
  <audio controls preload="none" src="${esc(v.url)}"></audio></div>`,
        )
        .join('')}</div>`
    : '';
export function cakeSpecLines(d, who = 'staff') {
  if (!d) return [];
  if (d.kind === 'bundle') return d.groups.map(g => [g.name, g.items.map(i => `${i.qty}× ${i.name}`).join(', ')]).concat(d.notes ? [['Notes', d.notes]] : []);
  if (d.kind === 'choice') return d.addons?.length ? [['Add-ons', d.addons.map(a => a.name).join(', ')]] : [];
  const out = [];
  if (d.version === 3) {
    d.flavours.forEach((f, i) => out.push([d.flavours.length > 1 ? `Flavour ${i + 1}` : 'Flavour', `${f.name} × ${fmtQty(f.qty)} ${f.uom}`]));
    out.push(['Cake type', d.cake_type]);
    if (d.message) out.push(['Message on cake', `“${d.message}”`]);
    if (d.guest_note && who !== 'kitchen') out.push(['Guest instructions', d.guest_note]);
    if (d.chef_note && who !== 'guest') out.push(['Chef instructions', d.chef_note]);
    const pics = cakePhotos(d).length;
    if (pics && who !== 'guest') out.push(['Design', `${pics} image${pics > 1 ? 's' : ''}${d.album?.length ? ` (${d.album.length} from the album)` : ''}`]);
    if (d.voice_notes?.length && who !== 'guest') out.push(['Voice instructions', `${d.voice_notes.length} recorded (play in the app)`]);
    return out;
  }
  if (d.version === 2) {
    d.tiers.forEach((t, i) => {
      const parts = [
        `${t.size} · ${t.layers.length} layers${t.servings ? ` · serves ${t.servings}` : ''}`,
        `Sponge ${sameOrList(t.layers)}`,
        t.fillings.length ? `Filling ${sameOrList(t.fillings)}` : '',
        `Frosting ${t.frosting?.name || '—'}`,
        t.decorations?.length ? `Deco ${t.decorations.map(x => x.name).join(', ')}` : '',
      ];
      out.push([tierLabel(i, d.tiers.length), parts.filter(Boolean).join(' · ')]);
    });
    if (d.decorations?.length) out.push(['Decorations', d.decorations.map(x => x.name).join(', ')]);
    if (d.inscription) out.push(['Inscription', `“${d.inscription}”${d.inscription_color ? ` in ${d.inscription_color}` : ''}`]);
    if (d.notes) out.push(['Decorator notes', d.notes]);
    if (d.photos?.length) out.push(['Photos', `${d.photos.length} attached`]);
    if (d.voice_notes?.length) out.push(['Voice notes', `${d.voice_notes.length} recorded (play in the app)`]);
    return out;
  }
  if (d.size) out.push(['Size', `${d.size}${d.servings ? ` · serves ${d.servings}` : ''}`]);
  if (d.flavor) out.push(['Sponge', d.flavor]);
  if (d.filling) out.push(['Filling', d.filling]);
  if (d.frosting) out.push(['Frosting', d.frosting]);
  if (d.decorations?.length) out.push(['Decorations', d.decorations.join(', ')]);
  if (d.inscription) out.push(['Inscription', `“${d.inscription}”${d.inscription_color ? ` in ${d.inscription_color}` : ''}`]);
  if (d.notes) out.push(['Decorator notes', d.notes]);
  return out;
}
