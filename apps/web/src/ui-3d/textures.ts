import * as THREE from 'three';

/** Small deterministic noise texture (asphalt, grass, pavement) — no downloads. */
export function noiseTexture(base: string, spread: number, repeat: number, seed: number, tiles = 0): THREE.CanvasTexture {
  const n = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  let st = seed >>> 0 || 1;
  const rnd = () => ((st = (st * 1664525 + 1013904223) >>> 0) / 4294967296);
  const img = g.getImageData(0, 0, n, n);
  for (let i = 0; i < img.data.length; i += 4) {
    const d = (rnd() - 0.5) * spread * 255;
    img.data[i] += d;
    img.data[i + 1] += d;
    img.data[i + 2] += d;
  }
  g.putImageData(img, 0, 0);
  if (tiles) {
    g.strokeStyle = 'rgba(0,0,0,0.18)';
    g.lineWidth = 2;
    for (let k = 0; k <= n; k += n / tiles) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k, n);
      g.moveTo(0, k);
      g.lineTo(n, k);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

