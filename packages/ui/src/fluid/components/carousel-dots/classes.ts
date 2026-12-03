import { cn } from '../../lib/utils';
import { fillTransform } from './clock';
export const rootClass = (className?: string) => cn('relative flex w-fit items-center', className);
export function dotClasses(radius: string | undefined) {
  const round = radius === 'sharp' ? 'rounded-none' : 'rounded-full';
  return {
    button: cn(
      'relative z-10 flex items-center p-1.5 outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)]',
      round,
    ),
    track: cn('relative block overflow-hidden', round),
    fill: cn('absolute inset-0', round),
  };
}
export const trackStyle = (current: boolean) => ({
  height: '6px',
  width: current ? '24px' : '6px',
  backgroundColor: 'color-mix(in oklab, var(--foreground), transparent 85%)',
});
export const fillStyle = (progress: number) => ({
  backgroundColor: 'color-mix(in oklab, var(--foreground), transparent 60%)',
  transform: fillTransform(progress),
});
