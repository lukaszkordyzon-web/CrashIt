import { useFrame, useThree } from '@react-three/fiber';
import { cogToRear } from '@crashit/physics-core';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { placeOf } from '../pedestrian';
import { posesAt } from '../playback';
import { getActive, useActive, useApp } from '../store';
import { useUi } from '../store-extra';
import { carBody } from './carBody';
import { type CameraMode, useView3D } from './viewState';

const p0psi = (act: NonNullable<ReturnType<typeof getActive>>, i: 0 | 1) => posesAt(act.scenario, act.outcome, useApp.getState().time)[i].psi;

/** Camera positions other than the free orbit: from above, behind a car, from the driver's seat. */
export function CameraRig({ home, distance }: { home: THREE.Vector3; distance: number }) {
  const mode = useView3D((s) => s.camera);
  const { camera, controls } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const first = useRef(true);
  const jump = useRef(true);
  // handle for screenshots and tests
  useEffect(() => void ((window as unknown as { __crashitCamera: unknown }).__crashitCamera = { camera, controls }), [camera, controls]);
  useEffect(() => {
    jump.current = true;
    const orbit = controls as unknown as { target: THREE.Vector3; update(): void } | null;
    cam.fov = mode.startsWith('driver') ? 62 : mode.startsWith('chase') ? 42 : 34;
    cam.updateProjectionMatrix();
    if (first.current) {
      first.current = false;
      if (mode === 'orbit') return;
    }
    if (mode === 'orbit') cam.position.set(home.x - 0.62 * distance, home.y - 0.8 * distance, 0.27 * distance + 0.4);
    if (mode === 'top') cam.position.set(home.x, home.y - 0.01, distance * 2.1);
    if (mode === 'orbit' || mode === 'top') {
      orbit?.target.copy(home);
      orbit?.update();
    }
  }, [mode, cam, controls, home.x, home.y, distance]); // eslint-disable-line react-hooks/exhaustive-deps
  // with the panel of forces open the picture moves aside, so that the car is not under it
  const size = useThree((s) => s.size);
  const aside = useUi((s) => s.forces) && size.width > 760;
  useEffect(() => {
    if (aside) cam.setViewOffset(size.width, size.height, 170, 0, size.width, size.height);
    else cam.clearViewOffset();
    return () => cam.clearViewOffset();
  }, [aside, cam, size.width, size.height]);
  // the free camera looks at a chosen car (and goes along with it) or at the place of the impact
  const focus = useUi((s) => s.focus);
  useEffect(() => {
    const act = getActive();
    const orbit = controls as unknown as { target: THREE.Vector3; update(): void } | null;
    if (focus === null || !act || !orbit) return;
    if (mode !== 'orbit' && mode !== 'top') return;
    const p = focus === 'impact' ? act.outcome.contactPoint : placeOf(act.scenario, act.outcome, useApp.getState().time, focus);
    const to = new THREE.Vector3(p.x, p.y, 0.6);
    const far = focus === 'impact' ? 16 : focus > 1 ? 7 : useUi.getState().forces ? 11 : 8.5;
    const dir = cam.position.clone().sub(orbit.target).normalize();
    if (mode === 'orbit') dir.set(dir.x, dir.y, Math.max(0.28, Math.min(0.5, dir.z))).normalize();
    if ((focus === 0 || focus === 1) && mode === 'orbit' && act.outcome.status !== 'NO_CONTACT') {
      // from the side that was hit
      const poi = posesAt(act.scenario, act.outcome, 0)[focus];
      const c = act.outcome.contactPoint;
      const az = Math.atan2(c.y - poi.y, c.x - poi.x) - poi.psi + p0psi(act, focus) + 0.75;
      const flat = Math.hypot(dir.x, dir.y);
      dir.set(flat * Math.cos(az), flat * Math.sin(az), dir.z);
    }
    orbit.target.copy(to);
    cam.position.copy(to).addScaledVector(dir, far);
    orbit.update();
  }, [focus, mode, controls, cam]);
  useFrame((_, dt) => {
    if (mode === 'orbit' || mode === 'top') {
      const act = getActive();
      const orbit = controls as unknown as { target: THREE.Vector3; update(): void } | null;
      if (!act || !orbit || typeof focus !== 'number') return;
      const p = placeOf(act.scenario, act.outcome, useApp.getState().time, focus);
      const [dx, dy] = [p.x - orbit.target.x, p.y - orbit.target.y];
      if (dx * dx + dy * dy < 1e-8) return;
      orbit.target.x += dx;
      orbit.target.y += dy;
      cam.position.x += dx;
      cam.position.y += dy;
      orbit.update();
      return;
    }
    const i = Number(mode.slice(-1));
    const act = getActive();
    const st = useApp.getState();
    const pose = act ? posesAt(act.scenario, act.outcome, st.time)[i] : st.caseData.vehicles[i]?.rest;
    if (!pose) return;
    const [c, s] = [Math.cos(pose.psi), Math.sin(pose.psi)];
    const to = (x: number, y: number, z: number) => new THREE.Vector3(pose.x + c * x - s * y, pose.y + s * x + c * y, z);
    if (mode.startsWith('driver')) {
      if (!act) return;
      const e = carBody(act.scenario.vehicles[i]).eye;
      cam.position.copy(to(e.x, e.y, e.z));
      cam.lookAt(to(e.x + 12, e.y - 0.3, e.z - 0.9));
      return;
    }
    const back = act ? cogToRear(act.scenario.vehicles[i]) : 2;
    const want = to(-back - 5.2, 1.4, 2.1);
    if (jump.current) cam.position.copy(want);
    else cam.position.lerp(want, 1 - Math.exp(-dt * 5));
    jump.current = false;
    cam.lookAt(to(2.5, 0, 0.7));
  });
  return null;
}

const VIEWS: Array<[CameraMode, string, string]> = [
  ['orbit', 'Swobodna', 'obracaj, przesuwaj i przybliżaj myszą'],
  ['top', 'Z góry', 'widok z góry'],
  ['chase0', 'Za P1', 'kamera jedzie za pojazdem 1'],
  ['chase1', 'Za P2', 'kamera jedzie za pojazdem 2'],
  ['driver0', 'Kierowca P1', 'widok z miejsca kierowcy pojazdu 1 (orientacyjny)'],
  ['driver1', 'Kierowca P2', 'widok z miejsca kierowcy pojazdu 2 (orientacyjny)'],
];

export function ViewControls({ replay }: { replay: boolean }) {
  const alone = !!useActive()?.scenario.alone;
  const { camera, setCamera, quality, setQuality, xray, setXray, studio, setStudio } = useView3D();
  useEffect(() => {
    if ((!replay && camera !== 'orbit' && camera !== 'top') || (alone && camera.endsWith('1'))) setCamera('orbit');
  }, [replay, alone, camera, setCamera]);
  return (
    <div className="view3d-bar" data-testid="view3d-bar">
      <div role="group" aria-label="kamera">
        {VIEWS.filter(([k]) => (replay || k === 'orbit' || k === 'top') && !(alone && k.endsWith('1'))).map(([k, l, t]) => (
          <button key={k} className={camera === k ? 'on' : ''} title={t} onClick={() => setCamera(k)} data-testid={`cam-${k}`}>
            {l}
          </button>
        ))}
      </div>
      <button className={`push ${xray ? 'on' : ''}`} aria-pressed={xray} title="Przezroczyste nadwozie: silnik, klatka, zawieszenie, chłodnica, wydech (układ typowy dla takiego auta)" onClick={() => (setXray(!xray), replay && useUi.setState({ forces: !xray, stress: true }))} data-testid="xray">
        Konstrukcja
      </button>
      {xray && (
        <button className={`push ${studio ? 'on' : ''}`} aria-pressed={studio} title="Ciemne studio z lustrzaną podłogą zamiast drogi" onClick={() => setStudio(!studio)} data-testid="studio">
          Studio
        </button>
      )}
      <button className={quality === 'high' ? 'on' : ''} title="Pełna jakość obrazu; wyłącz, jeśli obraz się zacina" onClick={() => setQuality(quality === 'high' ? 'eco' : 'high')} data-testid="quality3d">
        {quality === 'high' ? 'Jakość: pełna' : 'Jakość: szybka'}
      </button>
    </div>
  );
}
