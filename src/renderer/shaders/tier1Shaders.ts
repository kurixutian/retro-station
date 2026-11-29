// ============================================================================
// Tier 1 Universal Pixel Enhancement GLSL Shaders (GLSL ES 1.00 — WebGL2 & WebGL1)
// Color Contract:
//   Input u_tex: sRGB [0..1] RGBA8 from EmulatorJS core canvas
//   Bright-pass FBO: sRGB-encoded thresholded highlights (avoids 8-bit linear banding)
//   Working space (when grading or bloom active): Linear RGB (gamma 2.2)
//   Output: sRGB [0..1] converted once at pass end. Exact pass-through when neutral.
// ============================================================================

const FRAG_PRECISION =
  '#ifdef GL_FRAGMENT_PRECISION_HIGH\n' +
  'precision highp float;\n' +
  '#else\n' +
  'precision mediump float;\n' +
  '#endif\n';

export const TIER1_VERTEX_SHADER =
  'attribute vec2 a_pos;\n' +
  'varying vec2 v_uv;\n' +
  'void main(){\n' +
  '  v_uv=a_pos*0.5+0.5;\n' +
  '  gl_Position=vec4(a_pos,0.0,1.0);\n' +
  '}';

export const TIER1_BRIGHT_PASS_FRAGMENT_SHADER =
  FRAG_PRECISION +
  'varying vec2 v_uv;\n' +
  'uniform sampler2D u_tex;\n' +
  'void main(){\n' +
  '  vec3 srgb=texture2D(u_tex,v_uv).rgb;\n' +
  '  vec3 lin=pow(max(srgb,vec3(0.0)),vec3(2.2));\n' +
  '  float l=dot(lin,vec3(0.2126,0.7152,0.0722));\n' +
  '  float w=smoothstep(0.60,0.92,l);\n' +
  '  vec3 brightSrgb=pow(max(lin*w,vec3(0.0)),vec3(1.0/2.2));\n' +
  '  gl_FragColor=vec4(clamp(brightSrgb,0.0,1.0),1.0);\n' +
  '}';

export const TIER1_BLUR_FRAGMENT_SHADER =
  FRAG_PRECISION +
  'varying vec2 v_uv;\n' +
  'uniform sampler2D u_tex;\n' +
  'uniform vec2 u_dir;\n' +
  'void main(){\n' +
  '  vec4 sum=vec4(0.0);\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv-u_dir*4.0,vec2(0.0),vec2(1.0)))*0.05;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv-u_dir*3.0,vec2(0.0),vec2(1.0)))*0.09;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv-u_dir*2.0,vec2(0.0),vec2(1.0)))*0.12;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv-u_dir*1.0,vec2(0.0),vec2(1.0)))*0.15;\n' +
  '  sum+=texture2D(u_tex,v_uv)*0.18;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv+u_dir*1.0,vec2(0.0),vec2(1.0)))*0.15;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv+u_dir*2.0,vec2(0.0),vec2(1.0)))*0.12;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv+u_dir*3.0,vec2(0.0),vec2(1.0)))*0.09;\n' +
  '  sum+=texture2D(u_tex,clamp(v_uv+u_dir*4.0,vec2(0.0),vec2(1.0)))*0.05;\n' +
  '  gl_FragColor=sum;\n' +
  '}';

export const TIER1_COMPOSITE_FRAGMENT_SHADER =
  FRAG_PRECISION +
  'varying vec2 v_uv;\n' +
  'uniform sampler2D u_tex;\n' +
  'uniform sampler2D u_bloomTex;\n' +
  'uniform vec2 u_gridSize;\n' +
  'uniform vec2 u_dstSize;\n' +
  'uniform float u_scalingMode;\n' +
  'uniform float u_sharpen;\n' +
  'uniform float u_bloom;\n' +
  'uniform float u_vignette;\n' +
  'uniform float u_colorProfile;\n' +
  'vec2 sharpBilinearUv(vec2 uv){\n' +
  '  vec2 sc=max(u_dstSize/max(u_gridSize,vec2(1.0)),vec2(1.0));\n' +
  '  vec2 tc=uv*u_gridSize-0.5;\n' +
  '  vec2 fl=floor(tc);\n' +
  '  vec2 fr=tc-fl;\n' +
  '  vec2 aa=clamp((fr-0.5)*sc+0.5,0.0,1.0);\n' +
  '  return clamp((fl+aa+0.5)/u_gridSize,vec2(0.0),vec2(1.0));\n' +
  '}\n' +
  'vec3 sampleBase(vec2 uv){\n' +
  '  vec2 suv=(u_scalingMode>0.5)?sharpBilinearUv(uv):uv;\n' +
  '  return texture2D(u_tex,suv).rgb;\n' +
  '}\n' +
  'vec3 applyColorProfile(vec3 lin,float prof){\n' +
  '  if(prof<0.5)return lin;\n' +
  '  float sat=1.0;\n' +
  '  float con=1.0;\n' +
  '  vec3 wb=vec3(1.0);\n' +
  '  if(prof<1.5){sat=1.16;con=1.08;}\n' +
  '  else if(prof<2.5){sat=1.10;con=1.06;wb=vec3(1.03,1.00,0.94);}\n' +
  '  else{sat=1.24;con=1.14;}\n' +
  '  vec3 c=lin*wb;\n' +
  '  float l=dot(c,vec3(0.2126,0.7152,0.0722));\n' +
  '  c=max(mix(vec3(l),c,sat),vec3(0.0));\n' +
  '  float mid=0.18;\n' +
  '  c=max((c-mid)*con+mid,vec3(0.0));\n' +
  '  return c;\n' +
  '}\n' +
  'void main(){\n' +
  '  vec3 c=sampleBase(v_uv);\n' +
  '  if(u_sharpen>0.001){\n' +
  '    vec2 px=1.0/max(u_gridSize,vec2(1.0));\n' +
  '    vec3 cN=sampleBase(clamp(v_uv+vec2(0.0,-px.y),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 cS=sampleBase(clamp(v_uv+vec2(0.0,px.y),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 cW=sampleBase(clamp(v_uv+vec2(-px.x,0.0),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 cE=sampleBase(clamp(v_uv+vec2(px.x,0.0),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 avg=(cN+cS+cW+cE)*0.25;\n' +
  '    vec3 minC=min(c,min(min(cN,cS),min(cW,cE)));\n' +
  '    vec3 maxC=max(c,max(max(cN,cS),max(cW,cE)));\n' +
  '    c=clamp(c+(c-avg)*(u_sharpen*1.2),max(minC-0.03,vec3(0.0)),min(maxC+0.03,vec3(1.0)));\n' +
  '  }\n' +
  '  if(u_bloom<=0.001&&u_colorProfile<0.5&&u_vignette<=0.001){\n' +
  '    gl_FragColor=vec4(clamp(c,0.0,1.0),1.0);\n' +
  '    return;\n' +
  '  }\n' +
  '  vec3 lin=pow(max(c,vec3(0.0)),vec3(2.2));\n' +
  '  lin=applyColorProfile(lin,u_colorProfile);\n' +
  '  if(u_bloom>0.001){\n' +
  '    vec3 blSrgb=texture2D(u_bloomTex,v_uv).rgb;\n' +
  '    vec3 blLin=pow(max(blSrgb,vec3(0.0)),vec3(2.2));\n' +
  '    lin+=blLin*u_bloom;\n' +
  '  }\n' +
  '  vec3 srgb=pow(clamp(lin,0.0,1.0),vec3(1.0/2.2));\n' +
  '  if(u_vignette>0.001){\n' +
  '    vec2 vc=v_uv-0.5;\n' +
  '    float vig=1.0-smoothstep(0.32,0.85,dot(vc,vc)*1.45)*u_vignette;\n' +
  '    srgb*=vig;\n' +
  '  }\n' +
  '  gl_FragColor=vec4(clamp(srgb,0.0,1.0),1.0);\n' +
  '}';
