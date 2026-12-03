import * as chipStyle from './classes';
import type { Html } from '@effect/ui/html';
import type { View } from '@effect/ui';
import type { Scope } from 'effect';
import { domMount } from '../dom-mount';
import { Icon } from '../icons';
import { Tooltip } from '../tooltip';
import type { Appearance } from './types';
import { mountFilterVisuals } from './visuals';

const RunFilterVisuals = domMount('RunFilterVisuals', mountFilterVisuals);

export function FilterSegment<Msg>(
  h: Html.H<Msg>,
  props: { label: string; text: string; onPress: Msg },
) {
  return h.button
    .attr('data-slot', 'data-table-filter-segment')
    .class(chipStyle.segment)
    .attrs({ type: 'button', 'aria-label': props.label })
    .on('click', props.onPress)
    .children(props.text);
}

export interface FilterChipProps<Msg> extends Appearance {
  readonly key: string;
  readonly label: string;
  readonly controls: View.Input<Msg, Scope.Scope>;
  readonly onRemove: Msg;
  readonly icons?: string;
}
export function FilterChip<Msg>(h: Html.H<Msg>, props: FilterChipProps<Msg>) {
  return h.div
    .key(props.key)
    .attr('data-slot', 'data-table-filter')
    .class(chipStyle.chip(props))
    .attrs({ 'data-size': props.size, 'data-radius': props.radius })
    .onMount(RunFilterVisuals({}))
    .children(
      h.span
        .attr('data-slot', 'data-table-filter-content')
        .class(chipStyle.content)
        .children(
          h.span.class(chipStyle.label(props.size)).children(props.label),
          props.controls,
          Tooltip(h, {
            key: 'filter-remove-' + props.key,
            props: { content: 'Remove filter', radius: props.radius },
            trigger: (element) =>
              element
                .attrs({
                  type: 'button',
                  'data-slot': 'data-table-filter-segment',
                  'aria-label': `Remove the ${props.label} filter`,
                })
                .class(chipStyle.remove(props.size))
                .on('click', props.onRemove)
                .children(Icon<Msg>('x', props.icons)),
          }),
        ),
    );
}
export interface FilterChipsProps<Msg> extends Appearance {
  readonly chips: View.Input<Msg, Scope.Scope>;
  readonly actions?: View.Input<Msg, Scope.Scope>;
  readonly hidden?: boolean;
}
export function FilterChips<Msg>(h: Html.H<Msg>, props: FilterChipsProps<Msg>) {
  return h.div
    .attr('data-slot', 'data-table-filter-chips')
    .class(chipStyle.chips)
    .attrs({
      'data-size': props.size,
      'data-radius': props.radius,
      hidden: props.hidden ? '' : undefined,
    })
    .children(props.chips, props.actions ?? null);
}
