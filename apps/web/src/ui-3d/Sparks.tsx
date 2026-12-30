import type { Scenario, SimOutcome } from '@crashit/physics-core';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useApp } from '../store';
import { hangingPart } from '../loose';
import { objectHits, posesAt, rollAt } from '../playback';

interface Spark {
  t0: number;
  life: number;
  p: [number, number, number];
  v: [number, number, number];
}

/** Sparks of metal scraping on metal and on the kerb: an illustration, a function of the replay time only. */
export function Sparks({ sc, out }: { sc: Scenario; out: SimOutcome }) {
  const sparks = useMemo(() => {
    let s = 97;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const list: Spark[] = [];
    const burst = (n: number, at: { x: number; y: number }, z: number, along: { x: number; y: number }, t: () => number, speed: number) => {
      for (let k = 0; k < n; k++) {
        const a = r() * 2 * Math.PI;
        const q = speed * (0.25 + 0.75 * r());
        list.push({
          t0: t(),
          life: 0.12 + 0.45 * r() ** 2,
          p: [at.x + 0.7 * (r() - 0.5), at.y + 0.7 * (r() - 0.5), z + 0.35 * r()],
          v: [along.x * (0.3 + 0.7 * r()) + q * Math.cos(a), along.y * (0.3 + 0.7 * r()) + q * Math.sin(a), 0.5 + 3 * r()],
        });
      }
    };
    if (out.status !== 'NO_CONTACT') {
      const d = out.detail?.duration ?? 0.1;
      const E = out.energy[0] + out.energy[1];
      const v = [0, 1].map((i) => out.impact.post[i]);
      for (const i of [0, 1]) burst(Math.round(Math.min(170, E / 1500)), out.contactPoint, 0.4, { x: v[i].vx, y: v[i].vy }, () => 0.004 + d * r(), 4);
    }
    // the cars meet again
    out.post?.secondary.forEach((q) => {
      if (!q.duration || q.energy < 2000) return;
      const at = posesAt(sc, out, q.t);
      const next = posesAt(sc, out, q.t + 0.05);
      for (const i of [0, 1]) burst(Math.round(Math.min(120, q.energy / 700)), q.point, 0.4, { x: (next[i].x - at[i].x) / 0.05, y: (next[i].y - at[i].y) / 0.05 }, () => q.t + 0.004 + Math.min(0.12, q.duration!) * r(), 3);
    });
    // steel, concrete and wood by the road
    for (const d of out.dents ?? []) {
      if (d.energy < 2000) continue;
      const at = posesAt(sc, out, d.t)[d.vehicle];
      const next = posesAt(sc, out, d.t + 0.05)[d.vehicle];
      const ev = objectHits(out).find((e) => e.vehicle === d.vehicle && e.obstacle === d.obstacle);
      if (ev && sc.obstacles?.[d.obstacle]?.kind !== 'tree') burst(Math.round(Math.min(120, d.energy / 700)), ev.point, 0.4, { x: (next.x - at.x) / 0.05, y: (next.y - at.y) / 0.05 }, () => d.t + 0.004 + Math.min(0.12, d.duration) * r(), 3);
    }
    // the roof on the road
    for (const h of out.post?.roofHits ?? []) {
      const at = posesAt(sc, out, h.t)[h.vehicle];
      const next = posesAt(sc, out, h.t + 0.05)[h.vehicle];
      burst(Math.round(Math.min(90, 15 + h.energy / 300)), at, 0.05, { x: (next.x - at.x) / 0.05, y: (next.y - at.y) / 0.05 }, () => h.t + 0.3 * r() ** 2, 2);
    }
    for (const b of out.wheelBreaks ?? []) {
      const at = posesAt(sc, out, b.t)[b.vehicle];
      const next = posesAt(sc, out, b.t + 0.05)[b.vehicle];
      burst(b.damage.state === 'broken' ? 90 : 25, b.point, 0.08, { x: (next.x - at.x) / 0.05, y: (next.y - at.y) / 0.05 }, () => b.t + 0.25 * r() ** 2, 2.2);
    }
    // a silencer dragged along the road
    for (const i of [0, 1]) {
      const part = hangingPart(sc, out, i);
      const end = out.post?.trajectory?.at(-1)?.t ?? 0;
      for (let t = part ? part.t0 + 0.2 : Infinity, n = 0; t < end && n < 160; t += 0.03) {
        const [a, b] = [posesAt(sc, out, t)[i], posesAt(sc, out, t + 0.03)[i]];
        const v = { x: (b.x - a.x) / 0.03, y: (b.y - a.y) / 0.03 };
        if (Math.hypot(v.x, v.y) < 3 || Math.abs(rollAt(out, t, i)) > 0.6) continue;
        const [x, y] = [part!.c[0] - 0.2, part!.c[1]];
        const [c, s2] = [Math.cos(a.psi), Math.sin(a.psi)];
        list.push({ t0: t, life: 0.1 + 0.25 * r(), p: [a.x + c * x - s2 * y, a.y + s2 * x + c * y, 0.02], v: [v.x * (0.4 + 0.4 * r()) + r() - 0.5, v.y * (0.4 + 0.4 * r()) + r() - 0.5, 0.4 + 1.6 * r()] });
        n++;
      }
    }
    return list;
  }, [sc, out]);
  const { geom, mat } = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * sparks.length), 3));
    // the head of a spark is white-hot, the tail dies away
    const c = new Float32Array(6 * sparks.length);
    sparks.forEach((_, k) => c.set([9, 5.2, 1.9, 1.6, 0.35, 0.05], 6 * k));
    geom.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return { geom, mat: new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }) };
  }, [sparks]);
  useEffect(() => () => (geom.dispose(), mat.dispose()), [geom, mat]);
  useFrame(() => {
    const t = useApp.getState().time;
    const a = geom.attributes.position.array as Float32Array;
    sparks.forEach((q, k) => {
      const u = t - q.t0;
      const live = u > 0 && u < q.life;
      const at = (w: number, o: number) => {
        const f = 1 - 0.9 * w; // air drag
        a[o] = q.p[0] + q.v[0] * w * f;
        a[o + 1] = q.p[1] + q.v[1] * w * f;
        a[o + 2] = Math.max(0.01, q.p[2] + q.v[2] * w - 4.9 * w * w);
      };
      at(live ? u : 0, 6 * k);
      at(live ? Math.max(0, u - 0.035) : 0, 6 * k + 3);
    });
    geom.attributes.position.needsUpdate = true;
  });
  return <lineSegments geometry={geom} material={mat} frustumCulled={false} renderOrder={6} />;
}
