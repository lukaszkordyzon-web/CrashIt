import { PED_COLOR } from '../colors';
import { B, headOf, N, type PedRun } from '../pedestrian';

const LIMBS: Array<[number[], number]> = [
  [[B.hipL, B.knL, B.anL, B.toL], 0.055],
  [[B.hipR, B.knR, B.anR, B.toR], 0.055],
  [[B.shL, B.elL, B.haL], 0.04],
  [[B.shR, B.elR, B.haR], 0.04],
];

/** A person seen from above, as they stand, walk or lie; from afar a dot with the number. */
export function Person({ run, t, label, sx, sy, k }: { run: PedRun; t: number; label: number; sx: (x: number) => number; sy: (y: number) => number; k: number }) {
  const P = run.at(t, new Float32Array(3 * N));
  const x = (i: number) => sx(P[3 * i]);
  const y = (i: number) => sy(P[3 * i + 1]);
  const line = (ids: number[]) => ids.map((i, n) => `${n ? 'L' : 'M'}${x(i).toFixed(1)},${y(i).toFixed(1)}`).join('');
  const w = (r: number) => Math.max(1.5, 2 * r * run.height * k);
  const [cx, cy] = [x(B.waist), y(B.waist)];
  return (
    <g data-testid={`person${label - 1}`} strokeLinecap="round" strokeLinejoin="round" fill="none">
      {run.hit && t >= run.hit.t && <path d={`M${sx(run.hit.at.x)},${sy(run.hit.at.y)}L${cx},${cy}`} stroke={PED_COLOR} strokeWidth={1.5} strokeDasharray="4 4" opacity={0.8} />}
      {k * run.height < 22 && <circle cx={cx} cy={cy} r={8} fill={PED_COLOR} stroke="#fff" strokeWidth={2} />}
      {k * run.height >= 22 && (
        <>
          {LIMBS.map(([ids, r], n) => (
            <path key={n} d={line(ids)} stroke={n < 2 ? '#2b3240' : PED_COLOR} strokeWidth={w(r)} />
          ))}
          <path d={line([B.sacr, B.waist, B.chest])} stroke={PED_COLOR} strokeWidth={w(0.085)} />
          <path d={line([B.shL, B.neck, B.shR])} stroke={PED_COLOR} strokeWidth={w(0.05)} />
          <circle cx={x(B.head)} cy={y(B.head)} r={Math.max(2, 0.055 * headOf(run.spec.kind) * run.height * k)} fill="#e7c3a8" stroke="#2b3240" strokeWidth={1} />
        </>
      )}
      <text x={cx} y={k * run.height < 22 ? cy + 4 : cy - 0.55 * run.height * k - 6} textAnchor="middle" className={k * run.height < 22 ? 'handle-label' : 'sk-label'} fill={k * run.height < 22 ? '#fff' : PED_COLOR}>
        {label}
      </text>
    </g>
  );
}
