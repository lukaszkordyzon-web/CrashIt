import type { SimOutcome } from '@crashit/physics-core';

/** The picture goes on for a moment after the cars have stopped: the bodies settle on their springs. */
export const SETTLE_T = 1.2;
/** A hard impact is shown at least this long: parts thrown off are still tumbling when the cars already stand. */
const PARTS_T = 3.6;
/** When nothing more happens to the cars [s after the impact]. */
export const carsEnd = (o: SimOutcome) => {
  const tr = o.post?.trajectory;
  return tr && tr.length ? Math.max(tr[tr.length - 1].t + SETTLE_T, o.energy[0] + o.energy[1] > 60e3 ? PARTS_T : 0) : 0;
};
