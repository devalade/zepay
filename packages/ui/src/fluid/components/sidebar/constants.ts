export const SIDEBAR_WIDTH = '16rem';
export const SIDEBAR_WIDTH_MOBILE = '18rem';
/** Bare-key toggles: "[" for a left sidebar, "]" for a right one. */
export const SIDEBAR_KEYBOARD_SHORTCUT = '[';
export const SIDEBAR_KEYBOARD_SHORTCUT_RIGHT = ']';
/** Drag-resize clamp (px), and how far past the minimum a drag collapses. */
export const SIDEBAR_MIN_WIDTH = 160;
export const SIDEBAR_MAX_WIDTH = 360;
export const SIDEBAR_COLLAPSE_SLOP = 56;

export type Side = 'left' | 'right';
export type Variant = 'sidebar' | 'floating' | 'inset';
export type Collapsible = 'offcanvas' | 'none';
export type Peek = 'hover' | 'click' | 'none';
