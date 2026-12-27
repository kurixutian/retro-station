// ============================================================================
// Tier 2 Depth-Aware 2.5D Composite Shader (GLSL ES 1.00 — WebGL2 & WebGL1)
// Strictly uses supplied depth/mask/normal textures. Zero screen-Y heuristics.
// ============================================================================

const FRAG_PRECISION =
  '#ifdef GL_FRAGMENT_PRECISION_HIGH\n' +
  'precision highp float;\n' +
  '#else\n' +
  'precision mediump float;\n' +
  '#endif\n';

export const TIER2_COMPOSITE_FRAGMENT_SHADER =
  FRAG_PRECISION +
  'varying vec2 v_uv;\n' +
  'uniform sampler2D u_tex;\n' +
  'uniform sampler2D u_bloomTex;\n' +
  'uniform sampler2D u_dofBlurTex;\n' +
  'uniform sampler2D u_depthTex;\n' +
  'uniform sampler2D u_maskTex;\n' +
  'uniform sampler2D u_normalTex;\n' +
  'uniform vec2 u_gridSize;\n' +
  'uniform vec2 u_dstSize;\n' +
  'uniform float u_scalingMode;\n' +
  'uniform float u_sharpen;\n' +
  'uniform float u_bloom;\n' +
  'uniform float u_vignette;\n' +
  'uniform float u_colorProfile;\n' +
  'uniform float u_debugDepth;\n' +
  'uniform vec3 u_dofParams;\n' + // x=strength, y=focusDistance, z=focusRange
  'uniform float u_blurSprites;\n' +
  'uniform vec2 u_parallaxOffset;\n' +
  'uniform float u_fogStrength;\n' +
  'uniform vec3 u_fogColor;\n' +
  'uniform float u_lightStrength;\n' +
  'uniform vec3 u_lightDir;\n' +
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
  '  float sat=1.0;float con=1.0;vec3 wb=vec3(1.0);\n' +
  '  if(prof<1.5){sat=1.16;con=1.08;}\n' +
  '  else if(prof<2.5){sat=1.10;con=1.06;wb=vec3(1.03,1.00,0.94);}\n' +
  '  else{sat=1.24;con=1.14;}\n' +
  '  vec3 c=lin*wb;\n' +
  '  float l=dot(c,vec3(0.2126,0.7152,0.0722));\n' +
  '  c=max(mix(vec3(l),c,sat),vec3(0.0));\n' +
  '  float mid=0.18;\n' +
  '  return max((c-mid)*con+mid,vec3(0.0));\n' +
  '}\n' +
  'void main(){\n' +
  '  vec3 masks0=texture2D(u_maskTex,v_uv).rgb;\n' +
  '  float uiMask=masks0.r;\n' +
  '  float depth0=texture2D(u_depthTex,v_uv).r;\n' +
  '  if(u_debugDepth>0.5){\n' +
  '    vec3 dbg=vec3(1.0-depth0);\n' +
  '    dbg=mix(dbg,vec3(0.15,0.92,0.55),masks0.g*0.65);\n' +
  '    dbg=mix(dbg,vec3(0.95,0.28,0.32),uiMask*0.75);\n' +
  '    gl_FragColor=vec4(clamp(dbg,0.0,1.0),1.0);\n' +
  '    return;\n' +
  '  }\n' +
  '  vec2 pShift=u_parallaxOffset*(0.5-depth0)*(1.0-uiMask);\n' +
  '  vec2 uv=clamp(v_uv+pShift,vec2(0.0),vec2(1.0));\n' +
  '  float depth=texture2D(u_depthTex,uv).r;\n' +
  '  vec3 masks=texture2D(u_maskTex,uv).rgb;\n' +
  '  if(masks.r>0.5&&masks0.r<0.5){\n' +
  '    uv=v_uv;\n' +
  '    depth=depth0;\n' +
  '    masks=masks0;\n' +
  '  }\n' +
  '  uiMask=max(uiMask,masks.r);\n' +
  '  float spriteProtect=(u_blurSprites>0.5)?0.0:masks.g;\n' +
  '  vec3 c=sampleBase(uv);\n' +
  '  if(u_sharpen>0.001){\n' +
  '    vec2 px=1.0/max(u_gridSize,vec2(1.0));\n' +
  '    vec3 cN=sampleBase(clamp(uv+vec2(0.0,-px.y),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 cS=sampleBase(clamp(uv+vec2(0.0,px.y),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 cW=sampleBase(clamp(uv+vec2(-px.x,0.0),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 cE=sampleBase(clamp(uv+vec2(px.x,0.0),vec2(0.0),vec2(1.0)));\n' +
  '    vec3 avg=(cN+cS+cW+cE)*0.25;\n' +
  '    vec3 minC=min(c,min(min(cN,cS),min(cW,cE)));\n' +
  '    vec3 maxC=max(c,max(max(cN,cS),max(cW,cE)));\n' +
  '    c=clamp(c+(c-avg)*(u_sharpen*1.2),max(minC-0.03,vec3(0.0)),min(maxC+0.03,vec3(1.0)));\n' +
  '  }\n' +
  '  vec3 lin=pow(max(c,vec3(0.0)),vec3(2.2));\n' +
  '  if(u_dofParams.x>0.001){\n' +
  '    float fRange=max(u_dofParams.z,0.05);\n' +
  '    float coc=smoothstep(fRange*0.5,fRange*1.5,abs(depth-u_dofParams.y));\n' +
  '    coc*=(1.0-uiMask)*(1.0-spriteProtect);\n' +
  '    vec3 cBlur=texture2D(u_dofBlurTex,uv).rgb;\n' +
  '    vec3 blurLin=pow(max(cBlur,vec3(0.0)),vec3(2.2));\n' +
  '    lin=mix(lin,blurLin,clamp(coc*u_dofParams.x,0.0,0.5));\n' +
  '  }\n' +
  '  if(u_lightStrength>0.001){\n' +
  '    vec3 nTex=texture2D(u_normalTex,uv).rgb*2.0-1.0;\n' +
  '    vec3 n=normalize(vec3(nTex.xy,max(nTex.z,0.1)));\n' +
  '    vec3 lDir=normalize(u_lightDir);\n' +
  '    float ndl=clamp(dot(n,lDir),0.0,1.0);\n' +
  '    float flatNdl=clamp(lDir.z,0.2,1.0);\n' +
  '    float lightFactor=1.0+(ndl-flatNdl)*u_lightStrength*1.35*(1.0-uiMask);\n' +
  '    lin*=max(lightFactor,0.4);\n' +
  '  }\n' +
  '  lin=applyColorProfile(lin,u_colorProfile);\n' +
  '  if(u_bloom>0.001){\n' +
  '    vec3 blSrgb=texture2D(u_bloomTex,uv).rgb;\n' +
  '    lin+=pow(max(blSrgb,vec3(0.0)),vec3(2.2))*u_bloom;\n' +
  '  }\n' +
  '  if(u_fogStrength>0.001){\n' +
  '    float fogFactor=smoothstep(0.25,0.95,depth)*u_fogStrength*(1.0-uiMask);\n' +
  '    vec3 fogLin=pow(clamp(u_fogColor,0.0,1.0),vec3(2.2));\n' +
  '    lin=mix(lin,fogLin,clamp(fogFactor,0.0,0.65));\n' +
  '  }\n' +
  '  if(u_vignette>0.001){\n' +
  '    vec2 vc=v_uv-0.5;\n' +
  '    float vig=1.0-smoothstep(0.32,0.85,dot(vc,vc)*1.45)*u_vignette;\n' +
  '    lin*=vig;\n' +
  '  }\n' +
  '  vec3 srgb=pow(clamp(lin,0.0,1.0),vec3(1.0/2.2));\n' +
  '  gl_FragColor=vec4(clamp(srgb,0.0,1.0),1.0);\n' +
  '}';
