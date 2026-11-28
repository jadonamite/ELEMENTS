import { ShaderChunk } from 'three';

/**
 * Specular anti-aliasing for every physical material. three already widens the highlight where the surface's own
 * normal bends faster than a pixel; this does the same for the normal map's bumps (Tokuyoshi and Kaplanyan's
 * filtered roughness): where the bumps change within a pixel, their sparkle is spread into a softer highlight
 * instead of flickering on and off as the camera moves.
 */
export function installSpecularAA(): void {
  if (ShaderChunk.lights_physical_fragment.includes('bumpVariance')) return;
  const anchor = 'material.roughness = min( material.roughness, 1.0 );';
  if (!ShaderChunk.lights_physical_fragment.includes(anchor)) throw new Error('specular AA: three lights chunk changed');
  ShaderChunk.lights_physical_fragment = ShaderChunk.lights_physical_fragment.replace(anchor, `${anchor}
    vec3 bumpDx = dFdx(normal), bumpDy = dFdy(normal);
    float bumpVariance = 0.25 * (dot(bumpDx, bumpDx) + dot(bumpDy, bumpDy));
    float bumpKernel = min(2.0 * bumpVariance, 0.18);
    material.roughness = sqrt(clamp(material.roughness * material.roughness + bumpKernel, 0.0, 1.0));`);
}
