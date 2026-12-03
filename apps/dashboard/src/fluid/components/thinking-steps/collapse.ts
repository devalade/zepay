import { animate, type AnimationPlaybackControls } from 'motion';

/** Springs the panel's height; hides it only after the close settles, keeping aria-controls valid. */
export function mountThinkingPanel(element: HTMLElement): () => void {
  const panel = element,
    clip = panel.firstElementChild,
    inner = clip?.firstElementChild;
  if (!(clip instanceof HTMLElement) || !(inner instanceof HTMLElement)) return () => {};
  let initialized = false,
    open = false,
    height = 0,
    target = -1,
    generation = 0,
    motion: AnimationPlaybackControls | undefined;
  const sync = () => {
    const next = panel.dataset.open === 'true';
    if (next) panel.hidden = false;
    const nextTarget = next ? inner.offsetHeight : 0;
    if (initialized && next === open && nextTarget === target) return;
    const version = ++generation;
    motion?.stop();
    open = next;
    target = nextTarget;
    const paint = (value: number) => {
      height = value;
      clip.style.height = `${value}px`;
    };
    if (!initialized) {
      paint(target);
      panel.hidden = !open;
      initialized = true;
      return;
    }
    motion = animate(height, target, {
      type: 'spring',
      duration: 0.16,
      bounce: 0,
      onUpdate: paint,
      onComplete: () => {
        if (version === generation) panel.hidden = !open;
      },
    });
  };
  const resize = new ResizeObserver(() => {
    if (inner.offsetHeight > 0) sync();
  });
  resize.observe(inner);
  const observer = new MutationObserver(sync);
  observer.observe(panel, { attributes: true, attributeFilter: ['data-open'] });
  sync();
  return () => {
    ++generation;
    observer.disconnect();
    resize.disconnect();
    motion?.stop();
  };
}
