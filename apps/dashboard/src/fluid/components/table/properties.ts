/** The fill's current position in table coordinates, including its live fade. */
export interface HighlightFrame {
  readonly y: number;
  readonly height: number;
  readonly opacity: number;
}

/** The table root's property holding the consumer's frame listener. A
 * client-only callback, so it is a DOM property rather than an attribute. */
export const frameCallbackProperty = 'ffTableHighlightFrame';
export type HighlightListener = (box: HighlightFrame, element: HTMLElement) => void;
export type FrameElement = HTMLElement & {
  [frameCallbackProperty]?: HighlightListener;
};

/** The marker store's property: Foldkit sets it before patching the store's
 * children, and the runtime returns a carried marker to the store first. */
export const markerRenderProperty = 'ffTableMarkerRender';
