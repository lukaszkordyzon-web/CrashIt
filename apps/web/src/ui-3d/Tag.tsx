import { useMemo } from 'react';
import * as THREE from 'three';

/** Floating tag, "P1" (canvas sprite, constant screen size, always on top). */
export function Tag({ text, color, z }: { text: string; color: string; z: number }) {
  const tex = useMemo(() => {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 56;
    const g = cv.getContext('2d')!;
    g.fillStyle = 'rgba(20,22,26,0.82)';
    g.strokeStyle = color;
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(4, 4, 120, 48, 24);
    g.fill();
    g.stroke();
    g.fillStyle = color;
    g.beginPath();
    g.arc(34, 28, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f1f3f5';
    g.font = '600 28px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(text, 52, 29);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [text, color]);
  return (
    <sprite layers={1} position={[0, 0, z]} scale={[0.06, 0.026, 1]} renderOrder={10}>
      <spriteMaterial map={tex} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
    </sprite>
  );
}

