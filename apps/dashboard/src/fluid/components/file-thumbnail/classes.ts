import { cn } from '../../lib/utils';
import { shapeClass, type Radius } from '../shape';
export const thumbnailClass = (shape?: Radius, className?: string) =>
  cn(
    'relative shrink-0 overflow-hidden bg-accent outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10',
    shapeClass(shape),
    className,
  );
export const imageClass = 'absolute inset-0 w-full h-full object-cover';
export const loadingClass = 'absolute inset-0 flex items-center justify-center';
export const spinnerClass =
  'w-6 h-6 rounded-full border-2 border-border border-t-muted-foreground animate-spin';
export const fallbackClass =
  'absolute inset-0 flex items-center justify-center text-muted-foreground';
