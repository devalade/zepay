const ROW_BASE_PAD = 8,
  ROW_SLOT = 24,
  ROW_GAP = 4,
  ROW_BADGE_INSET = 8,
  ROW_ACTION_INSET = 6;
/** The exact trailing reservation: badge slot, action run and one gap. */
export function rowGutter(actionCount: number, hasBadge: boolean) {
  if (!actionCount && !hasBadge) return ROW_BASE_PAD;
  const actions = actionCount ? actionCount * ROW_SLOT + (actionCount - 1) * ROW_GAP : 0;
  const run = (hasBadge ? ROW_SLOT : 0) + actions + (hasBadge && actionCount ? ROW_GAP : 0);
  return (hasBadge ? ROW_BADGE_INSET : ROW_ACTION_INSET) + run + ROW_GAP;
}
