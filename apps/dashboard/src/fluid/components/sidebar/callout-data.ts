/** The footer pile's cards (upstream's CALLOUT_STACK), each keeping its own
 * step of the brand-blue ladder when promoted. */
export const CALLOUT_STACK = [
  {
    id: 'sidebar',
    icon: 'panel-left',
    title: 'Sidebar is here',
    desc: 'New in Fluid Functionalism',
  },
  { id: 'stars', icon: 'star', title: '500 stars', desc: 'Find the hidden mosaic' },
  { id: 'motion', icon: 'play', title: 'Motion guidelines', desc: 'Three spring tiers, one page' },
] as const;
const MESH_STEPS = [1, 0.4, 0.66] as const;
const TILE_TINTS = [
  'bg-[#6B97FF]/25 [&_svg]:text-[#6B97FF]',
  'bg-[#6B97FF]/[0.08] [&_svg]:text-[#6B97FF]',
  'bg-[#6B97FF]/15 [&_svg]:text-[#6B97FF]',
] as const;
/** Scales every opacity stop in the brand mesh, so one asset yields the ladder. */
export const meshAt = (src: string, k: number) =>
  src.replace(
    /(stop-opacity='|fill-opacity=')([0-9.]+)/g,
    (_, prefix: string, value: string) => `${prefix}${Math.round(Number(value) * k * 1000) / 1000}`,
  );
/** The pile's cards, minus the dismissed ones, ready for calloutStack. */
export function stackCards<P>(
  banner: string,
  dismissed: readonly string[],
  onDismiss: (id: string) => P,
) {
  return CALLOUT_STACK.filter((card) => !dismissed.includes(card.id)).map((card) => {
    const step = CALLOUT_STACK.findIndex((entry) => entry.id === card.id);
    return {
      key: card.id,
      title: card.title,
      description: card.desc,
      media: card.icon,
      mediaClass: TILE_TINTS[step] ?? TILE_TINTS[2],
      image: meshAt(banner, MESH_STEPS[step] ?? 0.4),
      label: `${card.title} — ${card.desc}`,
      href: '/docs/sidebar',
      onDismiss: onDismiss(card.id),
    };
  });
}
