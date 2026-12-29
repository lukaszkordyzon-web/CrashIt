import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { type Light, SUN } from './Atmosphere';
import { CLOUDS, GLOW, HAZE, WIND } from './world';

const AIR: Record<Light, { clouds: number; glow: number; warm: string }> = {
  day: { clouds: 0.5, glow: 0.6, warm: '#ffe3bd' },
  dusk: { clouds: 0.45, glow: 0.85, warm: '#ffb07a' },
  overcast: { clouds: 0, glow: 0.15, warm: '#dcdfe0' },
  night: { clouds: 0, glow: 0.05, warm: '#1b2233' },
};

/** Moves the wind and the clouds and sets the air for the light of the day. `still`: the studio, where there is none. */
export function Weathering({ light, storm, still }: { light: Light; storm: boolean; still: boolean }) {
  const calm = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  useEffect(() => {
    const a = AIR[light];
    const s = SUN[light];
    HAZE.set([s.x, s.y, s.z, still ? 0 : a.glow]);
    const c = new THREE.Color(a.warm);
    GLOW.set([c.r, c.g, c.b, 0]);
    CLOUDS[2] = still ? 0 : a.clouds;
    WIND.set([0.83, 0.56, still || calm ? 0 : storm ? 2 : 1], 1);
    return () => void ((CLOUDS[2] = 0), (HAZE[3] = 0));
  }, [light, storm, still, calm]);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.toneMappingExposure = still ? 1 : light === 'day' ? 1.3 : light === 'night' ? 1 : 1.15;
    return () => void (gl.toneMappingExposure = 1);
  }, [gl, light, still]);
  useFrame(({ camera }, dt) => {
    // seen from high up, thin layers of the ground need all the precision of the depth picture
    const cam = camera as THREE.PerspectiveCamera;
    const near = Math.max(0.08, Math.min(3, 0.05 * cam.position.z));
    if (Math.abs(near / cam.near - 1) > 0.1) {
      cam.near = near;
      cam.updateProjectionMatrix();
    }
    if (calm) return;
    const d = Math.min(dt, 0.1);
    WIND[0] = (WIND[0] + d) % 3600;
    // about 2.4 m/s over the ground
    CLOUDS[0] = (CLOUDS[0] + 2 * d) % 2200;
    CLOUDS[1] = (CLOUDS[1] + 1.35 * d) % 2200;
  });
  return null;
}
