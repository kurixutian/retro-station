/**
 * Tier 3 — True HD-2D Scene Reconstruction Shaders (WebGL2)
 *
 * Pass Architecture & Color Space Contract:
 * 1. Shadow Pass (`_shadowFbo`: RGBA8 packed 24-bit depth + DEPTH_COMPONENT16 renderbuffer):
 *    - Renders shadow-casting 3D scene geometry + upright sprite silhouettes from directional light.
 * 2. 3D Scene & Upright Sprite Pass (`_sceneFbo`: RGBA8 color + DEPTH_COMPONENT16 renderbuffer):
 *    - Samples pixel-art material atlas (`gl.NEAREST` default) and sprite/emulator textures.
 *    - Converts sRGB albedo -> linear RGB exactly once.
 *    - Evaluates ambient + directional sun + geometry-based cast shadows (Off / 1-tap / 4-tap PCF / 9-tap PCF)
 *      + up to 4 attenuated point lights + 3D world-space atmospheric fog.
 *    - Protects the live gameplay stage plane (`v_surfaceKind == 2.0`) from harsh darkening while allowing
 *      subtle environmental shadow/lantern integration.
 *    - Converts linear RGB -> sRGB once on output into `_sceneTex`, which then feeds the Tier 1
 *      bright-pass bloom and final composite pass.
 */

export const TIER3_SHADOW_MESH_VERTEX_SHADER = `
attribute vec3 a_pos;
attribute vec2 a_uv;
uniform mat4 u_lightVP;
varying vec2 v_uv;
varying float v_depth;
varying float v_useAlphaCut;
void main() {
  vec4 clip = u_lightVP * vec4(a_pos, 1.0);
  gl_Position = clip;
  v_depth = (clip.z / clip.w) * 0.5 + 0.5;
  v_uv = a_uv;
  v_useAlphaCut = 0.0;
}
`.trim();

export const TIER3_SHADOW_SPRITE_VERTEX_SHADER = `
attribute vec3 a_anchor;
attribute vec2 a_quadOffset;
attribute vec2 a_cornerUv;
attribute vec4 a_uvRect;
attribute vec4 a_meta;
uniform mat4 u_lightVP;
uniform vec3 u_lightRight;
uniform float u_time;
varying vec2 v_uv;
varying float v_depth;
varying float v_useAlphaCut;
void main() {
  float camFacing = a_meta.z;
  vec3 rightAxis = camFacing > 0.5 ? u_lightRight : vec3(1.0, 0.0, 0.0);
  vec3 worldPos = a_anchor + rightAxis * a_quadOffset.x + vec3(0.0, 1.0, 0.0) * a_quadOffset.y;
  vec4 clip = u_lightVP * vec4(worldPos, 1.0);
  gl_Position = clip;
  v_depth = (clip.z / clip.w) * 0.5 + 0.5;

  float frames = max(1.0, a_meta.x);
  float fps = a_meta.y;
  float frameIdx = fps > 0.01 ? mod(floor(u_time * fps), frames) : 0.0;
  v_uv = vec2(a_uvRect.x + (frameIdx + a_cornerUv.x) * a_uvRect.z, a_uvRect.y + a_cornerUv.y * a_uvRect.w);
  v_useAlphaCut = a_meta.w < 1.5 ? 1.0 : 0.0;
}
`.trim();

export const TIER3_SHADOW_FRAGMENT_SHADER = `
precision highp float;
uniform sampler2D u_alphaTex;
varying vec2 v_uv;
varying float v_depth;
varying float v_useAlphaCut;

vec4 packDepth24(float v) {
  float d = clamp(v, 0.0, 1.0);
  vec4 enc = vec4(1.0, 255.0, 65025.0, 16581375.0) * d;
  enc = fract(enc);
  enc -= enc.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
  return vec4(enc.xyz, 1.0);
}

void main() {
  if (v_useAlphaCut > 0.5) {
    float a = texture2D(u_alphaTex, v_uv).a;
    if (a < 0.5) discard;
  }
  gl_FragColor = packDepth24(v_depth);
}
`.trim();

export const TIER3_SCENE_MESH_VERTEX_SHADER = `
attribute vec3 a_pos;
attribute vec3 a_normal;
attribute vec2 a_uv;
attribute vec3 a_color;
attribute float a_surfaceFlag;

uniform mat4 u_viewProj;
uniform mat4 u_lightVP;

varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_uv;
varying vec3 v_color;
varying float v_surfaceKind;
varying float v_surfaceFlag;
varying vec4 v_lightClip;

void main() {
  v_worldPos = a_pos;
  v_normal = normalize(a_normal);
  v_uv = a_uv;
  v_color = a_color;
  v_surfaceKind = 0.0;
  v_surfaceFlag = a_surfaceFlag;
  v_lightClip = u_lightVP * vec4(a_pos, 1.0);
  gl_Position = u_viewProj * vec4(a_pos, 1.0);
}
`.trim();

export const TIER3_SCENE_SPRITE_VERTEX_SHADER = `
attribute vec3 a_anchor;
attribute vec2 a_quadOffset;
attribute vec2 a_cornerUv;
attribute vec4 a_uvRect;
attribute vec4 a_meta;

uniform mat4 u_viewProj;
uniform mat4 u_lightVP;
uniform vec3 u_camRight;
uniform vec3 u_camForward;
uniform float u_time;

varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_uv;
varying vec3 v_color;
varying float v_surfaceKind;
varying float v_surfaceFlag;
varying vec4 v_lightClip;

void main() {
  float frames = max(1.0, a_meta.x);
  float fps = a_meta.y;
  float camFacing = a_meta.z;
  float roleKind = a_meta.w;

  vec3 rightAxis = camFacing > 0.5 ? u_camRight : vec3(1.0, 0.0, 0.0);
  vec3 worldPos = a_anchor + rightAxis * a_quadOffset.x + vec3(0.0, 1.0, 0.0) * a_quadOffset.y;

  float frameIdx = fps > 0.01 ? mod(floor(u_time * fps), frames) : 0.0;
  v_uv = vec2(
    a_uvRect.x + (frameIdx + a_cornerUv.x) * a_uvRect.z,
    a_uvRect.y + a_cornerUv.y * a_uvRect.w
  );
  v_worldPos = worldPos;
  v_normal = camFacing > 0.5 ? normalize(vec3(-u_camForward.x, 0.35, -u_camForward.z)) : vec3(0.0, 0.25, 0.97);
  v_color = vec3(1.0);
  v_surfaceKind = roleKind;
  v_surfaceFlag = 0.0;
  v_lightClip = u_lightVP * vec4(worldPos, 1.0);
  gl_Position = u_viewProj * vec4(worldPos, 1.0);
}
`.trim();

export const TIER3_SCENE_FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D u_albedoTex;
uniform sampler2D u_shadowTex;
uniform vec3 u_camPos;
uniform vec3 u_ambientColor;
uniform float u_ambientIntensity;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform float u_shadowMode;
uniform float u_shadowTexel;
uniform float u_pointCount;
uniform vec4 u_pointPosRad[4];
uniform vec4 u_pointColInt[4];
uniform float u_fogStrength;
uniform vec3 u_fogColor;
uniform float u_stageLightInfluence;
uniform float u_time;

varying vec3 v_worldPos;
varying vec3 v_normal;
varying vec2 v_uv;
varying vec3 v_color;
varying float v_surfaceKind;
varying float v_surfaceFlag;
varying vec4 v_lightClip;

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

float unpackDepth24(vec4 rgba) {
  return dot(rgba.xyz, vec3(1.0, 1.0 / 255.0, 1.0 / 65025.0));
}

float sampleShadowTap(vec2 suv, float compareZ) {
  float occluder = unpackDepth24(texture2D(u_shadowTex, suv));
  return compareZ <= occluder ? 1.0 : 0.0;
}

float computeShadowVisibility(vec4 lightClip, vec3 nrm, vec3 sunDir) {
  if (u_shadowMode < 0.5) return 1.0;
  vec3 ndc = lightClip.xyz / max(0.0001, lightClip.w);
  vec2 suv = ndc.xy * 0.5 + 0.5;
  float curZ = ndc.z * 0.5 + 0.5;
  if (suv.x <= 0.002 || suv.x >= 0.998 || suv.y <= 0.002 || suv.y >= 0.998 || curZ >= 0.998 || curZ <= 0.0) {
    return 1.0;
  }
  float slope = 1.0 - max(0.0, dot(nrm, sunDir));
  float bias = max(0.0035, 0.0085 * slope);
  float cmpZ = curZ - bias;

  if (u_shadowMode < 1.5) {
    return sampleShadowTap(suv, cmpZ);
  }
  if (u_shadowMode < 2.5) {
    float h = u_shadowTexel * 0.65;
    float s = 0.0;
    s += sampleShadowTap(suv + vec2(-h, -h), cmpZ);
    s += sampleShadowTap(suv + vec2( h, -h), cmpZ);
    s += sampleShadowTap(suv + vec2(-h,  h), cmpZ);
    s += sampleShadowTap(suv + vec2( h,  h), cmpZ);
    return s * 0.25;
  }
  float t = u_shadowTexel;
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      sum += sampleShadowTap(suv + vec2(float(x), float(y)) * t, cmpZ);
    }
  }
  return sum / 9.0;
}

void main() {
  vec2 sampleUv = v_uv;
  if (v_surfaceKind < 0.5 && v_surfaceFlag > 0.35 && v_surfaceFlag < 0.65) {
    sampleUv.x += sin(u_time * 2.4 + v_worldPos.z * 5.0) * 0.004;
    sampleUv.y += cos(u_time * 1.9 + v_worldPos.x * 4.5) * 0.004;
  }

  vec4 texel = texture2D(u_albedoTex, sampleUv);
  if (v_surfaceKind > 0.5 && v_surfaceKind < 1.5 && texel.a < 0.5) {
    discard;
  }

  vec3 albedoLin = toLinear(texel.rgb) * toLinear(v_color);
  vec3 nrm = normalize(v_normal);
  vec3 sunDir = normalize(u_sunDir);

  float ndotl = max(0.0, dot(nrm, sunDir));
  if (v_surfaceKind > 0.5) {
    // Upright 2D sprites receive softer wrap diffuse so pixel art never gets harsh black backfaces
    ndotl = mix(0.68, 1.0, ndotl);
  }

  float shadowVis = computeShadowVisibility(v_lightClip, nrm, sunDir);
  vec3 totalLight = u_ambientColor * u_ambientIntensity + u_sunColor * (u_sunIntensity * ndotl * shadowVis);

  for (int i = 0; i < 4; i++) {
    if (float(i) >= u_pointCount) break;
    vec3 lPos = u_pointPosRad[i].xyz;
    float radius = max(0.25, u_pointPosRad[i].w);
    vec3 toLight = lPos - v_worldPos;
    float dist = length(toLight);
    if (dist < radius) {
      vec3 lDir = toLight / max(0.001, dist);
      float atten = pow(clamp(1.0 - dist / radius, 0.0, 1.0), 2.0);
      float pDiff = v_surfaceKind > 0.5 ? 0.85 : max(0.15, dot(nrm, lDir));
      float flicker = 0.96 + 0.04 * sin(u_time * 4.2 + float(i) * 1.7);
      totalLight += u_pointColInt[i].rgb * (u_pointColInt[i].w * atten * pDiff * flicker);
    }
  }

  vec3 litLin;
  if (v_surfaceFlag > 0.85) {
    // Emissive lantern glass / warm window glow
    float pulse = 0.94 + 0.06 * sin(u_time * 3.5 + v_worldPos.x);
    litLin = albedoLin * (1.35 * pulse);
  } else if (v_surfaceKind > 1.5) {
    // Live emulator gameplay stage plane: preserve accurate core colors with subtle scene integration
    vec3 modulated = albedoLin * clamp(totalLight, vec3(0.55), vec3(1.35));
    litLin = mix(albedoLin, modulated, clamp(u_stageLightInfluence, 0.0, 0.45));
  } else {
    litLin = albedoLin * totalLight;
    if (v_surfaceFlag > 0.35 && v_surfaceFlag < 0.65) {
      // Subtle water specular glint
      vec3 viewDir = normalize(u_camPos - v_worldPos);
      vec3 halfVec = normalize(sunDir + viewDir);
      float spec = pow(max(0.0, dot(nrm, halfVec)), 28.0) * shadowVis;
      litLin += u_sunColor * (spec * 0.28);
    }
  }

  // True 3D world-space atmospheric depth + low-lying mist fog
  float camDist = length(v_worldPos - u_camPos);
  float distFactor = smoothstep(5.5, 19.5, camDist);
  float heightMist = clamp(1.0 - v_worldPos.y * 0.28, 0.0, 1.0) * 0.3;
  float fogAmt = clamp((distFactor + heightMist * distFactor) * u_fogStrength, 0.0, 0.65);
  if (v_surfaceKind > 1.5) {
    fogAmt *= 0.2;
  }
  vec3 fogLin = toLinear(u_fogColor);
  vec3 finalLin = mix(litLin, fogLin, fogAmt);

  gl_FragColor = vec4(toSrgb(clamp(finalLin, 0.0, 1.0)), 1.0);
}
`.trim();

// ============================================================================
// FULL-SCREEN OCTOPATH-STYLE 3D DIORAMA SHADERS (LIVE GAME WORLD)
// ============================================================================

/**
 * Projects a subdivided 3D game-world grid onto a tilted perspective diorama plane
 * with exact overscan compensation so 100% of the viewport is filled (zero black borders,
 * zero external courtyard frame) and computes real 3D Z Circle-of-Confusion (`v_coc`).
 */
export const TIER3_DIORAMA_VERTEX_SHADER = `
attribute vec2 a_uv;

uniform mat4 u_viewProj;
uniform float u_tiltRad;
uniform float u_overscanX;
uniform float u_overscanY;
uniform float u_aspect;

varying vec2 v_uv;
varying float v_worldZ;
varying float v_coc;

void main() {
  v_uv = a_uv;
  float nx = (a_uv.x - 0.5) * 2.0;
  float ny = (a_uv.y - 0.5) * 2.0;

  // Tilt the 3D world plane backward around X so top (+ny) recedes into -Z
  // and bottom (-ny) comes slightly forward into +Z, anchored at center (0,0,0).
  float sinT = sin(u_tiltRad);
  float cosT = cos(u_tiltRad);
  vec3 worldPos = vec3(
    nx * u_aspect * u_overscanX,
    ny * cosT * u_overscanY,
    -ny * sinT * u_overscanY
  );

  v_worldZ = worldPos.z;
  // Wide razor-sharp center band around the player (|ny| < 0.26 -> coc = 0.0),
  // driven by actual 3D world Z recession so tilt=0 produces coc=0!
  float zDist = abs(worldPos.z);
  float deadzone = max(0.02, sinT * 0.27);
  float maxZ = max(0.06, sinT * 0.92);
  v_coc = u_tiltRad > 0.005 ? smoothstep(deadzone, maxZ, zDist) : 0.0;

  gl_Position = u_viewProj * vec4(worldPos, 1.0);
}
`.trim();

/**
 * Samples the live emulator texture using analytical sub-texel anti-aliasing
 * (keeping 1:1 crisp pixel interiors with zero perspective shimmer and zero blur)
 * and packs the real 3D Z Circle-of-Confusion into alpha.
 */
export const TIER3_DIORAMA_FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_gridSize;
uniform vec2 u_dstSize;

varying vec2 v_uv;
varying float v_worldZ;
varying float v_coc;

void main() {
  vec2 uv = clamp(v_uv, vec2(0.0005), vec2(0.9995));
  // Analytical pixel-art AA: flat 1:1 texel interior, 1-screen-pixel crisp transition edge
  vec2 texel = uv * u_gridSize - 0.5;
  vec2 idx = floor(texel);
  vec2 f = fract(texel);
  vec2 scale = max(u_dstSize / max(u_gridSize, vec2(1.0)), vec2(1.0));
  vec2 fw = clamp(0.5 / scale, vec2(0.02), vec2(0.45));
  vec2 sharpF = smoothstep(0.5 - fw, 0.5 + fw, f);
  vec2 crispUv = (idx + sharpF + 0.5) / u_gridSize;

  vec3 srgb = texture2D(u_tex, clamp(crispUv, vec2(0.0005), vec2(0.9995))).rgb;
  // Encode inside-plane coverage (>= 0.05) + 3D Z CoF in alpha; alpha=0.0 means outside plane
  float packedAlpha = 0.05 + 0.95 * clamp(v_coc, 0.0, 1.0);
  gl_FragColor = vec4(srgb, packedAlpha);
}
`.trim();

/**
 * Single-pass Linear RGB Octopath HD-2D Composite:
 * - Blends sharp 3D-tilted pixels with miniature tilt-shift DoF blur using 3D Z `coc`
 *   (protecting crisp high-contrast UI/sign banners so text remains readable)
 * - Deepens shadow contrast cleanly (zero washed-out grey lift!)
 * - Applies warm golden-hour sunlight + cool shadow split toning
 * - Adds thresholded luminous HD-2D highlight bloom
 * - Renders subtle drifting 3D golden dust motes / forest fireflies
 * - Applies cinematic Octopath lens vignette and converts Linear -> sRGB once
 */
export const TIER3_OCTOPATH_COMPOSITE_FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D u_sceneTex;
uniform sampler2D u_dofBlurTex;
uniform sampler2D u_bloomTex;
uniform vec2 u_dstSize;
uniform float u_dofStrength;
uniform float u_sunWarmth;
uniform float u_bloomStrength;
uniform float u_particles;
uniform float u_vignette;
uniform float u_sharpen;
uniform float u_colorProfile;
uniform float u_time;

varying vec2 v_uv;

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 renderDustMotes(vec2 uv, float aspect, float t) {
  vec3 acc = vec3(0.0);
  // Two depth layers of slow drifting golden forest motes / bokeh spores
  for (int layer = 0; layer < 2; layer++) {
    float fl = float(layer);
    float gridScale = layer == 0 ? 7.0 : 11.0;
    vec2 drift = vec2(t * (0.018 + fl * 0.011), t * (0.024 - fl * 0.008));
    vec2 p = vec2(uv.x * aspect, uv.y) * gridScale + drift;
    vec2 cell = floor(p);
    vec2 local = fract(p) - 0.5;
    float rnd = hash21(cell + fl * 37.0);
    if (rnd > 0.62) {
      vec2 jitter = vec2(
        sin(t * 1.1 + rnd * 18.0) * 0.26,
        cos(t * 0.85 + rnd * 23.0) * 0.26
      );
      float d = length(local - jitter);
      float rad = layer == 0 ? 0.085 : 0.055;
      float glow = smoothstep(rad, 0.0, d);
      float twinkle = 0.55 + 0.45 * sin(t * (2.1 + rnd * 2.0) + rnd * 40.0);
      vec3 moteCol = mix(vec3(1.0, 0.82, 0.42), vec3(1.0, 0.94, 0.72), rnd);
      acc += moteCol * (glow * glow * twinkle * (layer == 0 ? 0.55 : 0.35));
    }
  }
  return acc;
}

void main() {
  vec4 sharpSample = texture2D(u_sceneTex, v_uv);
  vec2 nearFeather = vec2(16.0) / max(u_dstSize, vec2(1.0));
  vec2 wideFeather = vec2(48.0) / max(u_dstSize, vec2(1.0));
  float planeMask = smoothstep(0.01, 0.045, sharpSample.a) * 0.2;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv + vec2(nearFeather.x, 0.0)).a) * 0.15;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv - vec2(nearFeather.x, 0.0)).a) * 0.15;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv + vec2(0.0, nearFeather.y)).a) * 0.15;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv - vec2(0.0, nearFeather.y)).a) * 0.15;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv + vec2(wideFeather.x, 0.0)).a) * 0.05;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv - vec2(wideFeather.x, 0.0)).a) * 0.05;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv + vec2(0.0, wideFeather.y)).a) * 0.05;
  planeMask += smoothstep(0.01, 0.045, texture2D(u_sceneTex, v_uv - vec2(0.0, wideFeather.y)).a) * 0.05;
  float coc = clamp((sharpSample.a - 0.05) / 0.95, 0.0, 1.0);

  // Keep the plane crisp while using the preblurred source as a dim backdrop in
  // perspective margins, so the image extends beyond the tilted plane edges.
  vec3 sharpLin = toLinear(sharpSample.rgb);

  // Sample immediate neighbors for micro-sharpening AND sharp UI/text detection
  vec2 px = 1.0 / max(u_dstSize, vec2(1.0));
  vec3 n = toLinear(texture2D(u_sceneTex, v_uv + vec2(0.0, px.y)).rgb);
  vec3 s = toLinear(texture2D(u_sceneTex, v_uv - vec2(0.0, px.y)).rgb);
  vec3 e = toLinear(texture2D(u_sceneTex, v_uv + vec2(px.x, 0.0)).rgb);
  vec3 w = toLinear(texture2D(u_sceneTex, v_uv - vec2(px.x, 0.0)).rgb);
  vec3 nbMin = min(min(n, s), min(e, w));
  vec3 nbMax = max(max(n, s), max(e, w));

  // Optional gentle halo-clamped micro-sharpening in the crisp focal zone
  if (u_sharpen > 0.001 && coc < 0.35 && planeMask > 0.5) {
    vec3 detail = sharpLin - (n + s + e + w) * 0.25;
    float focusMask = 1.0 - smoothstep(0.0, 0.35, coc);
    sharpLin = clamp(sharpLin + detail * (u_sharpen * 1.4 * focusMask), nbMin, nbMax);
  }

  // 1. Miniature Tilt-Shift DoF from real 3D plane Z-depth (coc)
  // Protect ALL crisp UI text (both dark-on-light like HP bars AND white-on-dark like dialogue)
  vec3 planeLin = sharpLin;
  vec3 blurLin = toLinear(texture2D(u_dofBlurTex, v_uv).rgb);
  float textEdgeHint = 0.0;
  if (u_dofStrength > 0.001 && planeMask > 0.01) {
    float sharpLuma = dot(sharpLin, vec3(0.2126, 0.7152, 0.0722));
    float blurLuma = dot(blurLin, vec3(0.2126, 0.7152, 0.0722));
    float lumaDiff = abs(sharpLuma - blurLuma);
    float localSpan = dot(nbMax - nbMin, vec3(0.2126, 0.7152, 0.0722));
    textEdgeHint = clamp(
      max(smoothstep(0.04, 0.16, lumaDiff), smoothstep(0.14, 0.38, localSpan)),
      0.0,
      1.0
    );
    float blurMix = clamp(coc * u_dofStrength * (1.0 - textEdgeHint * 0.92), 0.0, 0.86);
    planeLin = mix(sharpLin, blurLin, blurMix);
  }
  planeLin = mix(planeLin, blurLin, 0.38 * 4.0 * planeMask * (1.0 - planeMask));

  vec3 backdropLin = blurLin;
  float edgeFade = 1.0 - smoothstep(0.24, 0.82, length((v_uv - 0.5) * vec2(1.12, 1.16)));
  vec3 backdrop = backdropLin * mix(0.16, 0.34, edgeFade);
  vec3 col = mix(backdrop, planeLin, planeMask);

  // 2. Octopath Rich Shadow Depth + Warm Golden-Hour Sun / Cool Shadow Split (without clipping brights)
  if (u_sunWarmth > 0.001) {
    float sw = u_sunWarmth;
    vec3 contrasted = pow(max(col, vec3(0.0001)), vec3(1.0 + 0.14 * sw)) * (1.0 + 0.02 * sw);
    float luma = dot(contrasted, vec3(0.2126, 0.7152, 0.0722));

    // Directional golden sunlight from upper-left canopy -> warm highlights, cool-indigo deep shadows
    float sunGrad = clamp((1.0 - v_uv.x * 0.55) * 0.55 + v_uv.y * 0.55, 0.0, 1.0);
    vec3 warmSun = vec3(1.03, 0.97, 0.87);
    vec3 coolShadow = vec3(0.86, 0.92, 1.06);
    vec3 splitTint = mix(coolShadow, warmSun, smoothstep(0.06, 0.50, luma * 0.75 + sunGrad * 0.35));
    col = mix(col, contrasted * splitTint, clamp(sw, 0.0, 1.0));

    // Rich natural vibrance so foliage, water & sprites pop against deep shadows
    float newLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(newLuma), col, 1.0 + 0.16 * sw);

    // Subtle warm horizon sun-kiss ONLY at far top edge, suppressed on sharp UI text
    float topSunRim = smoothstep(0.78, 1.0, v_uv.y) * smoothstep(0.85, 0.1, v_uv.x) * (1.0 - textEdgeHint * 0.8);
    col += vec3(1.0, 0.84, 0.55) * (topSunRim * 0.032 * sw * (0.35 + 0.65 * newLuma));
  }

  // Optional global user color profile (if selected)
  if (u_colorProfile > 0.5) {
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    if (u_colorProfile < 1.5) {
      col = mix(vec3(lum), col, 1.14);
    } else if (u_colorProfile < 2.5) {
      col = mix(vec3(lum), col, 1.08) * vec3(1.04, 1.01, 0.95);
    } else {
      col = mix(vec3(lum), col, 1.20);
    }
  }

  // 3. Luminous HD-2D Highlight Bloom (isolated bright-pass, attenuated on UI text strokes)
  if (u_bloomStrength > 0.001) {
    vec3 bloomLin = toLinear(texture2D(u_bloomTex, v_uv).rgb);
    col += bloomLin * (u_bloomStrength * (1.0 - textEdgeHint * 0.65) * vec3(1.05, 0.99, 0.90));
  }

  // 4. Subtle 3D Drifting Golden Forest Dust Motes / Fireflies
  if (u_particles > 0.001) {
    float aspect = u_dstSize.x / max(1.0, u_dstSize.y);
    col += renderDustMotes(v_uv, aspect, u_time) * u_particles;
  }

  // 5. Cinematic Octopath Diorama Lens Vignette (multiplicative in linear space — deepens corners!)
  if (u_vignette > 0.001) {
    vec2 d = (v_uv - 0.5) * vec2(1.08, 1.14);
    float r2 = dot(d, d);
    float vig = 1.0 - smoothstep(0.14, 0.68, r2) * u_vignette;
    col *= clamp(vig, 0.22, 1.0);
  }

  gl_FragColor = vec4(toSrgb(clamp(col, 0.0, 1.0)), 1.0);
}
`.trim();

