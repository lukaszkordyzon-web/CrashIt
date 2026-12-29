import * as THREE from 'three';

/**
 * What the whole world shares: wind, shadows of drifting clouds and the air between the camera and things. The numbers
 * live in typed arrays, which three.js hands to every material by reference: one write per frame reaches them all. Built
 * into the shaders of three.js itself, so no extra pass is drawn. Must be imported before the first material is compiled.
 */
export const WIND = new Float32Array(4); // time [s], direction x, y, strength
export const CLOUDS = new Float32Array(4); // offset x, y [m], amount of sunlight taken, spare
export const HAZE = new Float32Array(4); // direction to the sun, strength of its glow (0: plain fog)
export const GLOW = new Float32Array(4); // colour of the haze towards the sun

/** Size of the noise pattern [units of p]: gf(p) repeats after this. */
const SPAN = 64;
let noise: THREE.DataTexture | null = null;
/** Tileable noise: r, g two independent layered patterns, b fine grain. One look-up in place of sixteen hashes per pixel. */
export function noiseTexture(): THREE.DataTexture {
  if (noise) return noise;
  const n = 1024;
  const out = new Uint8Array(4 * n * n).fill(255);
  let s = 9176;
  const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (const ch of [0, 1]) {
    const sum = new Float32Array(n * n);
    [0.5, 0.27, 0.15, 0.08].forEach((w, o) => {
      const m = SPAN << o;
      const L = Float32Array.from({ length: m * m }, r);
      const step = m / n;
      for (let y = 0; y < n; y++) {
        const [j, fy] = [Math.floor(y * step), (y * step) % 1];
        const v = fy * fy * (3 - 2 * fy);
        const [a, b] = [j * m, ((j + 1) % m) * m];
        for (let x = 0; x < n; x++) {
          const i = Math.floor(x * step);
          const fx = (x * step) % 1;
          const u = fx * fx * (3 - 2 * fx);
          const k = (i + 1) % m;
          sum[y * n + x] += w * ((L[a + i] * (1 - u) + L[a + k] * u) * (1 - v) + (L[b + i] * (1 - u) + L[b + k] * u) * v);
        }
      }
    });
    for (let k = 0; k < sum.length; k++) out[4 * k + ch] = 255 * sum[k];
  }
  for (let k = 0; k < n * n; k++) out[4 * k + 2] = 127.5 + 62 * (r() + r() + r() + r() - 2);
  noise = new THREE.DataTexture(out, n, n);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  // three.js copies the uniforms of its materials: they are all to share this one
  noise.clone = () => noise!;
  noise.needsUpdate = true;
  return noise;
}

const C = THREE.ShaderChunk;
const swap = (chunk: keyof typeof C, from: string, to: string) => {
  if (!C[chunk].includes(from)) throw new Error(`three.js changed: ${chunk}`);
  C[chunk] = C[chunk].replace(from, to);
};
if (!C.fog_pars_fragment.includes('worldHaze')) {
  C.lights_pars_begin += /* glsl */ `
  uniform vec4 worldClouds;
  uniform sampler2D worldCloudMap;
  /** Share of the sun that comes through the clouds at a point (view space), along the direction of its light. */
  float cloudShade(vec3 viewPos, vec3 toSun) {
    if (worldClouds.z <= 0.) return 1.;
    vec3 w = (vec4(viewPos - viewMatrix[3].xyz, 0.) * viewMatrix).xyz;
    vec3 d = (vec4(toSun, 0.) * viewMatrix).xyz;
    vec2 p = (w.xy - d.xy * (w.z / max(d.z, .2)) - worldClouds.xy) / 2200.;
    return 1. - worldClouds.z * smoothstep(.56, .72, texture2D(worldCloudMap, p).g);
  }`;
  swap('lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= cloudShade( geometryPosition, directLight.direction );');
  swap('fog_pars_vertex', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogRay;');
  swap('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogRay = ( vec4( mvPosition.xyz, 0. ) * viewMatrix ).xyz;');
  swap('fog_pars_fragment', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogRay;\n\tuniform vec4 worldHaze;\n\tuniform vec4 worldGlow;');
  // the air: thickens steadily with the distance, warm towards the sun and in the colour of the sky away from it
  swap(
    'fog_fragment',
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    `vec3 airColor = fogColor;
    #ifndef FOG_EXP2
    if ( worldHaze.w > 0. ) {
      float air = length( vFogRay );
      float s = clamp( ( air - fogNear ) / ( fogFar - fogNear ), 0., 1. );
      fogFactor = max( 1. - exp( -2.4 * s ), smoothstep( .7, 1., s ) );
      airColor = mix( fogColor, worldGlow.rgb, worldHaze.w * pow( max( dot( vFogRay / max( air, 1e-3 ), worldHaze.xyz ), 0. ), 5. ) );
    }
    #endif
    gl_FragColor.rgb = mix( gl_FragColor.rgb, airColor, fogFactor );`,
  );
  for (const lib of Object.values(THREE.ShaderLib)) {
    const u = lib.uniforms as Record<string, THREE.IUniform>;
    if (u.fogColor) Object.assign(u, { worldHaze: { value: HAZE }, worldGlow: { value: GLOW } });
    if (u.directionalLights) Object.assign(u, { worldClouds: { value: CLOUDS }, worldCloudMap: { value: noiseTexture() } });
  }
}

/** How far a plant bends at a height above its foot; the gusts travel over the map: sin(time + position). */
const SWAY = {
  /** The whole tree leans and swings back, the twigs flutter on their own. */
  tree: /* glsl */ `
    float wa = wind.x * 1.15 + dot(foot, vec2(.31, .23));
    float ws = wind.w * (.55 + .45 * sin(wind.x * .37 + dot(foot, vec2(.045, .06)))) * .0042 * position.z * position.z;
    transformed.xy += bend * ws * (.6 + sin(wa) + .35 * sin(wa * 2.3 + 1.7));`,
  leaves: /* glsl */ `
    float wf = wind.x * 5.1 + dot(position, vec3(3.1, 2.7, 1.9)) + dot(foot, vec2(1.7, 2.9));
    transformed += wind.w * .035 * vec3(sin(wf), cos(wf * .83), .6 * sin(wf * 1.31));`,
  grass: /* glsl */ `
    float wg = wind.x * 2.1 + dot(foot, vec2(.55, .42));
    float wh = position.z / .08;
    transformed.xy += bend * wind.w * .017 * wh * wh * (.7 + sin(wg) + .4 * sin(wg * 2.7 + foot.x * 3.));`,
};

/** Let a material of plants (instanced or not) move in the wind. */
export function windy<M extends THREE.Material>(m: M, ...kinds: Array<keyof typeof SWAY>): M {
  m.onBeforeCompile = (s) => {
    s.uniforms.wind = { value: WIND };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec4 wind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      if (wind.w > 0.) {
        mat4 plant = modelMatrix;
        #ifdef USE_INSTANCING
        plant = plant * instanceMatrix;
        #endif
        vec2 foot = plant[3].xy;
        vec2 bend = (vec4(wind.yz, 0., 0.) * plant).xy;
        ${kinds.map((k) => `{ ${SWAY[k]} }`).join('\n')}
      }`,
    );
  };
  m.customProgramCacheKey = () => `wind-${kinds.join('-')}`;
  return m;
}

/** gf(p): layered noise 0…1 (mean ½); grain(p [m]): fine speckle around 0, which fades out by itself in the distance. */
export const NOISE_GLSL = /* glsl */ `
uniform sampler2D worldNoise;
float gf(vec2 p){ return texture2D(worldNoise, p / ${SPAN}.).r; }
/** Two patterns for the price of one. */
vec2 gf2(vec2 p){ return texture2D(worldNoise, p / ${SPAN}.).rg; }
float grain(vec2 p){ return texture2D(worldNoise, p / 3.7).b + texture2D(worldNoise, p.yx / 13.).b - 1.; }
`;
