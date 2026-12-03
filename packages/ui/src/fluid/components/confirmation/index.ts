import type { Html } from '@effect/ui/html';
import { Banner, BannerAction, type BannerProps } from '../banner';
import { Icon } from '../icons';
import { answerClass } from './classes';

/** Fluid Functionalism f801409: a question in a Banner, with a parent-owned answer. */
export type ConfirmationState = 'requested' | 'approved' | 'denied';
export interface ConfirmationProps<Msg> extends Omit<
  BannerProps,
  'role' | 'titleId' | 'descriptionId' | 'open'
> {
  readonly key?: string;
  readonly open?: boolean;
  readonly state?: ConfirmationState;
  readonly approveLabel?: string;
  readonly denyLabel?: string;
  readonly approvedLabel?: string;
  readonly deniedLabel?: string;
  readonly onApprove: Msg;
  readonly onDeny: Msg;
  readonly onRequestClose?: Msg;
}

export function Confirmation<Msg>(h: Html.H<Msg>, props: ConfirmationProps<Msg>) {
  const {
    key,
    state = 'requested',
    approveLabel,
    denyLabel,
    approvedLabel,
    deniedLabel,
    onApprove,
    onDeny,
    onRequestClose,
    open = true,
    ...banner
  } = props;
  return Banner(h, {
    key,
    props: {
      ...banner,
      open,
      role: 'group',
      titleId: `${props.id}-title`,
      descriptionId: `${props.id}-description`,
    },
    onEmit: { RequestedClose: () => onRequestClose, Hidden: () => undefined },
    slots: {
      actions:
        state === 'requested'
          ? [
              BannerAction(h, {
                children: approveLabel ?? 'Approve',
                variant: 'primary',
                radius: props.radius,
                onPress: onApprove,
              }),
              BannerAction(h, {
                children: denyLabel ?? 'Deny',
                variant: 'ghost',
                radius: props.radius,
                onPress: onDeny,
              }),
            ]
          : [
              // f801409 declares an entry spring, but Banner's AnimatePresence
              // initial={false} suppresses it. Match the observed immediate answer.
              h.span
                .key(state)
                .class(answerClass(props.size))
                .attr('role', 'status')
                .children(
                  Icon<Msg>(state === 'approved' ? 'check' : 'x', props.icons).attrs({
                    width: '14',
                    height: '14',
                  }),
                  state === 'approved' ? (approvedLabel ?? 'Approved') : (deniedLabel ?? 'Denied'),
                ),
            ],
    },
  });
}
