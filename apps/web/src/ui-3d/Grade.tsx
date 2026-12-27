import { BlendFunction, Effect } from 'postprocessing';
import { useMemo } from 'react';
import * as THREE from 'three';

/**
 * Limit the brightness of every material: a sharp sun reflection can exceed the range of the half-float picture
 * (infinity), which the later passes turn into black or white specks. Must run before the first material is compiled.
 */
const LIMIT = 'gl_FragColor.rgb = clamp(gl_FragColor.rgb, 0.0, 60.0);';
if (!THREE.ShaderChunk.opaque_fragment.includes(LIMIT)) THREE.ShaderChunk.opaque_fragment += `\n${LIMIT}\n`;

/**
 * Final contrast (an S-curve that keeps detail in the shadows) and saturation. The result is kept within
 * 0…1: a negative value turns into NaN in the sRGB conversion, which graphics cards draw as white specks.
 */
class GradeEffect extends Effect {
  constructor(contrast: number, saturation: number) {
    super(
      'GradeEffect',
      `uniform float contrast; uniform float saturation;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = inputColor.rgb;
        if (!(c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0)) c = vec3(0.0); // also catches NaN
        c = min(c, 1.0);
        c = mix(c, c * c * (3.0 - 2.0 * c), contrast);
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + saturation);
        outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
      }`,
      { blendFunction: BlendFunction.NORMAL, uniforms: new Map([['contrast', new THREE.Uniform(contrast)], ['saturation', new THREE.Uniform(saturation)]]) },
    );
  }
}

export function Grade({ contrast, saturation }: { contrast: number; saturation: number }) {
  const effect = useMemo(() => new GradeEffect(contrast, saturation), [contrast, saturation]);
  return <primitive object={effect} dispose={null} />;
}
