import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { contactIndex, partLoads, wheelLoads } from '../forces';
import { getActive, useActive, useApp } from '../store';
import { useUi } from '../store-extra';

const N = 6;
/** Longest arrow of the contact forces (the peak on any part) [m]; tyre forces: 4 kN = 1 m. */
const LONGEST = 1.4;
const K_TYRE = 1 / 4000;
const shaft = new THREE.CylinderGeometry(0.022, 0.022, 1, 10).translate(0, 0.5, 0);
const head = new THREE.ConeGeometry(0.065, 0.16, 14).translate(0, -0.08, 0);
const ink = new THREE.MeshBasicMaterial({ color: '#ff3b30', depthTest: false, transparent: true, opacity: 0.95 });
const UP = new THREE.Vector3(0, 1, 0);

/** Layer of the lettering. */
export const WORDS = 1;

/** A word on a dark plate, facing the camera; redrawn when the text changes. */
export function makeWord() {
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 64;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.38, 0.38 / 16, 1);
  // seen by the camera only, not mirrored in the floor of the studio
  sprite.layers.set(WORDS);
  sprite.center.set(-0.015, 0.5);
  sprite.renderOrder = 11;
  let now = '';
  return {
    sprite,
    set(text: string) {
      if (text === now) return;
      now = text;
      const g = cv.getContext('2d')!;
      g.clearRect(0, 0, 1024, 64);
      g.font = '600 34px system-ui, sans-serif';
      g.fillStyle = 'rgba(23,24,26,0.88)';
      g.beginPath();
      g.roundRect(0, 4, Math.min(1024, g.measureText(text).width + 32), 56, 14);
      g.fill();
      g.fillStyle = '#fff';
      g.textBaseline = 'middle';
      g.fillText(text, 16, 34);
      tex.needsUpdate = true;
    },
    dispose() {
      tex.dispose();
      mat.dispose();
    },
  };
}

/** Live forces drawn on the structure: on the most loaded parts while the cars press on each other, on the tyres otherwise. */
export function ForceArrows({ index }: { index: number }) {
  const active = useActive();
  const loads = useMemo(() => (active ? partLoads(active.scenario, active.outcome, index) : []), [active, index]);
  const arrows = useRef<Array<THREE.Group | null>>([]);
  const words = useMemo(() => Array.from({ length: N }, makeWord), []);
  useEffect(() => () => words.forEach((w) => w.dispose()), [words]);
  const dir = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    camera.layers.enable(WORDS);
    const act = getActive();
    const t = useApp.getState().time;
    /** Arrow from (x, y, z) with its tip `len` further along (dx, dy). */
    const show = (j: number, x: number, y: number, z: number, dx: number, dy: number, len: number, text: string) => {
      const g = arrows.current[j];
      if (!g) return;
      g.visible = len > 0.04;
      if (!g.visible) return;
      g.position.set(x, y, z);
      g.quaternion.setFromUnitVectors(UP, dir.set(dx, dy, 0).normalize());
      g.children[0].scale.set(1, Math.max(0.01, len - 0.12), 1);
      g.children[1].position.y = len;
      words[j].set(text);
    };
    let used = 0;
    // with one car chosen, the arrows of the other one would only cover it
    const focus = useUi.getState().focus;
    if (act && !((focus === 0 || focus === 1) && focus !== index)) {
      const k = contactIndex(act.outcome, t);
      if (k !== null) {
        // the force pushes into the car: the arrow ends on the part
        loads
          .map((p) => ({ p, f: p.series[k] }))
          .sort((a, b) => b.f - a.f)
          .slice(0, N)
          .forEach(({ p, f }, rank) => {
            // neighbouring parts: their words stand one above the other
            words[used].sprite.center.y = 0.5 - 1.1 * rank;
            const len = (LONGEST * f) / loads[0].peak;
            show(used++, p.x + p.nx * len, p.y + p.ny * len, 0.55, -p.nx, -p.ny, len, `${p.name.split(': ')[1]} ${(f / 1000).toFixed(0)} kN`);
          });
      } else {
        const v = act.scenario.vehicles[index];
        wheelLoads(act.scenario, act.outcome, t, index)?.forEach((w, j) => {
          words[used].sprite.center.y = 0.5;
          const f = Math.hypot(w.fx, w.fy);
          show(used++, j < 2 ? v.lf : -v.lr, (j % 2 ? -1 : 1) * (v.track / 2), 0.05, w.fx, w.fy, Math.min(2, f * K_TYRE), `${(f / 1000).toFixed(1).replace('.', ',')} kN`);
        });
      }
    }
    for (let j = used; j < N; j++) show(j, 0, 0, 0, 1, 0, 0, '');
  });
  return (
    <>
      {Array.from({ length: N }, (_, j) => (
        <group key={j} ref={(g) => void (arrows.current[j] = g)} visible={false}>
          <mesh geometry={shaft} material={ink} renderOrder={10} />
          <mesh geometry={head} material={ink} renderOrder={10} />
          <primitive object={words[j].sprite} />
        </group>
      ))}
    </>
  );
}
