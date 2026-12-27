import type { Scenario, SimOutcome } from '@crashit/physics-core';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useApp } from '../store';

/**
 * Glass crumbs and plastic fragments thrown out at the contact: an illustration of the impact (deterministic, no
 * influence on the calculation, not evidence).
 */
export function Debris({ sc, out }: { sc: Scenario; out: SimOutcome }) {
  const glass = useRef<THREE.InstancedMesh>(null);
  const plastic = useRef<THREE.InstancedMesh>(null);
  const set = useMemo(() => {
    const E = out.energy[0] + out.energy[1];
    // fragments grow with the energy, slower beyond ≈ 60 kJ
    const k = Math.min(1, E / 60_000) * Math.min(3, Math.max(1, Math.sqrt(E / 60_000)));
    const [ng, np] = [Math.round(340 * k), Math.round(46 * k)];
    let s = 71;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const v = [0, 1].map((i) => ({ x: (out.impact.pre[i].vx + out.impact.post[i].vx) / 2, y: (out.impact.pre[i].vy + out.impact.post[i].vy) / 2 }));
    return Array.from({ length: ng + np }, (_, q) => {
      const g = q < ng;
      const w = v[r() < 0.5 ? 0 : 1];
      const f = 0.25 + 0.75 * r();
      const a = r() * 2 * Math.PI;
      const sp = (g ? 2.6 : 3.4) * Math.sqrt(r());
      return {
        g,
        x: out.contactPoint.x + (r() - 0.5) * 1.1,
        y: out.contactPoint.y + (r() - 0.5) * 1.1,
        z: 0.35 + 0.6 * r(),
        vx: w.x * f + sp * Math.cos(a),
        vy: w.y * f + sp * Math.sin(a),
        vz: 0.6 + 2.6 * r(),
        t0: 0.02 + 0.06 * r(),
        spin: [r() * 9, r() * 9, r() * 6.3] as const,
        size: g ? 0.004 + 0.007 * r() : 0.02 + (E > 300_000 ? 0.16 : 0.07) * r() ** 2,
        flat: 0.3 + 0.7 * r(),
      };
    });
  }, [out]);
  const ng = set.filter((d) => d.g).length;
  const colors = useMemo(() => ['#0f1012', '#17181b', '#d8dde2', '#701015', '#24272b'].map((c) => new THREE.Color(c)), []);
  useFrame(() => {
    const t = useApp.getState().time;
    const M = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    let a = 0;
    let b = 0;
    for (const d of set) {
      const u = t - d.t0;
      const mesh = d.g ? glass.current : plastic.current;
      if (!mesh) continue;
      const i = d.g ? a++ : b++;
      if (u <= 0) {
        mesh.setMatrixAt(i, M.makeScale(0, 0, 0));
        continue;
      }
      // flight, then sliding on the road with friction
      const tf = (d.vz + Math.sqrt(d.vz * d.vz + 2 * 9.81 * d.z)) / 9.81;
      const w = Math.hypot(d.vx, d.vy) || 1;
      const slide = Math.max(0, u - tf);
      const w0 = w * 0.55;
      const ts = Math.min(slide, w0 / (0.6 * 9.81));
      const s = w * Math.min(u, tf) + w0 * ts - 0.5 * 0.6 * 9.81 * ts * ts;
      const z = u < tf ? d.z + d.vz * u - 4.905 * u * u : 0;
      const spin = Math.min(u, tf + ts);
      const rest = u >= tf ? 0 : 1;
      e.set(d.spin[0] * spin * rest, d.spin[1] * spin * rest, d.spin[2] + spin * 3);
      M.compose(new THREE.Vector3(d.x + (d.vx / w) * s, d.y + (d.vy / w) * s, Math.max(z, 0) + 0.008 + 0.2 * d.size), q.setFromEuler(e), new THREE.Vector3(d.size, d.size * d.flat, d.size * (d.g ? 0.8 : 0.22)));
      mesh.setMatrixAt(i, M);
    }
    for (const m of [glass.current, plastic.current]) if (m) m.instanceMatrix.needsUpdate = true;
  });
  void sc;
  if (!set.length) return null;
  return (
    <>
      <instancedMesh ref={glass} args={[undefined, undefined, Math.max(1, ng)]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshPhysicalMaterial color="#cfe6e2" roughness={0.05} metalness={0} transparent opacity={0.75} envMapIntensity={1.6} />
      </instancedMesh>
      <instancedMesh
        ref={(m: THREE.InstancedMesh | null) => {
          plastic.current = m;
          if (m) for (let i = 0; i < m.count; i++) m.setColorAt(i, colors[(i * 7) % colors.length]);
        }}
        args={[undefined, undefined, Math.max(1, set.length - ng)]}
        frustumCulled={false}
        castShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.45} />
      </instancedMesh>
    </>
  );
}
