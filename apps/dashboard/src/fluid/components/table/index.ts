import { Component, Mount, type View } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Effect, Schema } from 'effect';
import { mountTable } from './behaviour';
import { frameCallbackProperty, type HighlightListener } from './properties';
import * as tableStyle from './classes';
export { TABLE_HIGHLIGHT_EVENT } from './highlight-runtime';
export { refreshLayout } from './behaviour';
export type { HighlightFrame, HighlightListener } from './properties';

/** The table's positioned root. Its frame listener is a client-only
 * callback, so it is set as a DOM property. */
const TableSurface = Html.customElement({
  tag: 'ff-table-surface',
  properties: {
    [frameCallbackProperty]: Schema.declare(
      (value: unknown): value is HighlightListener | undefined =>
        value === undefined || typeof value === 'function',
    ),
  },
});
/** Holds the hover markers; the runtime shows a copy of the lit row's
 * marker in the carrier, leaving these nodes where the view put them. */
const MarkerStore = Html.customElement({ tag: 'ff-table-marker-store' });

/** The row and header highlights, selection fills and covered rules. */
export const RunTable = Mount.make('RunTable', { args: {} }, (root: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => mountTable(root, 'copy')),
    (dispose) => Effect.sync(dispose),
  ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

/** A row's decorative marker, which the runtime shows on the lit row. */
export interface TableHoverMarker<Msg> {
  readonly index: number;
  readonly content: View.Content<Msg>;
}

export interface TableProps<Msg = never> {
  /** Current animated fill and native table surface. Write to the DOM; do
   * not update the Model per frame. */
  readonly onHighlightFrame?: HighlightListener;
  /** Parent-owned selected body row indices. Adjacent rows share one fill. */
  readonly selectedIndices?: readonly number[];
  /** IDs of mirror hosts in this containing root, positioned in table
   * coordinates. */
  readonly selectionMirrors?: readonly string[];
  /** Change with rows opening or closing above a fill so it jumps with
   * their layout. */
  readonly snapKey?: string | number;
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  /** Suspend the independent header fill, for example during a column drag. */
  readonly hideHeadHighlight?: boolean;
  /** Header `hoverIndex` whose popup is open; it keeps a pressed fill. */
  readonly heldHeadIndex?: number | null;
  /** Default 36px rows, compact 28px. */
  readonly size?: 'default' | 'compact';
  /** `false` suspends the row highlight and releases any lit row. */
  readonly hover?: boolean;
  /** Attributes for the positioned root rather than the table. */
  readonly rootAttributes?: Readonly<Record<string, string | undefined>>;
  /** Additional classes for the positioned root or scroll viewport. */
  readonly rootClassName?: string;
  /** Markers for body rows by index, shown over the lit row (DataTable's
   * grip and selection box). */
  readonly hoverMarkers?: readonly TableHoverMarker<Msg>[];
}

/** A Fluid table. Returns the native `<table>`'s builder, so its attributes
 * and children chain on: `Table(h, props).attr('aria-label', 'Team')
 * .children(TableHeader(h).children(...), TableBody(h).children(...))`. The
 * positioned root around it owns the shared hover layer. */
export const Table = <Msg>(h: Html.H<Msg>, props: TableProps<Msg> = {}) =>
  h.table
    .attr('data-slot', 'table-element')
    .class(tableStyle.element())
    .forward((table) =>
      TableSurface(h)
        .attr('data-table-root', '')
        .class(tableStyle.root, props.rootClassName)
        .ffTableHighlightFrame(props.onHighlightFrame)
        .attrs({
          'data-size': props.size ?? 'default',
          'data-radius': props.radius ?? 'rounded',
          'data-selected-indices': (props.selectedIndices ?? []).join(','),
          'data-selection-mirrors': JSON.stringify(props.selectionMirrors ?? []),
          'data-snap-key':
            props.snapKey === undefined ? '' : `${typeof props.snapKey}:${props.snapKey}`,
          'data-hover': props.hover === false ? 'off' : 'on',
          'data-hide-head-highlight': String(!!props.hideHeadHighlight),
          'data-held-head-index': props.heldHeadIndex == null ? '' : String(props.heldHeadIndex),
          ...props.rootAttributes,
        })
        .onMount(RunTable({}))
        .children(
          table,
          MarkerStore(h)
            .attr('data-slot', 'table-markers')
            .class('hidden')
            .style({ display: 'none' })
            .attrs({ 'aria-hidden': 'true', inert: '' })
            .children(
              ...(props.hoverMarkers ?? []).map((marker) =>
                h.div
                  .key(String(marker.index))
                  .attr('data-table-hover-marker', String(marker.index))
                  .children(marker.content),
              ),
            ),
          h.div
            .attr('data-slot', 'table-marker-carrier')
            .class(tableStyle.markerCarrier)
            .attrs({ 'aria-hidden': 'true', inert: '' }),
        ),
    );

export const TableHeader = <Msg>(h: Html.H<Msg>) => h.thead;
export const TableBody = <Msg>(h: Html.H<Msg>) => h.tbody;

export interface TableRowProps {
  /** Omit on header rows. Indexed rows join the pointer and visible-focus
   * highlights. */
  readonly index?: number;
  /** Keep a header's divider when the first body row is selected. */
  readonly keepRule?: boolean;
}
export const TableRow = <Msg>(h: Html.H<Msg>, props: TableRowProps = {}) =>
  h.tr
    .attr('data-slot', 'table-row')
    .class(tableStyle.row())
    .attrs({
      'data-keep-rule': props.keepRule ? '' : undefined,
      'data-fluid-hover-index': props.index === undefined ? undefined : String(props.index),
    });

/** A header cell. Only actionable header cells, given a `hoverIndex`, join
 * the header's horizontal highlight. */
export const TableHead = <Msg>(h: Html.H<Msg>, props: { readonly hoverIndex?: number } = {}) =>
  h.th
    .attr('data-slot', 'table-head')
    .class(tableStyle.head())
    .attr('data-head-hover', props.hoverIndex === undefined ? undefined : String(props.hoverIndex));
export const TableCell = <Msg>(h: Html.H<Msg>) =>
  h.td.attr('data-slot', 'table-cell').class(tableStyle.cell());

export interface TableEmptyProps<Msg> {
  /** How many columns the message spans: the table's column count. */
  readonly columns: number;
  /** One short line saying what belongs here. */
  readonly title?: View.Input<Msg>;
  /** One line on how rows get here. */
  readonly description?: View.Input<Msg>;
  /** The control that creates the first row, such as a Button. */
  readonly action?: View.Input<Msg>;
  /** The height to hold, in body rows, so filling the table doesn't shift
   * what sits under it. Defaults to 3. */
  readonly rows?: number;
}
/** Rendered in place of the body rows when there are none. It has no
 * `index`, so it never joins the hover; its height follows the cell padding.
 * Extra content chains on as its children. */
export const TableEmpty = <Msg>(h: Html.H<Msg>, props: TableEmptyProps<Msg>) =>
  h.div
    .attr('data-slot', 'table-empty-content')
    .class(tableStyle.empty)
    .style({ '--table-empty-rows': String(props.rows ?? 3) })
    .children(
      props.title === undefined
        ? null
        : h.span
            .attr('data-slot', 'table-empty-title')
            .class(tableStyle.emptyTitle)
            .children(props.title),
      props.description === undefined
        ? null
        : h.span
            .attr('data-slot', 'table-empty-description')
            .class(tableStyle.emptyDescription)
            .children(props.description),
    )
    .forward((empty) =>
      h.tr.attr('data-slot', 'table-empty').children(
        h.td
          .attr('data-slot', 'table-empty-cell')
          .class(tableStyle.emptyCell)
          .attr('colspan', String(props.columns))
          .children(
            empty.children(
              props.action === undefined
                ? null
                : h.div
                    .attr('data-slot', 'table-empty-action')
                    .class(tableStyle.emptyAction)
                    .children(props.action),
            ),
          ),
      ),
    );
