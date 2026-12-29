import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import type { CarStress } from '../stress';
import { stressStep } from '../stress';
import { useApp } from '../store';
import { useUi } from '../store-extra';
import { makeWord, WORDS } from './ForceArrows';

const N = 4;
const kind = (n: string) => n.replace(/ (lew|praw)[aye]$/, '');

/** Names and stresses of the most strained parts, next to them. */
export function StressWords({ s, index }: { s: CarStress; index: number }) {
  const words = useMemo(() => Array.from({ length: N }, makeWord), []);
  useEffect(() => () => words.forEach((w) => w.dispose()), [words]);
  useFrame(({ camera }) => {
    camera.layers.enable(WORDS);
    const t = useApp.getState().time;
    const focus = useUi.getState().focus;
    const k = t < 0 ? null : (stressStep(s, t) ?? s.steps);
    const on = k !== null && !((focus === 0 || focus === 1) && focus !== index);
    const list = on
      ? s.members
          .map((m) => ({ m, v: k === s.steps ? m.peak : m.series[k!] }))
          .filter((q) => q.v > 0.05 * q.m.limit)
          .sort((a, b) => b.v / b.m.limit - a.v / a.m.limit)
          // one of each kind: left and right would cover each other
          .filter((q, j, a) => a.findIndex((o) => kind(o.m.name) === kind(q.m.name)) === j)
          .slice(0, N)
      : [];
    words.forEach((w, j) => {
      const q = list[j];
      w.sprite.visible = !!q;
      if (!q) return;
      const p = s.frame.members[q.m.member].mid;
      w.sprite.position.set(p[0], p[1], p[2] + 0.05);
      // neighbours stand one above the other
      w.sprite.center.y = 0.5 - 1.1 * (j - (N - 1) / 2);
      w.set(`${q.m.name} ${q.v >= q.m.limit ? 'płynie' : `${Math.round(q.v)} MPa`}`);
    });
  });
  return (
    <>
      {words.map((w, j) => (
        <primitive key={j} object={w.sprite} />
      ))}
    </>
  );
}
