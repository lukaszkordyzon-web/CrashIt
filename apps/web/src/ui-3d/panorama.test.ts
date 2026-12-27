import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { panorama } from './Atmosphere';

describe('sky panoramas', () => {
  it.each(['day', 'overcast', 'dusk', 'night'] as const)('%s: brightness is finite, never negative and limited', (kind) => {
    const d = panorama(kind).image.data as Uint16Array;
    let bad = 0;
    for (const h of d) {
      const v = THREE.DataUtils.fromHalfFloat(h);
      if (!(v >= 0 && v <= 61)) bad++;
    }
    expect(bad).toBe(0);
  });
});
