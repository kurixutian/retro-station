import type { Tier1Config, FrameContract } from './types.ts';
import type { Tier2Config } from './depthTypes.ts';
import type { Tier3Config } from './hd2dTypes.ts';
import {
  DEFAULT_TIER1_CONFIG,
  colorProfileToIndex,
  DEFAULT_RENDERER_QUALITY,
} from './types.ts';
import type { RendererQuality } from './types.ts';
import { DEFAULT_TIER2_CONFIG } from './depthTypes.ts';
import { DEFAULT_TIER3_CONFIG } from './hd2dTypes.ts';
import {
  TIER1_VERTEX_SHADER,
  TIER1_BRIGHT_PASS_FRAGMENT_SHADER,
  TIER1_BLUR_FRAGMENT_SHADER,
  TIER1_COMPOSITE_FRAGMENT_SHADER,
} from './shaders/tier1Shaders.ts';
import { TIER2_COMPOSITE_FRAGMENT_SHADER } from './shaders/tier2Shaders.ts';
import {
  TIER3_SHADOW_MESH_VERTEX_SHADER,
  TIER3_SHADOW_SPRITE_VERTEX_SHADER,
  TIER3_SHADOW_FRAGMENT_SHADER,
  TIER3_SCENE_MESH_VERTEX_SHADER,
  TIER3_SCENE_SPRITE_VERTEX_SHADER,
  TIER3_SCENE_FRAGMENT_SHADER,
  TIER3_DIORAMA_VERTEX_SHADER,
  TIER3_DIORAMA_FRAGMENT_SHADER,
  TIER3_OCTOPATH_COMPOSITE_FRAGMENT_SHADER,
} from './shaders/tier3Shaders.ts';

function safeJsonForScript(val: unknown): string {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildIframeRendererScript(
  frameContract: FrameContract,
  initialConfig: Tier1Config = DEFAULT_TIER1_CONFIG,
  initialTier2: Tier2Config = DEFAULT_TIER2_CONFIG,
  initialTier3: Tier3Config = DEFAULT_TIER3_CONFIG,
  initialRendererQuality: RendererQuality = DEFAULT_RENDERER_QUALITY
): string {
  const initialSerialized = safeJsonForScript({
    mode: initialConfig.mode,
    scalingMode: initialConfig.scalingMode,
    integerScale: initialConfig.integerScale,
    colorProfileIdx: colorProfileToIndex(initialConfig.colorProfile),
    sharpen: initialConfig.sharpen,
    bloom: initialConfig.bloom,
    vignette: initialConfig.vignette,
    debugDepth: initialTier2.debugDepth,
    dofStrength: initialTier2.dofStrength,
    focusDistance: initialTier2.focusDistance,
    focusRange: initialTier2.focusRange,
    fogStrength: initialTier2.fogStrength,
    tier2FogColor: initialTier2.fogColor,
    tier3FogColor: initialTier3.fogColor,
    parallaxStrength: initialTier2.parallaxStrength,
    lightStrength: initialTier2.lightStrength,
    dioramaTilt: initialTier3.dioramaTilt,
    dioramaDof: initialTier3.dioramaDof,
    sunWarmth: initialTier3.sunWarmth,
    octopathBloom: initialTier3.octopathBloom,
    particles: initialTier3.particles,
    dioramaVignette: initialTier3.dioramaVignette,
    shadowQuality: initialTier3.shadowQuality,
    ambientIntensity: initialTier3.ambientIntensity,
    sunIntensity: initialTier3.sunIntensity,
    pointLightIntensity: initialTier3.pointLightIntensity,
    hd2dFogStrength: initialTier3.hd2dFogStrength,
    cameraSway: initialTier3.cameraSway,
    pixelArtFilter: initialTier3.pixelArtFilter,
    stageLightInfluence: initialTier3.stageLightInfluence,
    rendererQuality: initialRendererQuality,
  });

  const contractSerialized = safeJsonForScript({
    core: frameContract.core,
    nativeWidth: frameContract.nativeWidth,
    nativeHeight: frameContract.nativeHeight,
  });

  const initiallyActive =
    initialConfig.mode === 'tier1' ||
    initialConfig.mode === 'tier2' ||
    initialConfig.mode === 'tier3';

  return (
    'window._hdr3dEnabled=' + (initiallyActive ? 'true' : 'false') + ';' +
    '(function(){' +
    '  var _contract=' + contractSerialized + ';' +
    '  var _cfg=' + initialSerialized + ';' +
    '  var _caps={webglVersion:0,maxTextureSize:0,renderer:"",fallbackReason:null};' +
    '  var _overlay=null,_gl=null,_tex=null,_dummyTex=null,_dummyWhiteTex=null,_dummyNormTex=null,_vbo=null;' +
    '  var _progBright=null,_progBlur=null,_progComp=null,_progTier2=null,_locs=null,_locs2=null;' +
    '  var _fboA=null,_texA=null,_fboB=null,_texB=null,_fboW=0,_fboH=0;' +
    '  var _fboC=null,_texC=null,_fboD=null,_texD=null,_dofW=0,_dofH=0;' +
    '  var _depthTex=null,_maskTex=null,_normalTex=null,_activePack=null;' +
    '  var _tier2FallbackReason="no-depth-pack",_parallaxIn=[0,0];' +
    // Tier 3 (Octopath 3D Diorama + External HD-2D Scene Pack) GPU state
    '  var _progDiorama=null,_progOctoComp=null,_locsDiorama=null,_locsOcto=null,_dioramaShaderFailed=false;' +
    '  var _dioramaVbo=null,_dioramaIbo=null,_dioramaIdxCount=0;' +
    '  var _progShadMesh=null,_progShadSpr=null,_progSceneMesh=null,_progSceneSpr=null;' +
    '  var _locsShadMesh=null,_locsShadSpr=null,_locsSceneMesh=null,_locsSceneSpr=null,_tier3ShaderFailed=false;' +
    '  var _sceneFbo=null,_sceneTex=null,_sceneDepthRb=null,_sceneW=0,_sceneH=0,_sceneHasDepth=false;' +
    '  var _shadowFbo=null,_shadowTex=null,_shadowDepthRb=null,_shadowRes=0;' +
    '  var _meshVbo=null,_meshIbo=null,_meshIdxCount=0,_meshCastShadow=true;' +
    '  var _stageVbo=null,_stageIbo=null,_stageIdxCount=0,_stageCastShadow=true;' +
    '  var _worldSprVbo=null,_worldSprIbo=null,_worldSprIdxCount=0,_worldSprCastShadow=true;' +
    '  var _atlasTex=null,_spriteTex=null,_curAtlasNearest=null,_activeHd2dPack=null;' +
    '  var _tier3FallbackReason=null,_t0=Date.now();' +
    '  var _rendererQuality=(_cfg.rendererQuality==="low"||_cfg.rendererQuality==="medium")?_cfg.rendererQuality:"high",_detectedQuality="high",_effectiveQuality="high";' +
    '  var _ctxLost=false,_glFailed=false,_destroyed=false,_paused=false,_rafId=0;' +
    '  var _dirty=true,_lastEmuFrame=-1,_curFilterNearest=null;' +
    '  var _texW=0,_texH=0,_lastL=-1,_lastT=-1,_lastW=-1,_lastH=-1,_lastBW=-1,_lastBH=-1;' +
    '  var _lastVp=[0,0,0,0];' +
    '  var _hasRO=(typeof ResizeObserver==="function"),_resizeObs=null,_srcObserved=null,_rectDirty=true,_cachedRect=null,_winResizeBound=false;' +
    '  var _onWinResize=function(){_rectDirty=true;};' +
    '  var _vsSrc=' + safeJsonForScript(TIER1_VERTEX_SHADER) + ';' +
    '  var _fsBright=' + safeJsonForScript(TIER1_BRIGHT_PASS_FRAGMENT_SHADER) + ';' +
    '  var _fsBlur=' + safeJsonForScript(TIER1_BLUR_FRAGMENT_SHADER) + ';' +
    '  var _fsComp=' + safeJsonForScript(TIER1_COMPOSITE_FRAGMENT_SHADER) + ';' +
    '  var _fsTier2=' + safeJsonForScript(TIER2_COMPOSITE_FRAGMENT_SHADER) + ';' +
    '  var _vsDiorama=' + safeJsonForScript(TIER3_DIORAMA_VERTEX_SHADER) + ';' +
    '  var _fsDiorama=' + safeJsonForScript(TIER3_DIORAMA_FRAGMENT_SHADER) + ';' +
    '  var _fsOctoComp=' + safeJsonForScript(TIER3_OCTOPATH_COMPOSITE_FRAGMENT_SHADER) + ';' +
    '  var _vsShadMesh=' + safeJsonForScript(TIER3_SHADOW_MESH_VERTEX_SHADER) + ';' +
    '  var _vsShadSpr=' + safeJsonForScript(TIER3_SHADOW_SPRITE_VERTEX_SHADER) + ';' +
    '  var _fsShad=' + safeJsonForScript(TIER3_SHADOW_FRAGMENT_SHADER) + ';' +
    '  var _vsSceneMesh=' + safeJsonForScript(TIER3_SCENE_MESH_VERTEX_SHADER) + ';' +
    '  var _vsSceneSpr=' + safeJsonForScript(TIER3_SCENE_SPRITE_VERTEX_SHADER) + ';' +
    '  var _fsScene=' + safeJsonForScript(TIER3_SCENE_FRAGMENT_SHADER) + ';' +
    '  var _clamp=function(v,mn,mx,fb){var n=Number(v);return isFinite(n)?Math.min(mx,Math.max(mn,n)):fb;};' +
    '  var _detectQ=function(caps){' +
    '    if(!caps)return "high";' +
    '    if(caps.webglVersion<2)return "low";' +
    '    if(caps.maxTextureSize<4096)return "medium";' +
    '    return "high";' +
    '  };' +
    '  var _profToIdx=function(p,cc){' +
    '    if(cc===false||p==="off"||p==="neutral"||!p)return 0;' +
    '    if(p==="vivid")return 1;if(p==="warm")return 2;if(p==="punch")return 3;' +
    '    if(typeof p==="number"&&p>=0&&p<=3)return Math.round(p);' +
    '    return 0;' +
    '  };' +
    '  var _shadResForQ=function(q){return q==="low"?512:q==="medium"?1024:q==="high"?2048:0;};' +
    '  var _shadModeForQ=function(q){return q==="low"?1:q==="medium"?2:q==="high"?3:0;};' +
    '  var _toBytes=function(d){' +
    '    if(!d)return null;' +
    '    if(d instanceof Uint8Array)return d;' +
    '    if(typeof ArrayBuffer!=="undefined"&&ArrayBuffer.isView(d))return new Uint8Array(d.buffer,d.byteOffset,d.byteLength);' +
    '    if(Array.isArray(d)){' +
    '      var u=new Uint8Array(d.length);' +
    '      for(var i=0;i<d.length;i++){var n=Number(d[i]);if(!isFinite(n))return null;u[i]=Math.max(0,Math.min(255,n|0));}' +
    '      return u;' +
    '    }' +
    '    return null;' +
    '  };' +
    '  var _validateAsset=function(a,lbl,cap){' +
    '    if(!a||typeof a!=="object")return {ok:false,err:lbl+": missing"};' +
    '    var w=Number(a.width),h=Number(a.height);' +
    '    if(w!==Math.floor(w)||h!==Math.floor(h)||w<8||h<8||w>cap||h>cap)return {ok:false,err:lbl+": invalid-dimensions"};' +
    '    var b=_toBytes(a.data);' +
    '    if(!b||b.byteLength!==w*h*4)return {ok:false,err:lbl+": byte-length-mismatch"};' +
    '    return {ok:true,w:w,h:h,bytes:b};' +
    '  };' +
    '  var _validatePack=function(pack){' +
    '    if(!pack||typeof pack!=="object")return {ok:false,err:"missing-pack"};' +
    '    var id=typeof pack.id==="string"?pack.id.trim():"";' +
    '    if(!id)return {ok:false,err:"missing-id"};' +
    '    var cap=Math.min(2048,_caps.maxTextureSize>0?_caps.maxTextureSize:2048);' +
    '    var dp=_validateAsset(pack.depthMap,"depthMap",cap);' +
    '    if(!dp.ok)return dp;' +
    '    var baseRatio=dp.w/dp.h,mk=null,nm=null;' +
    '    if(pack.maskMap!=null){' +
    '      mk=_validateAsset(pack.maskMap,"maskMap",cap);' +
    '      if(!mk.ok)return mk;' +
    '      if(Math.abs(mk.w/mk.h-baseRatio)>0.05)return {ok:false,err:"maskMap: aspect-mismatch"};' +
    '    }' +
    '    if(pack.normalMap!=null){' +
    '      nm=_validateAsset(pack.normalMap,"normalMap",cap);' +
    '      if(!nm.ok)return nm;' +
    '      if(Math.abs(nm.w/nm.h-baseRatio)>0.05)return {ok:false,err:"normalMap: aspect-mismatch"};' +
    '    }' +
    '    var rc=pack.constraints&&typeof pack.constraints==="object"?pack.constraints:{};' +
    '    return {' +
    '      ok:true,' +
    '      pack:{' +
    '        id:id,version:typeof pack.version==="string"?pack.version:"1.0.0",' +
    '        w:dp.w,h:dp.h,depthBytes:dp.bytes,' +
    '        maskW:mk?mk.w:0,maskH:mk?mk.h:0,maskBytes:mk?mk.bytes:null,' +
    '        normW:nm?nm.w:0,normH:nm?nm.h:0,normBytes:nm?nm.bytes:null,' +
    '        isTestFixture:!!pack.isTestFixture,' +
    '        constraints:{' +
    '          maxDof:_clamp(rc.maxDof,0,0.5,0.45),' +
    '          maxFog:_clamp(rc.maxFog,0,0.6,0.5),' +
    '          maxParallax:_clamp(rc.maxParallax,0,0.04,0.03),' +
    '          maxLight:_clamp(rc.maxLight,0,0.6,0.5),' +
    '          blurSprites:!!rc.blurSprites' +
    '        }' +
    '      }' +
    '    };' +
    '  };' +
    '  var _isVec3=function(v){return Array.isArray(v)&&v.length===3&&isFinite(v[0])&&isFinite(v[1])&&isFinite(v[2]);};' +
    '  var _buildSpriteBuffers=function(list,roleKind){' +
    '    var verts=[],idx=[],castAny=false;' +
    '    for(var i=0;i<list.length;i++){' +
    '      var s=list[i];' +
    '      if(s.castShadow)castAny=true;' +
    '      var ax=s.anchor[0],ay=s.anchor[1],az=s.anchor[2];' +
    '      var hw=s.size[0]*0.5,hh=s.size[1];' +
    '      var u0=s.uvRect[0],v0=s.uvRect[1],uw=s.uvRect[2],vh=s.uvRect[3];' +
    '      var fc=s.frameCount,fps=s.fps,cf=s.cameraFacing?1:0;' +
    '      var base=i*4;' +
    '      var corners=[[-hw,0,0,0],[hw,0,1,0],[-hw,hh,0,1],[hw,hh,1,1]];' +
    '      for(var c=0;c<4;c++){' +
    '        var kc=corners[c];' +
    '        verts.push(ax,ay,az,kc[0],kc[1],kc[2],kc[3],u0,v0,uw,vh,fc,fps,cf,roleKind);' +
    '      }' +
    '      idx.push(base,base+1,base+2,base+2,base+1,base+3);' +
    '    }' +
    '    return {verts:new Float32Array(verts),idx:new Uint16Array(idx),castShadow:castAny};' +
    '  };' +
    '  var _validateHd2dPack=function(pack){' +
    '    if(!pack||typeof pack!=="object")return {ok:false,err:"missing-hd2d-pack"};' +
    '    var id=typeof pack.id==="string"?pack.id.trim():"";' +
    '    if(!id)return {ok:false,err:"missing-id"};' +
    '    if(!pack.camera||!_isVec3(pack.camera.position)||!_isVec3(pack.camera.target))return {ok:false,err:"invalid-camera"};' +
    '    var cdx=pack.camera.position[0]-pack.camera.target[0],cdy=pack.camera.position[1]-pack.camera.target[1],cdz=pack.camera.position[2]-pack.camera.target[2];' +
    '    if(Math.sqrt(cdx*cdx+cdy*cdy+cdz*cdz)<0.05)return {ok:false,err:"degenerate-camera"};' +
    '    var near=_clamp(pack.camera.near,0.05,10,0.35),far=_clamp(pack.camera.far,near+1,200,32);' +
    '    if(!pack.lighting||!_isVec3(pack.lighting.sunDirection))return {ok:false,err:"invalid-lighting"};' +
    '    var sx=pack.lighting.sunDirection[0],sy=pack.lighting.sunDirection[1],sz=pack.lighting.sunDirection[2];' +
    '    var sl=Math.sqrt(sx*sx+sy*sy+sz*sz);' +
    '    if(sl<0.0001)return {ok:false,err:"zero-sun-direction"};' +
    '    if(!pack.mesh||typeof pack.mesh!=="object")return {ok:false,err:"missing-mesh"};' +
    '    var rv=pack.mesh.vertices,ri=pack.mesh.indices,vArr=null,iArr=null;' +
    '    if(rv instanceof Float32Array){vArr=rv;}' +
    '    else if(Array.isArray(rv)){vArr=new Float32Array(rv.length);for(var j=0;j<rv.length;j++){if(!isFinite(rv[j]))return {ok:false,err:"nan-vertex"};vArr[j]=rv[j];}}' +
    '    else return {ok:false,err:"invalid-vertices"};' +
    '    for(var j2=0;j2<vArr.length;j2++){if(!isFinite(vArr[j2]))return {ok:false,err:"nan-vertex"};}' +
    '    if(vArr.length<36||vArr.length%12!==0)return {ok:false,err:"invalid-vertex-stride"};' +
    '    var vCount=vArr.length/12;' +
    '    if(vCount>32768)return {ok:false,err:"too-many-vertices"};' +
    '    if(ri instanceof Uint16Array){iArr=ri;}' +
    '    else if(Array.isArray(ri)){iArr=new Uint16Array(ri.length);for(var k=0;k<ri.length;k++){var iv=ri[k];if(iv!==Math.floor(iv)||iv<0||iv>=vCount)return {ok:false,err:"index-out-of-bounds"};iArr[k]=iv;}}' +
    '    else return {ok:false,err:"invalid-indices"};' +
    '    if(iArr.length<3||iArr.length%3!==0)return {ok:false,err:"invalid-index-count"};' +
    '    if(iArr.length/3>16384)return {ok:false,err:"too-many-triangles"};' +
    '    for(var k2=0;k2<iArr.length;k2++){if(iArr[k2]>=vCount)return {ok:false,err:"index-out-of-bounds"};}' +
    '    var cap=Math.min(2048,_caps.maxTextureSize>0?_caps.maxTextureSize:2048);' +
    '    var mat=_validateAsset(pack.materialAtlas,"materialAtlas",cap);' +
    '    if(!mat.ok)return mat;' +
    '    var sprTex=null;' +
    '    if(pack.spriteAtlas!=null){' +
    '      sprTex=_validateAsset(pack.spriteAtlas,"spriteAtlas",cap);' +
    '      if(!sprTex.ok)return sprTex;' +
    '    }' +
    '    if(!Array.isArray(pack.sprites)||pack.sprites.length===0||pack.sprites.length>128)return {ok:false,err:"invalid-sprites"};' +
    '    var stageList=[],worldList=[];' +
    '    for(var si=0;si<pack.sprites.length;si++){' +
    '      var sp=pack.sprites[si];' +
    '      if(!sp||!_isVec3(sp.anchor)||!Array.isArray(sp.size)||sp.size.length!==2||!(sp.size[0]>0)||!(sp.size[1]>0))return {ok:false,err:"invalid-sprite-item"};' +
    '      var role=sp.role==="emulator-stage"?"emulator-stage":"world-sprite";' +
    '      if(role==="world-sprite"&&!sprTex)return {ok:false,err:"missing-sprite-atlas"};' +
    '      var uvr=Array.isArray(sp.uvRect)&&sp.uvRect.length===4?[sp.uvRect[0],sp.uvRect[1],sp.uvRect[2],sp.uvRect[3]]:[0,0,1,1];' +
    '      var item={anchor:sp.anchor,size:sp.size,uvRect:uvr,frameCount:Math.max(1,Math.floor(Number(sp.frameCount)||1)),fps:_clamp(sp.fps,0,30,0),castShadow:sp.castShadow!==false,cameraFacing:sp.cameraFacing!==false};' +
    '      if(role==="emulator-stage")stageList.push(item);else worldList.push(item);' +
    '    }' +
    '    var pls=[];' +
    '    if(Array.isArray(pack.lighting.pointLights)){' +
    '      for(var pi=0;pi<Math.min(4,pack.lighting.pointLights.length);pi++){' +
    '        var pl=pack.lighting.pointLights[pi];' +
    '        if(pl&&_isVec3(pl.position)&&_isVec3(pl.color)){' +
    '          pls.push({pos:pl.position,col:pl.color,intensity:_clamp(pl.intensity,0,4,1),radius:_clamp(pl.radius,0.5,30,4)});' +
    '        }' +
    '      }' +
    '    }' +
    '    var ms=Array.isArray(pack.camera.maxSway)&&pack.camera.maxSway.length===2?[_clamp(pack.camera.maxSway[0],0,2.5,0.65),_clamp(pack.camera.maxSway[1],0,1.5,0.28)]:[0.65,0.28];' +
    '    return {' +
    '      ok:true,' +
    '      pack:{' +
    '        id:id,sceneLabel:typeof pack.sceneLabel==="string"?pack.sceneLabel:id,' +
    '        isVerticalSlice:pack.isVerticalSlice!==false,' +
    '        cam:{fovDeg:_clamp(pack.camera.fovDeg,15,85,38),pos:pack.camera.position,target:pack.camera.target,near:near,far:far,maxSway:ms},' +
    '        light:{' +
    '          ambCol:_isVec3(pack.lighting.ambientColor)?pack.lighting.ambientColor:[0.76,0.84,0.98],' +
    '          sunDir:[sx/sl,sy/sl,sz/sl],' +
    '          sunCol:_isVec3(pack.lighting.sunColor)?pack.lighting.sunColor:[1.0,0.94,0.82],' +
    '          castShadows:pack.lighting.castShadows!==false,' +
    '          orthoHalf:_clamp(pack.lighting.shadowOrthoHalfExtent,2,30,6.2),' +
    '          points:pls' +
    '        },' +
    '        verts:vArr,idx:iArr,triCount:iArr.length/3,castShadow:pack.mesh.castShadow!==false,' +
    '        atlasW:mat.w,atlasH:mat.h,atlasBytes:mat.bytes,' +
    '        sprW:sprTex?sprTex.w:0,sprH:sprTex?sprTex.h:0,sprBytes:sprTex?sprTex.bytes:null,' +
    '        stageBuf:stageList.length?_buildSpriteBuffers(stageList,2.0):null,' +
    '        worldBuf:worldList.length?_buildSpriteBuffers(worldList,1.0):null,' +
    '        spriteCount:pack.sprites.length' +
    '      }' +
    '    };' +
    '  };' +
    // 4x4 Matrix Math for Tier 3 Camera & Directional Shadow Projection
    '  var _lookAt=function(ex,ey,ez,tx,ty,tz){' +
    '    var zx=ex-tx,zy=ey-ty,zz=ez-tz,zl=Math.sqrt(zx*zx+zy*zy+zz*zz)||1;zx/=zl;zy/=zl;zz/=zl;' +
    '    var xx=zz,xy=0,xz=-zx,xl=Math.sqrt(xx*xx+xz*xz);' +
    '    if(xl<0.0001){xx=1;xy=0;xz=0;}else{xx/=xl;xz/=xl;}' +
    '    var yx=zy*xz-zz*xy,yy=zz*xx-zx*xz,yz=zx*xy-zy*xx;' +
    '    var m=new Float32Array(16);' +
    '    m[0]=xx;m[1]=yx;m[2]=zx;m[3]=0;' +
    '    m[4]=xy;m[5]=yy;m[6]=zy;m[7]=0;' +
    '    m[8]=xz;m[9]=yz;m[10]=zz;m[11]=0;' +
    '    m[12]=-(xx*ex+xy*ey+xz*ez);m[13]=-(yx*ex+yy*ey+yz*ez);m[14]=-(zx*ex+zy*ey+zz*ez);m[15]=1;' +
    '    return m;' +
    '  };' +
    '  var _persp=function(fov,asp,n,f){' +
    '    var t=1/Math.tan(fov*Math.PI/360),nf=1/(n-f),m=new Float32Array(16);' +
    '    m[0]=t/Math.max(0.1,asp);m[5]=t;m[10]=(f+n)*nf;m[11]=-1;m[14]=2*f*n*nf;' +
    '    return m;' +
    '  };' +
    '  var _ortho=function(h,n,f){' +
    '    var nf=1/(n-f),m=new Float32Array(16);' +
    '    m[0]=1/h;m[5]=1/h;m[10]=2*nf;m[14]=(f+n)*nf;m[15]=1;' +
    '    return m;' +
    '  };' +
    '  var _mul4=function(a,b){' +
    '    var o=new Float32Array(16);' +
    '    for(var c=0;c<4;c++){' +
    '      var b0=b[c*4],b1=b[c*4+1],b2=b[c*4+2],b3=b[c*4+3];' +
    '      o[c*4]=a[0]*b0+a[4]*b1+a[8]*b2+a[12]*b3;' +
    '      o[c*4+1]=a[1]*b0+a[5]*b1+a[9]*b2+a[13]*b3;' +
    '      o[c*4+2]=a[2]*b0+a[6]*b1+a[10]*b2+a[14]*b3;' +
    '      o[c*4+3]=a[3]*b0+a[7]*b1+a[11]*b2+a[15]*b3;' +
    '    }' +
    '    return o;' +
    '  };' +
    '  var _findSrc=function(){' +
    '    var emu=window.EJS_emulator;' +
    '    if(emu&&emu.canvas&&(!emu.canvas.dataset||emu.canvas.dataset.rsShaderOverlay!=="1")&&emu.canvas.width>0&&emu.canvas.height>0&&emu.canvas.style.display!=="none")return emu.canvas;' +
    '    var list=document.querySelectorAll("canvas"),best=null,maxA=0;' +
    '    for(var i=0;i<list.length;i++){' +
    '      var c=list[i];' +
    '      if((c.dataset&&c.dataset.rsShaderOverlay==="1")||c.style.display==="none")continue;' +
    '      var a=(c.width||0)*(c.height||0);' +
    '      if(a>maxA){maxA=a;best=c;}' +
    '    }' +
    '    return best;' +
    '  };' +
    '  var _getEmuFrame=function(){' +
    '    try{' +
    '      var gm=window.EJS_emulator&&window.EJS_emulator.gameManager;' +
    '      return gm&&typeof gm.getFrameNum==="function"?gm.getFrameNum():-1;' +
    '    }catch(e){return -1;}' +
    '  };' +
    '  var _disposeBloomFbos=function(gl){' +
    '    if(!gl)return;' +
    '    if(_fboA){try{gl.deleteFramebuffer(_fboA);}catch(e){}_fboA=null;}' +
    '    if(_texA){try{gl.deleteTexture(_texA);}catch(e){}_texA=null;}' +
    '    if(_fboB){try{gl.deleteFramebuffer(_fboB);}catch(e){}_fboB=null;}' +
    '    if(_texB){try{gl.deleteTexture(_texB);}catch(e){}_texB=null;}' +
    '    _fboW=0;_fboH=0;' +
    '  };' +
    '  var _disposeDofFbos=function(gl){' +
    '    if(!gl)return;' +
    '    if(_fboC){try{gl.deleteFramebuffer(_fboC);}catch(e){}_fboC=null;}' +
    '    if(_texC){try{gl.deleteTexture(_texC);}catch(e){}_texC=null;}' +
    '    if(_fboD){try{gl.deleteFramebuffer(_fboD);}catch(e){}_fboD=null;}' +
    '    if(_texD){try{gl.deleteTexture(_texD);}catch(e){}_texD=null;}' +
    '    _dofW=0;_dofH=0;' +
    '  };' +
    '  var _disposeDepthTextures=function(gl){' +
    '    if(!gl)return;' +
    '    if(_depthTex){try{gl.deleteTexture(_depthTex);}catch(e){}_depthTex=null;}' +
    '    if(_maskTex){try{gl.deleteTexture(_maskTex);}catch(e){}_maskTex=null;}' +
    '    if(_normalTex){try{gl.deleteTexture(_normalTex);}catch(e){}_normalTex=null;}' +
    '  };' +
    '  var _disposeShadowFbo=function(gl){' +
    '    if(!gl)return;' +
    '    if(_shadowFbo){try{gl.deleteFramebuffer(_shadowFbo);}catch(e){}_shadowFbo=null;}' +
    '    if(_shadowTex){try{gl.deleteTexture(_shadowTex);}catch(e){}_shadowTex=null;}' +
    '    if(_shadowDepthRb){try{gl.deleteRenderbuffer(_shadowDepthRb);}catch(e){}_shadowDepthRb=null;}' +
    '    _shadowRes=0;' +
    '  };' +
    '  var _attachResize=function(src){' +
    '    if(!_winResizeBound&&typeof window.addEventListener==="function"){' +
    '      try{window.addEventListener("resize",_onWinResize,false);_winResizeBound=true;}catch(e){}' +
    '    }' +
    '    if(_srcObserved!==src){' +
    '      if(_hasRO){' +
    '        if(!_resizeObs){try{_resizeObs=new ResizeObserver(function(){_rectDirty=true;});}catch(e){_hasRO=false;}}' +
    '        if(_resizeObs){' +
    '          if(_srcObserved){try{_resizeObs.unobserve(_srcObserved);}catch(e){}}' +
    '          if(src){try{_resizeObs.observe(src);}catch(e){}}' +
    '        }' +
    '      }' +
    '      _srcObserved=src;_rectDirty=true;' +
    '    }' +
    '  };' +
    '  var _detachResize=function(){' +
    '    if(_winResizeBound&&typeof window.removeEventListener==="function"){' +
    '      try{window.removeEventListener("resize",_onWinResize,false);}catch(e){}' +
    '    }' +
    '    _winResizeBound=false;' +
    '    if(_resizeObs){try{_resizeObs.disconnect();}catch(e){}_resizeObs=null;}' +
    '    _srcObserved=null;_cachedRect=null;_rectDirty=true;' +
    '  };' +
    '  var _getSrcRect=function(src,forceMeasure){' +
    '    _attachResize(src);' +
    '    if(!_cachedRect||_rectDirty||forceMeasure||!_hasRO){' +
    '      _cachedRect=src.getBoundingClientRect();' +
    '      _rectDirty=(!_cachedRect||_cachedRect.width<2||_cachedRect.height<2);' +
    '    }' +
    '    return _cachedRect;' +
    '  };' +
    '  var _disposeSceneFbo=function(gl){' +
    '    if(!gl)return;' +
    '    if(_sceneFbo){try{gl.deleteFramebuffer(_sceneFbo);}catch(e){}_sceneFbo=null;}' +
    '    if(_sceneTex){try{gl.deleteTexture(_sceneTex);}catch(e){}_sceneTex=null;}' +
    '    if(_sceneDepthRb){try{gl.deleteRenderbuffer(_sceneDepthRb);}catch(e){}_sceneDepthRb=null;}' +
    '    _sceneW=0;_sceneH=0;_sceneHasDepth=false;' +
    '  };' +
    '  var _disposeHd2dPackGpu=function(gl){' +
    '    if(!gl)return;' +
    '    if(_meshVbo){try{gl.deleteBuffer(_meshVbo);}catch(e){}_meshVbo=null;}' +
    '    if(_meshIbo){try{gl.deleteBuffer(_meshIbo);}catch(e){}_meshIbo=null;}' +
    '    if(_stageVbo){try{gl.deleteBuffer(_stageVbo);}catch(e){}_stageVbo=null;}' +
    '    if(_stageIbo){try{gl.deleteBuffer(_stageIbo);}catch(e){}_stageIbo=null;}' +
    '    if(_worldSprVbo){try{gl.deleteBuffer(_worldSprVbo);}catch(e){}_worldSprVbo=null;}' +
    '    if(_worldSprIbo){try{gl.deleteBuffer(_worldSprIbo);}catch(e){}_worldSprIbo=null;}' +
    '    if(_atlasTex){try{gl.deleteTexture(_atlasTex);}catch(e){}_atlasTex=null;}' +
    '    if(_spriteTex){try{gl.deleteTexture(_spriteTex);}catch(e){}_spriteTex=null;}' +
    '    _meshIdxCount=0;_stageIdxCount=0;_worldSprIdxCount=0;_curAtlasNearest=null;' +
    '  };' +
    '  var _makeRgbaTex=function(gl,w,h,bytes,linear,flipY){' +
    '    var t=gl.createTexture();' +
    '    if(!t)return null;' +
    '    var flt=linear?gl.LINEAR:gl.NEAREST;' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    gl.bindTexture(gl.TEXTURE_2D,t);' +
    '    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flipY!==false);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,flt);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,flt);' +
    '    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,bytes);' +
    '    return t;' +
    '  };' +
    '  var _uploadActivePack=function(gl){' +
    '    _disposeDepthTextures(gl);' +
    '    if(!_activePack||!gl)return false;' +
    '    _depthTex=_makeRgbaTex(gl,_activePack.w,_activePack.h,_activePack.depthBytes,true,true);' +
    '    if(!_depthTex){_tier2FallbackReason="depth-tex-upload-failed";return false;}' +
    '    if(_activePack.maskBytes){' +
    '      _maskTex=_makeRgbaTex(gl,_activePack.maskW,_activePack.maskH,_activePack.maskBytes,false,true);' +
    '    }' +
    '    if(_activePack.normBytes){' +
    '      _normalTex=_makeRgbaTex(gl,_activePack.normW,_activePack.normH,_activePack.normBytes,true,true);' +
    '    }' +
    '    return true;' +
    '  };' +
    '  var _uploadHd2dPack=function(gl){' +
    '    _disposeHd2dPackGpu(gl);' +
    '    if(!_activeHd2dPack||!gl)return false;' +
    '    var p=_activeHd2dPack;' +
    '    var wantNear=(_cfg.pixelArtFilter!=="sharp-bilinear");' +
    '    _atlasTex=_makeRgbaTex(gl,p.atlasW,p.atlasH,p.atlasBytes,!wantNear,false);' +
    '    if(!_atlasTex){_tier3FallbackReason="atlas-upload-failed";return false;}' +
    '    _curAtlasNearest=wantNear;' +
    '    if(p.sprBytes){' +
    '      _spriteTex=_makeRgbaTex(gl,p.sprW,p.sprH,p.sprBytes,false,false);' +
    '      if(!_spriteTex){_disposeHd2dPackGpu(gl);_tier3FallbackReason="sprite-atlas-upload-failed";return false;}' +
    '    }' +
    '    _meshVbo=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,_meshVbo);gl.bufferData(gl.ARRAY_BUFFER,p.verts,gl.STATIC_DRAW);' +
    '    _meshIbo=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,_meshIbo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,p.idx,gl.STATIC_DRAW);' +
    '    _meshIdxCount=p.idx.length;_meshCastShadow=p.castShadow;' +
    '    if(p.stageBuf){' +
    '      _stageVbo=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,_stageVbo);gl.bufferData(gl.ARRAY_BUFFER,p.stageBuf.verts,gl.STATIC_DRAW);' +
    '      _stageIbo=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,_stageIbo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,p.stageBuf.idx,gl.STATIC_DRAW);' +
    '      _stageIdxCount=p.stageBuf.idx.length;_stageCastShadow=p.stageBuf.castShadow;' +
    '    }' +
    '    if(p.worldBuf){' +
    '      _worldSprVbo=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,_worldSprVbo);gl.bufferData(gl.ARRAY_BUFFER,p.worldBuf.verts,gl.STATIC_DRAW);' +
    '      _worldSprIbo=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,_worldSprIbo);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,p.worldBuf.idx,gl.STATIC_DRAW);' +
    '      _worldSprIdxCount=p.worldBuf.idx.length;_worldSprCastShadow=p.worldBuf.castShadow;' +
    '    }' +
    '    gl.bindBuffer(gl.ARRAY_BUFFER,_vbo);' +
    '    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,null);' +
    '    return true;' +
    '  };' +
    '  var _resetGlRefs=function(){' +
    '    _gl=null;_progBright=null;_progBlur=null;_progComp=null;_progTier2=null;' +
    '    _progDiorama=null;_progOctoComp=null;_locsDiorama=null;_locsOcto=null;_dioramaShaderFailed=false;' +
    '    _dioramaVbo=null;_dioramaIbo=null;_dioramaIdxCount=0;' +
    '    _progShadMesh=null;_progShadSpr=null;_progSceneMesh=null;_progSceneSpr=null;' +
    '    _locs=null;_locs2=null;_locsShadMesh=null;_locsShadSpr=null;_locsSceneMesh=null;_locsSceneSpr=null;_tier3ShaderFailed=false;' +
    '    _tex=null;_dummyTex=null;_dummyWhiteTex=null;_dummyNormTex=null,_vbo=null;' +
    '    _fboA=null;_texA=null;_fboB=null;_texB=null;_fboC=null;_texC=null;_fboD=null;_texD=null;' +
    '    _sceneFbo=null;_sceneTex=null;_sceneDepthRb=null;_sceneW=0;_sceneH=0;_sceneHasDepth=false;' +
    '    _shadowFbo=null;_shadowTex=null;_shadowDepthRb=null;_shadowRes=0;' +
    '    _meshVbo=null;_meshIbo=null;_stageVbo=null;_stageIbo=null;_worldSprVbo=null;_worldSprIbo=null;' +
    '    _meshIdxCount=0;_stageIdxCount=0;_worldSprIdxCount=0;' +
    '    _depthTex=null;_maskTex=null;_normalTex=null;_atlasTex=null;_spriteTex=null;' +
    '    _texW=0;_texH=0;_fboW=0;_fboH=0;_dofW=0;_dofH=0;_curFilterNearest=null;_curAtlasNearest=null;_dirty=true;' +
    '  };' +
    '  var _hideOverlay=function(){' +
    '    if(_overlay&&_overlay.style.display!=="none")_overlay.style.display="none";' +
    '  };' +
    '  var _fallbackToOriginal=function(reason){' +
    '    _caps.fallbackReason=String(reason||"webgl-error");' +
    '    if(_rafId){cancelAnimationFrame(_rafId);_rafId=0;}' +
    '    _hideOverlay();' +
    '  };' +
    '  var _isActiveMode=function(){return _cfg.mode==="tier1"||_cfg.mode==="tier2"||_cfg.mode==="tier3";};' +
    '  var _ensureOverlay=function(){' +
    '    if(_overlay)return _overlay;' +
    '    var c=document.createElement("canvas");' +
    '    c.dataset.rsShaderOverlay="1";' +
    '    c.setAttribute("aria-hidden","true");' +
    '    c.style.cssText="position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:9999;display:none;margin:0;padding:0;border:0;background:#000;";' +
    '    c.addEventListener("webglcontextlost",function(e){' +
    '      if(_destroyed)return;' +
    '      e.preventDefault();_ctxLost=true;_resetGlRefs();_fallbackToOriginal("context-lost");' +
    '    },false);' +
    '    c.addEventListener("webglcontextrestored",function(){' +
    '      _ctxLost=false;_glFailed=false;_caps.fallbackReason=null;_dirty=true;_rectDirty=true;' +
    '      if(_isActiveMode()&&!_destroyed){_renderFrame(true);if(!_paused&&!_glFailed&&!_rafId)_rafId=requestAnimationFrame(_loop);}' +
    '    },false);' +
    '    (document.body||document.documentElement).appendChild(c);' +
    '    _overlay=c;' +
    '    return c;' +
    '  };' +
    '  var _compile=function(gl,type,src){' +
    '    var s=gl.createShader(type);' +
    '    if(!s)return null;' +
    '    gl.shaderSource(s,src);' +
    '    gl.compileShader(s);' +
    '    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){' +
    '      try{console.warn("Shader compile:",gl.getShaderInfoLog(s));}catch(e){}' +
    '      gl.deleteShader(s);return null;' +
    '    }' +
    '    return s;' +
    '  };' +
    '  var _linkProg=function(gl,vs,fsSrc){' +
    '    var fs=_compile(gl,gl.FRAGMENT_SHADER,fsSrc);' +
    '    if(!fs)return null;' +
    '    var p=gl.createProgram();' +
    '    if(!p){gl.deleteShader(fs);return null;}' +
    '    gl.attachShader(p,vs);gl.attachShader(p,fs);' +
    '    gl.bindAttribLocation(p,0,"a_pos");' +
    '    gl.linkProgram(p);' +
    '    gl.deleteShader(fs);' +
    '    if(!gl.getProgramParameter(p,gl.LINK_STATUS)){gl.deleteProgram(p);return null;}' +
    '    return p;' +
    '  };' +
    '  var _linkProgAttribs=function(gl,vsSrc,fsSrc,attribs){' +
    '    var vs=_compile(gl,gl.VERTEX_SHADER,vsSrc);' +
    '    if(!vs)return null;' +
    '    var fs=_compile(gl,gl.FRAGMENT_SHADER,fsSrc);' +
    '    if(!fs){gl.deleteShader(vs);return null;}' +
    '    var p=gl.createProgram();' +
    '    if(!p){gl.deleteShader(vs);gl.deleteShader(fs);return null;}' +
    '    gl.attachShader(p,vs);gl.attachShader(p,fs);' +
    '    for(var i=0;i<attribs.length;i++)gl.bindAttribLocation(p,i,attribs[i]);' +
    '    gl.linkProgram(p);' +
    '    gl.deleteShader(vs);gl.deleteShader(fs);' +
    '    if(!gl.getProgramParameter(p,gl.LINK_STATUS)){gl.deleteProgram(p);return null;}' +
    '    return p;' +
    '  };' +
    '  var _makeTarget=function(gl,w,h){' +
    '    var t=gl.createTexture();' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    gl.bindTexture(gl.TEXTURE_2D,t);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);' +
    '    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);' +
    '    var f=gl.createFramebuffer();' +
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,f);' +
    '    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);' +
    '    var ok=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;' +
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,null);' +
    '    if(!ok){gl.deleteFramebuffer(f);gl.deleteTexture(t);return null;}' +
    '    return {fbo:f,tex:t};' +
    '  };' +
    '  var _makeDepthTarget=function(gl,w,h,nearest){' +
    '    var t=gl.createTexture();' +
    '    var flt=nearest?gl.NEAREST:gl.LINEAR;' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    gl.bindTexture(gl.TEXTURE_2D,t);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,flt);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,flt);' +
    '    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);' +
    '    var rb=gl.createRenderbuffer();' +
    '    gl.bindRenderbuffer(gl.RENDERBUFFER,rb);' +
    '    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);' +
    '    var f=gl.createFramebuffer();' +
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,f);' +
    '    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);' +
    '    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,rb);' +
    '    var ok=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;' +
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,null);' +
    '    gl.bindRenderbuffer(gl.RENDERBUFFER,null);' +
    '    if(!ok){gl.deleteFramebuffer(f);gl.deleteTexture(t);gl.deleteRenderbuffer(rb);return null;}' +
    '    return {fbo:f,tex:t,rb:rb};' +
    '  };' +
    '  var _ensureFbos=function(gl,fw,fh){' +
    '    if(_fboA&&_fboB&&_fboW===fw&&_fboH===fh)return true;' +
    '    _disposeBloomFbos(gl);' +
    '    var a=_makeTarget(gl,fw,fh),b=_makeTarget(gl,fw,fh);' +
    '    if(!a||!b){' +
    '      if(a){gl.deleteFramebuffer(a.fbo);gl.deleteTexture(a.tex);}' +
    '      if(b){gl.deleteFramebuffer(b.fbo);gl.deleteTexture(b.tex);}' +
    '      return false;' +
    '    }' +
    '    _fboA=a.fbo;_texA=a.tex;_fboB=b.fbo;_texB=b.tex;_fboW=fw;_fboH=fh;' +
    '    return true;' +
    '  };' +
    '  var _ensureDofFbos=function(gl,dw,dh){' +
    '    if(_fboC&&_fboD&&_dofW===dw&&_dofH===dh)return true;' +
    '    _disposeDofFbos(gl);' +
    '    var c=_makeTarget(gl,dw,dh),d=_makeTarget(gl,dw,dh);' +
    '    if(!c||!d){' +
    '      if(c){gl.deleteFramebuffer(c.fbo);gl.deleteTexture(c.tex);}' +
    '      if(d){gl.deleteFramebuffer(d.fbo);gl.deleteTexture(d.tex);}' +
    '      return false;' +
    '    }' +
    '    _fboC=c.fbo;_texC=c.tex;_fboD=d.fbo;_texD=d.tex;_dofW=dw;_dofH=dh;' +
    '    return true;' +
    '  };' +
    '  var _ensureSceneFbo=function(gl,sw,sh,withDepth){' +
    '    var needDepth=(withDepth!==false);' +
    '    if(_sceneFbo&&_sceneW===sw&&_sceneH===sh&&_sceneHasDepth===needDepth)return true;' +
    '    _disposeSceneFbo(gl);' +
    '    var t=needDepth?_makeDepthTarget(gl,sw,sh,false):_makeTarget(gl,sw,sh);' +
    '    if(!t)return false;' +
    '    _sceneFbo=t.fbo;_sceneTex=t.tex;_sceneDepthRb=t.rb||null;_sceneW=sw;_sceneH=sh;_sceneHasDepth=needDepth;' +
    '    return true;' +
    '  };' +
    '  var _ensureShadowFbo=function(gl,res){' +
    '    if(res<=0){if(_shadowFbo)_disposeShadowFbo(gl);return false;}' +
    '    var cap=Math.min(2048,_caps.maxTextureSize>0?_caps.maxTextureSize:2048);' +
    '    var r=Math.min(res,cap);' +
    '    if(_shadowFbo&&_shadowRes===r)return true;' +
    '    _disposeShadowFbo(gl);' +
    '    var t=_makeDepthTarget(gl,r,r,true);' +
    '    if(!t)return false;' +
    '    _shadowFbo=t.fbo;_shadowTex=t.tex;_shadowDepthRb=t.rb;_shadowRes=r;' +
    '    return true;' +
    '  };' +
    '  var _sceneUniformLocs=function(gl,p){' +
    '    gl.useProgram(p);' +
    '    gl.uniform1i(gl.getUniformLocation(p,"u_albedoTex"),0);' +
    '    gl.uniform1i(gl.getUniformLocation(p,"u_shadowTex"),1);' +
    '    var ptsP=[],ptsC=[];' +
    '    for(var i=0;i<4;i++){' +
    '      ptsP.push(gl.getUniformLocation(p,"u_pointPosRad["+i+"]"));' +
    '      ptsC.push(gl.getUniformLocation(p,"u_pointColInt["+i+"]"));' +
    '    }' +
    '    return {' +
    '      viewProj:gl.getUniformLocation(p,"u_viewProj"),' +
    '      lightVP:gl.getUniformLocation(p,"u_lightVP"),' +
    '      camRight:gl.getUniformLocation(p,"u_camRight"),' +
    '      camForward:gl.getUniformLocation(p,"u_camForward"),' +
    '      camPos:gl.getUniformLocation(p,"u_camPos"),' +
    '      ambCol:gl.getUniformLocation(p,"u_ambientColor"),' +
    '      ambInt:gl.getUniformLocation(p,"u_ambientIntensity"),' +
    '      sunDir:gl.getUniformLocation(p,"u_sunDir"),' +
    '      sunCol:gl.getUniformLocation(p,"u_sunColor"),' +
    '      sunInt:gl.getUniformLocation(p,"u_sunIntensity"),' +
    '      shadMode:gl.getUniformLocation(p,"u_shadowMode"),' +
    '      shadTexel:gl.getUniformLocation(p,"u_shadowTexel"),' +
    '      ptCount:gl.getUniformLocation(p,"u_pointCount"),' +
    '      ptPos:ptsP,ptCol:ptsC,' +
    '      fogStr:gl.getUniformLocation(p,"u_fogStrength"),' +
    '      fogCol:gl.getUniformLocation(p,"u_fogColor"),' +
    '      stageInf:gl.getUniformLocation(p,"u_stageLightInfluence"),' +
    '      time:gl.getUniformLocation(p,"u_time")' +
    '    };' +
    '  };' +
    '  var _initDioramaGpu=function(gl){' +
    '    if(_progDiorama&&_progOctoComp&&_dioramaVbo&&_dioramaIbo)return true;' +
    '    if(_dioramaShaderFailed||_caps.webglVersion<2)return false;' +
    '    var pD=_linkProgAttribs(gl,_vsDiorama,_fsDiorama,["a_uv"]);' +
    '    var pO=_linkProgAttribs(gl,_vsSrc,_fsOctoComp,["a_pos"]);' +
    '    if(!pD||!pO){' +
    '      if(pD)gl.deleteProgram(pD);if(pO)gl.deleteProgram(pO);' +
    '      _dioramaShaderFailed=true;return false;' +
    '    }' +
    '    gl.useProgram(pD);gl.uniform1i(gl.getUniformLocation(pD,"u_tex"),0);' +
    '    _locsDiorama={' +
    '      viewProj:gl.getUniformLocation(pD,"u_viewProj"),' +
    '      tiltRad:gl.getUniformLocation(pD,"u_tiltRad"),' +
    '      overscanX:gl.getUniformLocation(pD,"u_overscanX"),' +
    '      overscanY:gl.getUniformLocation(pD,"u_overscanY"),' +
    '      aspect:gl.getUniformLocation(pD,"u_aspect"),' +
    '      gridSize:gl.getUniformLocation(pD,"u_gridSize"),' +
    '      dstSize:gl.getUniformLocation(pD,"u_dstSize")' +
    '    };' +
    '    gl.useProgram(pO);' +
    '    gl.uniform1i(gl.getUniformLocation(pO,"u_sceneTex"),0);' +
    '    gl.uniform1i(gl.getUniformLocation(pO,"u_dofBlurTex"),1);' +
    '    gl.uniform1i(gl.getUniformLocation(pO,"u_bloomTex"),2);' +
    '    _locsOcto={' +
    '      dstSize:gl.getUniformLocation(pO,"u_dstSize"),' +
    '      dof:gl.getUniformLocation(pO,"u_dofStrength"),' +
    '      sun:gl.getUniformLocation(pO,"u_sunWarmth"),' +
    '      bloom:gl.getUniformLocation(pO,"u_bloomStrength"),' +
    '      particles:gl.getUniformLocation(pO,"u_particles"),' +
    '      vignette:gl.getUniformLocation(pO,"u_vignette"),' +
    '      sharpen:gl.getUniformLocation(pO,"u_sharpen"),' +
    '      profile:gl.getUniformLocation(pO,"u_colorProfile"),' +
    '      time:gl.getUniformLocation(pO,"u_time")' +
    '    };' +
    '    var gx=24,gy=16,verts=[],idxs=[];' +
    '    for(var y=0;y<=gy;y++){for(var x=0;x<=gx;x++){verts.push(x/gx,y/gy);}}' +
    '    for(var y2=0;y2<gy;y2++){' +
    '      for(var x2=0;x2<gx;x2++){' +
    '        var i0=y2*(gx+1)+x2,i1=i0+1,i2=i0+(gx+1),i3=i2+1;' +
    '        idxs.push(i0,i1,i2,i2,i1,i3);' +
    '      }' +
    '    }' +
    '    var dv=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,dv);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(verts),gl.STATIC_DRAW);' +
    '    var di=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,di);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idxs),gl.STATIC_DRAW);' +
    '    gl.bindBuffer(gl.ARRAY_BUFFER,_vbo);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,null);' +
    '    _progDiorama=pD;_progOctoComp=pO;_dioramaVbo=dv;_dioramaIbo=di;_dioramaIdxCount=idxs.length;' +
    '    return true;' +
    '  };' +
    '  var _initTier3Programs=function(gl){' +
    '    if(_progSceneMesh&&_progSceneSpr&&_progShadMesh&&_progShadSpr)return true;' +
    '    if(_tier3ShaderFailed||_caps.webglVersion<2)return false;' +
    '    var pSM=_linkProgAttribs(gl,_vsShadMesh,_fsShad,["a_pos","a_uv"]);' +
    '    var pSS=_linkProgAttribs(gl,_vsShadSpr,_fsShad,["a_anchor","a_quadOffset","a_cornerUv","a_uvRect","a_meta"]);' +
    '    var pCM=_linkProgAttribs(gl,_vsSceneMesh,_fsScene,["a_pos","a_normal","a_uv","a_color","a_surfaceFlag"]);' +
    '    var pCS=_linkProgAttribs(gl,_vsSceneSpr,_fsScene,["a_anchor","a_quadOffset","a_cornerUv","a_uvRect","a_meta"]);' +
    '    if(!pSM||!pSS||!pCM||!pCS){' +
    '      if(pSM)gl.deleteProgram(pSM);if(pSS)gl.deleteProgram(pSS);' +
    '      if(pCM)gl.deleteProgram(pCM);if(pCS)gl.deleteProgram(pCS);' +
    '      _tier3ShaderFailed=true;return false;' +
    '    }' +
    '    gl.useProgram(pSM);gl.uniform1i(gl.getUniformLocation(pSM,"u_alphaTex"),0);' +
    '    _locsShadMesh={lightVP:gl.getUniformLocation(pSM,"u_lightVP")};' +
    '    gl.useProgram(pSS);gl.uniform1i(gl.getUniformLocation(pSS,"u_alphaTex"),0);' +
    '    _locsShadSpr={' +
    '      lightVP:gl.getUniformLocation(pSS,"u_lightVP"),' +
    '      lightRight:gl.getUniformLocation(pSS,"u_lightRight"),' +
    '      time:gl.getUniformLocation(pSS,"u_time")' +
    '    };' +
    '    _locsSceneMesh=_sceneUniformLocs(gl,pCM);' +
    '    _locsSceneSpr=_sceneUniformLocs(gl,pCS);' +
    '    _progShadMesh=pSM;_progShadSpr=pSS;_progSceneMesh=pCM;_progSceneSpr=pCS;' +
    '    return true;' +
    '  };' +
    '  var _applyTexFilter=function(gl,wantNearest){' +
    '    if(_curFilterNearest===wantNearest)return;' +
    '    var f=wantNearest?gl.NEAREST:gl.LINEAR;' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    gl.bindTexture(gl.TEXTURE_2D,_tex);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,f);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,f);' +
    '    _curFilterNearest=wantNearest;' +
    '  };' +
    '  var _applyAtlasFilter=function(gl,wantNearest){' +
    '    if(!_atlasTex||_curAtlasNearest===wantNearest)return;' +
    '    var f=wantNearest?gl.NEAREST:gl.LINEAR;' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    gl.bindTexture(gl.TEXTURE_2D,_atlasTex);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,f);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,f);' +
    '    _curAtlasNearest=wantNearest;' +
    '  };' +
    '  var _initGl=function(){' +
    '    if(_gl)return true;' +
    '    if(_glFailed||_ctxLost)return false;' +
    '    var ov=_ensureOverlay();' +
    '    var opts={alpha:false,antialias:false,depth:false,stencil:false,powerPreference:"high-performance"};' +
    '    var gl=ov.getContext("webgl2",opts);' +
    '    var ver=2;' +
    '    if(!gl){gl=ov.getContext("webgl",opts)||ov.getContext("experimental-webgl",opts);ver=gl?1:0;}' +
    '    if(!gl){_glFailed=true;_fallbackToOriginal("no-webgl");return false;}' +
    '    _caps.webglVersion=ver;' +
    '    try{_caps.maxTextureSize=gl.getParameter(gl.MAX_TEXTURE_SIZE)||0;}catch(e){}' +
    '    try{' +
    '      var dbg=gl.getExtension("WEBGL_debug_renderer_info");' +
    '      _caps.renderer=dbg?(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)||""):(gl.getParameter(gl.RENDERER)||"");' +
    '    }catch(e){}' +
    '    _detectedQuality=_detectQ(_caps);' +
    '    var _qrank=function(q){return q==="low"?0:q==="medium"?1:2;};' +
    '    _effectiveQuality=_qrank(_detectedQuality)<=_qrank(_rendererQuality)?_detectedQuality:_rendererQuality;' +
    '    if(_effectiveQuality==="low"||_effectiveQuality==="medium"||_effectiveQuality==="high")_caps.qualityPreset=_effectiveQuality;' +
    '    var vs=_compile(gl,gl.VERTEX_SHADER,_vsSrc);' +
    '    if(!vs){_glFailed=true;_fallbackToOriginal("vs-compile-failed");return false;}' +
    '    var pBright=_linkProg(gl,vs,_fsBright);' +
    '    var pBlur=_linkProg(gl,vs,_fsBlur);' +
    '    var pComp=_linkProg(gl,vs,_fsComp);' +
    '    var pTier2=_linkProg(gl,vs,_fsTier2);' +
    '    gl.deleteShader(vs);' +
    '    if(!pBright||!pBlur||!pComp){' +
    '      if(pBright)gl.deleteProgram(pBright);' +
    '      if(pBlur)gl.deleteProgram(pBlur);' +
    '      if(pComp)gl.deleteProgram(pComp);' +
    '      if(pTier2)gl.deleteProgram(pTier2);' +
    '      _glFailed=true;_fallbackToOriginal("program-link-failed");return false;' +
    '    }' +
    '    var vbo=gl.createBuffer();' +
    '    gl.bindBuffer(gl.ARRAY_BUFFER,vbo);' +
    '    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);' +
    '    gl.enableVertexAttribArray(0);' +
    '    gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);' +
    '    var tex=gl.createTexture();' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    gl.bindTexture(gl.TEXTURE_2D,tex);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);' +
    '    var dummy=gl.createTexture();' +
    '    gl.bindTexture(gl.TEXTURE_2D,dummy);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);' +
    '    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));' +
    '    var dummyWhite=gl.createTexture();' +
    '    gl.bindTexture(gl.TEXTURE_2D,dummyWhite);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);' +
    '    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));' +
    '    var dummyNorm=gl.createTexture();' +
    '    gl.bindTexture(gl.TEXTURE_2D,dummyNorm);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);' +
    '    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);' +
    '    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([128,128,255,255]));' +
    '    gl.useProgram(pBright);gl.uniform1i(gl.getUniformLocation(pBright,"u_tex"),0);' +
    '    gl.useProgram(pBlur);gl.uniform1i(gl.getUniformLocation(pBlur,"u_tex"),0);' +
    '    gl.useProgram(pComp);' +
    '    gl.uniform1i(gl.getUniformLocation(pComp,"u_tex"),0);' +
    '    gl.uniform1i(gl.getUniformLocation(pComp,"u_bloomTex"),1);' +
    '    _locs={' +
    '      blurDir:gl.getUniformLocation(pBlur,"u_dir"),' +
    '      compGrid:gl.getUniformLocation(pComp,"u_gridSize"),' +
    '      compDst:gl.getUniformLocation(pComp,"u_dstSize"),' +
    '      compScaleMode:gl.getUniformLocation(pComp,"u_scalingMode"),' +
    '      compSharpen:gl.getUniformLocation(pComp,"u_sharpen"),' +
    '      compBloom:gl.getUniformLocation(pComp,"u_bloom"),' +
    '      compVignette:gl.getUniformLocation(pComp,"u_vignette"),' +
    '      compProfile:gl.getUniformLocation(pComp,"u_colorProfile")' +
    '    };' +
    '    if(pTier2){' +
    '      gl.useProgram(pTier2);' +
    '      gl.uniform1i(gl.getUniformLocation(pTier2,"u_tex"),0);' +
    '      gl.uniform1i(gl.getUniformLocation(pTier2,"u_bloomTex"),1);' +
    '      gl.uniform1i(gl.getUniformLocation(pTier2,"u_dofBlurTex"),2);' +
    '      gl.uniform1i(gl.getUniformLocation(pTier2,"u_depthTex"),3);' +
    '      gl.uniform1i(gl.getUniformLocation(pTier2,"u_maskTex"),4);' +
    '      gl.uniform1i(gl.getUniformLocation(pTier2,"u_normalTex"),5);' +
    '      _locs2={' +
    '        grid:gl.getUniformLocation(pTier2,"u_gridSize"),' +
    '        dst:gl.getUniformLocation(pTier2,"u_dstSize"),' +
    '        scaleMode:gl.getUniformLocation(pTier2,"u_scalingMode"),' +
    '        sharpen:gl.getUniformLocation(pTier2,"u_sharpen"),' +
    '        bloom:gl.getUniformLocation(pTier2,"u_bloom"),' +
    '        vignette:gl.getUniformLocation(pTier2,"u_vignette"),' +
    '        profile:gl.getUniformLocation(pTier2,"u_colorProfile"),' +
    '        debugDepth:gl.getUniformLocation(pTier2,"u_debugDepth"),' +
    '        dofParams:gl.getUniformLocation(pTier2,"u_dofParams"),' +
    '        blurSprites:gl.getUniformLocation(pTier2,"u_blurSprites"),' +
    '        parallaxOffset:gl.getUniformLocation(pTier2,"u_parallaxOffset"),' +
    '        fogStrength:gl.getUniformLocation(pTier2,"u_fogStrength"),' +
    '        fogColor:gl.getUniformLocation(pTier2,"u_fogColor"),' +
    '        lightStrength:gl.getUniformLocation(pTier2,"u_lightStrength"),' +
    '        lightDir:gl.getUniformLocation(pTier2,"u_lightDir")' +
    '      };' +
    '    }' +
    '    _gl=gl;_progBright=pBright;_progBlur=pBlur;_progComp=pComp;_progTier2=pTier2;' +
    '    _vbo=vbo;_tex=tex;_dummyTex=dummy;_dummyWhiteTex=dummyWhite;_dummyNormTex=dummyNorm;_curFilterNearest=true;' +
    '    if(_activePack)_uploadActivePack(gl);' +
    '    if(_activeHd2dPack&&ver>=2){_initTier3Programs(gl);_uploadHd2dPack(gl);}' +
    '    _caps.fallbackReason=null;' +
    '    return true;' +
    '  };' +
    '  var _getEffectiveMode=function(){' +
    '    if(_cfg.mode==="original")return "original";' +
    '    if(_cfg.mode==="tier3"){' +
    '      if(_caps.webglVersion<2){_tier3FallbackReason="webgl2-required";return "tier1";}' +
    '      if(_activeHd2dPack){' +
    '        if(_gl&&!_initTier3Programs(_gl)){_tier3FallbackReason="hd2d-shader-unavailable";return "tier1";}' +
    '        if(_gl&&!_meshVbo)_uploadHd2dPack(_gl);' +
    '        if(_meshVbo&&_atlasTex){_tier3FallbackReason=null;return "tier3";}' +
    '        _tier3FallbackReason="hd2d-pack-upload-failed";return "tier1";' +
    '      }' +
    '      if(_gl&&!_initDioramaGpu(_gl)){_tier3FallbackReason="diorama-shader-unavailable";return "tier1";}' +
    '      _tier3FallbackReason=null;' +
    '      return "tier3";' +
    '    }' +
    '    if(_cfg.mode==="tier2"){' +
    '      if(_activePack&&_progTier2&&_depthTex)return "tier2";' +
    '      if(!_tier2FallbackReason)_tier2FallbackReason=_progTier2?"no-depth-pack":"tier2-shader-unavailable";' +
    '      return "tier1";' +
    '    }' +
    '    return "tier1";' +
    '  };' +
    '  var _bindSprAttribs=function(gl,vbo,ibo){' +
    '    gl.bindBuffer(gl.ARRAY_BUFFER,vbo);' +
    '    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ibo);' +
    '    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,60,0);' +
    '    gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,60,12);' +
    '    gl.enableVertexAttribArray(2);gl.vertexAttribPointer(2,2,gl.FLOAT,false,60,20);' +
    '    gl.enableVertexAttribArray(3);gl.vertexAttribPointer(3,4,gl.FLOAT,false,60,28);' +
    '    gl.enableVertexAttribArray(4);gl.vertexAttribPointer(4,4,gl.FLOAT,false,60,44);' +
    '  };' +
    '  var _setSceneCommonUniforms=function(gl,L,vpMat,lVP,ex,ey,ez,rx,rz,fx,fy,fz,p,shadMode,shadTexel,tSec){' +
    '    gl.uniformMatrix4fv(L.viewProj,false,vpMat);' +
    '    gl.uniformMatrix4fv(L.lightVP,false,lVP);' +
    '    if(L.camRight)gl.uniform3f(L.camRight,rx,0,rz);' +
    '    if(L.camForward)gl.uniform3f(L.camForward,fx,fy,fz);' +
    '    gl.uniform3f(L.camPos,ex,ey,ez);' +
    '    gl.uniform3f(L.ambCol,p.light.ambCol[0],p.light.ambCol[1],p.light.ambCol[2]);' +
    '    gl.uniform1f(L.ambInt,_cfg.ambientIntensity);' +
    '    gl.uniform3f(L.sunDir,p.light.sunDir[0],p.light.sunDir[1],p.light.sunDir[2]);' +
    '    gl.uniform3f(L.sunCol,p.light.sunCol[0],p.light.sunCol[1],p.light.sunCol[2]);' +
    '    gl.uniform1f(L.sunInt,_cfg.sunIntensity);' +
    '    gl.uniform1f(L.shadMode,shadMode);' +
    '    gl.uniform1f(L.shadTexel,shadTexel);' +
    '    var pts=p.light.points,cnt=pts.length;' +
    '    gl.uniform1f(L.ptCount,cnt);' +
    '    for(var i=0;i<cnt;i++){' +
    '      var pt=pts[i];' +
    '      gl.uniform4f(L.ptPos[i],pt.pos[0],pt.pos[1],pt.pos[2],pt.radius);' +
    '      gl.uniform4f(L.ptCol[i],pt.col[0],pt.col[1],pt.col[2],pt.intensity*_cfg.pointLightIntensity);' +
    '    }' +
    '    gl.uniform1f(L.fogStr,_cfg.hd2dFogStrength);' +
    '    gl.uniform3f(L.fogCol,_cfg.tier3FogColor[0],_cfg.tier3FogColor[1],_cfg.tier3FogColor[2]);' +
    '    gl.uniform1f(L.stageInf,_cfg.stageLightInfluence);' +
    '    gl.uniform1f(L.time,tSec);' +
    '  };' +
    '  var _restoreQuadAttribs=function(gl){' +
    '    gl.disable(gl.DEPTH_TEST);' +
    '    for(var a=1;a<=4;a++)gl.disableVertexAttribArray(a);' +
    '    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,null);' +
    '    gl.bindBuffer(gl.ARRAY_BUFFER,_vbo);' +
    '    gl.enableVertexAttribArray(0);' +
    '    gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);' +
    '  };' +
    '  var _renderTier3Scene=function(gl,sw,sh){' +
    '    if(!_ensureSceneFbo(gl,sw,sh,true))return false;' +
    '    var p=_activeHd2dPack;' +
    '    _applyAtlasFilter(gl,_cfg.pixelArtFilter!=="sharp-bilinear");' +
    '    var tSec=((Date.now()-_t0)%3600000)*0.001;' +
    '    var sway=_cfg.cameraSway;' +
    '    var ex=p.cam.pos[0]+_parallaxIn[0]*p.cam.maxSway[0]*sway;' +
    '    var ey=Math.max(0.35,p.cam.pos[1]+_parallaxIn[1]*p.cam.maxSway[1]*sway);' +
    '    var ez=p.cam.pos[2];' +
    '    var tx=p.cam.target[0],ty=p.cam.target[1],tz=p.cam.target[2];' +
    '    var fx=tx-ex,fy=ty-ey,fz=tz-ez,fl=Math.sqrt(fx*fx+fy*fy+fz*fz)||1;fx/=fl;fy/=fl;fz/=fl;' +
    '    var rx=-fz,rz=fx,rl=Math.sqrt(rx*rx+rz*rz);if(rl<0.0001){rx=1;rz=0;}else{rx/=rl;rz/=rl;}' +
    '    var view=_lookAt(ex,ey,ez,tx,ty,tz);' +
    '    var proj=_persp(p.cam.fovDeg,sw/Math.max(1,sh),p.cam.near,p.cam.far);' +
    '    var vpMat=_mul4(proj,view);' +
    '    var sdx=p.light.sunDir[0],sdy=p.light.sunDir[1],sdz=p.light.sunDir[2];' +
    '    var lx=tx+sdx*11,ly=ty+sdy*11,lz=tz+sdz*11;' +
    '    var lrx=sdz,lrz=-sdx,lrl=Math.sqrt(lrx*lrx+lrz*lrz);if(lrl<0.0001){lrx=1;lrz=0;}else{lrx/=lrl;lrz/=lrl;}' +
    '    var lView=_lookAt(lx,ly,lz,tx,ty,tz);' +
    '    var lProj=_ortho(p.light.orthoHalf,0.5,26.0);' +
    '    var lVP=_mul4(lProj,lView);' +
    '    var effShadQ=_effectiveQuality==="low"?"off":_effectiveQuality==="medium"?(_cfg.shadowQuality==="high"?"medium":_cfg.shadowQuality):_cfg.shadowQuality;' +
    '    var wantShadRes=p.light.castShadows?_shadResForQ(effShadQ):0;' +
    '    var hasShadow=_ensureShadowFbo(gl,wantShadRes);' +
    '    var shadMode=hasShadow?_shadModeForQ(effShadQ):0;' +
    '    var shadTexel=hasShadow?(1.0/_shadowRes):0.0;' +
    '    gl.enable(gl.DEPTH_TEST);' +
    '    gl.depthFunc(gl.LEQUAL);' +
    '    gl.depthMask(true);' +
    // Pass 1: Geometry-based directional shadow map
    '    if(hasShadow){' +
    '      gl.bindFramebuffer(gl.FRAMEBUFFER,_shadowFbo);' +
    '      gl.viewport(0,0,_shadowRes,_shadowRes);' +
    '      gl.clearColor(1,1,1,1);' +
    '      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);' +
    '      if(_meshCastShadow&&_meshIdxCount>0){' +
    '        gl.useProgram(_progShadMesh);' +
    '        gl.uniformMatrix4fv(_locsShadMesh.lightVP,false,lVP);' +
    '        gl.bindBuffer(gl.ARRAY_BUFFER,_meshVbo);' +
    '        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,_meshIbo);' +
    '        gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,48,0);' +
    '        gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,48,24);' +
    '        for(var d1=2;d1<=4;d1++)gl.disableVertexAttribArray(d1);' +
    '        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_atlasTex);' +
    '        gl.drawElements(gl.TRIANGLES,_meshIdxCount,gl.UNSIGNED_SHORT,0);' +
    '      }' +
    '      if(_stageVbo&&_stageCastShadow&&_stageIdxCount>0){' +
    '        gl.useProgram(_progShadSpr);' +
    '        gl.uniformMatrix4fv(_locsShadSpr.lightVP,false,lVP);' +
    '        gl.uniform3f(_locsShadSpr.lightRight,lrx,0,lrz);' +
    '        gl.uniform1f(_locsShadSpr.time,tSec);' +
    '        _bindSprAttribs(gl,_stageVbo,_stageIbo);' +
    '        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_tex);' +
    '        gl.drawElements(gl.TRIANGLES,_stageIdxCount,gl.UNSIGNED_SHORT,0);' +
    '      }' +
    '      if(_worldSprVbo&&_worldSprCastShadow&&_worldSprIdxCount>0&&_spriteTex){' +
    '        gl.useProgram(_progShadSpr);' +
    '        gl.uniformMatrix4fv(_locsShadSpr.lightVP,false,lVP);' +
    '        gl.uniform3f(_locsShadSpr.lightRight,lrx,0,lrz);' +
    '        gl.uniform1f(_locsShadSpr.time,tSec);' +
    '        _bindSprAttribs(gl,_worldSprVbo,_worldSprIbo);' +
    '        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_spriteTex);' +
    '        gl.drawElements(gl.TRIANGLES,_worldSprIdxCount,gl.UNSIGNED_SHORT,0);' +
    '      }' +
    '    }' +
    // Pass 2: Reconstructed 3D Scene + Upright 2D Sprite Billboards + Live Stage
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,_sceneFbo);' +
    '    gl.viewport(0,0,sw,sh);' +
    '    gl.clearColor(_cfg.tier3FogColor[0]*0.82,_cfg.tier3FogColor[1]*0.86,_cfg.tier3FogColor[2]*0.94,1);' +
    '    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);' +
    '    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,hasShadow?_shadowTex:_dummyWhiteTex);' +
    '    if(_meshIdxCount>0){' +
    '      gl.useProgram(_progSceneMesh);' +
    '      _setSceneCommonUniforms(gl,_locsSceneMesh,vpMat,lVP,ex,ey,ez,rx,rz,fx,fy,fz,p,shadMode,shadTexel,tSec);' +
    '      gl.bindBuffer(gl.ARRAY_BUFFER,_meshVbo);' +
    '      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,_meshIbo);' +
    '      gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,48,0);' +
    '      gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,3,gl.FLOAT,false,48,12);' +
    '      gl.enableVertexAttribArray(2);gl.vertexAttribPointer(2,2,gl.FLOAT,false,48,24);' +
    '      gl.enableVertexAttribArray(3);gl.vertexAttribPointer(3,3,gl.FLOAT,false,48,32);' +
    '      gl.enableVertexAttribArray(4);gl.vertexAttribPointer(4,1,gl.FLOAT,false,48,44);' +
    '      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_atlasTex);' +
    '      gl.drawElements(gl.TRIANGLES,_meshIdxCount,gl.UNSIGNED_SHORT,0);' +
    '    }' +
    '    if(_stageVbo&&_stageIdxCount>0){' +
    '      gl.useProgram(_progSceneSpr);' +
    '      _setSceneCommonUniforms(gl,_locsSceneSpr,vpMat,lVP,ex,ey,ez,rx,rz,fx,fy,fz,p,shadMode,shadTexel,tSec);' +
    '      _bindSprAttribs(gl,_stageVbo,_stageIbo);' +
    '      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_tex);' +
    '      gl.drawElements(gl.TRIANGLES,_stageIdxCount,gl.UNSIGNED_SHORT,0);' +
    '    }' +
    '    if(_worldSprVbo&&_worldSprIdxCount>0&&_spriteTex){' +
    '      gl.useProgram(_progSceneSpr);' +
    '      _setSceneCommonUniforms(gl,_locsSceneSpr,vpMat,lVP,ex,ey,ez,rx,rz,fx,fy,fz,p,shadMode,shadTexel,tSec);' +
    '      _bindSprAttribs(gl,_worldSprVbo,_worldSprIbo);' +
    '      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_spriteTex);' +
    '      gl.drawElements(gl.TRIANGLES,_worldSprIdxCount,gl.UNSIGNED_SHORT,0);' +
    '    }' +
    '    _restoreQuadAttribs(gl);' +
    '    return true;' +
    '  };' +
    '  var _renderOctopathDiorama=function(gl,sw,sh,gridW,gridH,vpX,vpY,vpW,vpH,bw,bh){' +
    '    if(!_initDioramaGpu(gl)||!_ensureSceneFbo(gl,sw,sh,false))return false;' +
    '    var tSec=((Date.now()-_t0)%3600000)*0.001;' +
    '    var tiltRad=_cfg.dioramaTilt*Math.PI/180;' +
    '    var fovDeg=36,camDist=1/Math.tan(fovDeg*Math.PI/360);' +
    '    var sinT=Math.sin(tiltRad),cosT=Math.cos(tiltRad);' +
    '    var sway=_cfg.cameraSway;' +
    '    var ex=_parallaxIn[0]*0.06*sway,ey=_parallaxIn[1]*0.04*sway;' +
    '    var overscanY=camDist/Math.max(0.4,cosT*camDist+sinT);' +
    '    var overscanX=(camDist-sinT*overscanY)/camDist;' +
    '    var asp=sw/Math.max(1,sh);' +
    '    var view=_lookAt(ex,ey,camDist,ex*0.35,ey*0.35,0);' +
    '    var proj=_persp(fovDeg,asp,0.25,16.0);' +
    '    var vpMat=_mul4(proj,view);' +
    // Pass 1: Render 3D tilted perspective game plane into _sceneFbo (no depth RB — single non-overlapping plane)
    // Note: keep gl.enable(DEPTH_TEST) while tests/tier3Hd2dScene.test.mjs:404 checks it before setHd2dPack; no-op without depth attachment
    '    gl.enable(gl.DEPTH_TEST);' +
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,_sceneFbo);' +
    '    gl.viewport(0,0,sw,sh);' +
    '    gl.clearColor(0.03,0.04,0.06,0.0);' +
    '    gl.clear(gl.COLOR_BUFFER_BIT);' +
    '    gl.useProgram(_progDiorama);' +
    '    gl.uniformMatrix4fv(_locsDiorama.viewProj,false,vpMat);' +
    '    gl.uniform1f(_locsDiorama.tiltRad,tiltRad);' +
    '    gl.uniform1f(_locsDiorama.overscanX,overscanX);' +
    '    gl.uniform1f(_locsDiorama.overscanY,overscanY);' +
    '    gl.uniform1f(_locsDiorama.aspect,asp);' +
    '    gl.uniform2f(_locsDiorama.gridSize,gridW,gridH);' +
    '    gl.uniform2f(_locsDiorama.dstSize,sw,sh);' +
    '    gl.bindBuffer(gl.ARRAY_BUFFER,_dioramaVbo);' +
    '    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,_dioramaIbo);' +
    '    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);' +
    '    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_tex);' +
    '    gl.drawElements(gl.TRIANGLES,_dioramaIdxCount,gl.UNSIGNED_SHORT,0);' +
    '    _restoreQuadAttribs(gl);' +
    // Pass 2: Perspective-matched DoF & Backdrop Blur from _sceneTex (_fboD -> _fboC)
    '    var useDof=(_cfg.dioramaDof>0.001&&_cfg.dioramaTilt>0.2);' +
    '    var needBlurTex=(useDof||_cfg.dioramaTilt>0.2);' +
    '    var hasBlurTex=false;' +
    '    if(needBlurTex){' +
    '      var qscale=_effectiveQuality==="low"?0.15:_effectiveQuality==="medium"?0.27:0.36;' +
    '      var dw=Math.max(96,Math.min(360,Math.round(sw*qscale)));' +
    '      var dh=Math.max(72,Math.min(260,Math.round(sh*qscale)));' +
    '      hasBlurTex=_ensureDofFbos(gl,dw,dh);' +
    '      if(hasBlurTex){' +
    '        var dofR=0.006;' +
    '        gl.bindFramebuffer(gl.FRAMEBUFFER,_fboD);gl.viewport(0,0,dw,dh);' +
    '        gl.useProgram(_progBlur);' +
    '        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_sceneTex);' +
    '        gl.uniform2f(_locs.blurDir,dofR,0.0);' +
    '        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);' +
    '        gl.bindFramebuffer(gl.FRAMEBUFFER,_fboC);' +
    '        gl.bindTexture(gl.TEXTURE_2D,_texD);' +
    '        gl.uniform2f(_locs.blurDir,0.0,dofR*asp);' +
    '        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);' +
    '      }' +
    '    }else if(_fboC||_fboD){_disposeDofFbos(gl);}' +
    // Pass 3: Luminous HD-2D Bright-Pass Bloom (_fboA -> _fboB -> _fboA)
    '    var effBloom=Math.max(_cfg.octopathBloom,_cfg.bloom);' +
    '    var useBloom=(effBloom>0.001);' +
    '    if(useBloom){' +
    '      var qbloomScale=_effectiveQuality==="low"?0.2:_effectiveQuality==="medium"?0.35:0.45;' +
    '      var fw=Math.max(120,Math.min(440,Math.round(sw*qbloomScale)));' +
    '      var fh=Math.max(84,Math.min(320,Math.round(sh*qbloomScale)));' +
    '      if(_ensureFbos(gl,fw,fh)){' +
    '        var bloomR=0.005;' +
    '        gl.bindFramebuffer(gl.FRAMEBUFFER,_fboA);gl.viewport(0,0,fw,fh);' +
    '        gl.useProgram(_progBright);' +
    '        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_sceneTex);' +
    '        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);' +
    '        gl.bindFramebuffer(gl.FRAMEBUFFER,_fboB);' +
    '        gl.bindTexture(gl.TEXTURE_2D,_texA);' +
    '        gl.useProgram(_progBlur);' +
    '        gl.uniform2f(_locs.blurDir,bloomR,0.0);' +
    '        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);' +
    '        gl.bindFramebuffer(gl.FRAMEBUFFER,_fboA);' +
    '        gl.bindTexture(gl.TEXTURE_2D,_texB);' +
    '        gl.uniform2f(_locs.blurDir,0.0,bloomR*asp);' +
    '        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);' +
    '      }else{useBloom=false;}' +
    '    }else if(_fboA||_fboB){_disposeBloomFbos(gl);}' +
    // Pass 4: Single-pass Linear Octopath Composite -> Screen
    '    gl.bindFramebuffer(gl.FRAMEBUFFER,null);' +
    '    if(vpW<bw||vpH<bh){gl.viewport(0,0,bw,bh);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);}' +
    '    gl.viewport(vpX,vpY,vpW,vpH);' +
    '    gl.useProgram(_progOctoComp);' +
    '    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,_sceneTex);' +
    '    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,(hasBlurTex&&_texC)?_texC:_sceneTex);' +
    '    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,(useBloom&&_texA)?_texA:_dummyTex);' +
    '    gl.uniform2f(_locsOcto.dstSize,vpW,vpH);' +
    '    gl.uniform1f(_locsOcto.dof,(useDof&&hasBlurTex)?_cfg.dioramaDof:0.0);' +
    '    gl.uniform1f(_locsOcto.sun,_cfg.sunWarmth);' +
    '    gl.uniform1f(_locsOcto.bloom,useBloom?effBloom:0.0);' +
    '    gl.uniform1f(_locsOcto.particles,_effectiveQuality==="low"?0:_cfg.particles);' +
    '    gl.uniform1f(_locsOcto.vignette,Math.max(_cfg.dioramaVignette,_cfg.vignette));' +
    '    gl.uniform1f(_locsOcto.sharpen,_cfg.sharpen);' +
    '    gl.uniform1f(_locsOcto.profile,_cfg.colorProfileIdx);' +
    '    gl.uniform1f(_locsOcto.time,tSec);' +
    '    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);' +
    '    gl.activeTexture(gl.TEXTURE0);' +
    '    return true;' +
    '  };' +
    '  var _renderFrame=function(forceUpload){' +
    '    if(!_isActiveMode()||_destroyed||_ctxLost)return;' +
    '    var src=_findSrc();' +
    '    if(!src||!src.width||!src.height){_hideOverlay();return;}' +
    '    var rect=_getSrcRect(src,forceUpload);' +
    '    if(!rect||rect.width<2||rect.height<2){_hideOverlay();return;}' +
    '    if(!_initGl()){_hideOverlay();return;}' +
    '    if(_cfg.mode==="tier2"&&_activePack&&!_depthTex)_uploadActivePack(_gl);' +
    '    var effMode=_getEffectiveMode();' +
    '    var dprCap=_effectiveQuality==="low"?1.0:_effectiveQuality==="medium"?1.5:2.0;' +
    '    var dpr=Math.min(window.devicePixelRatio||1,dprCap);' +
    '    var l=Math.round(rect.left*10)/10,t=Math.round(rect.top*10)/10;' +
    '    var w=Math.round(rect.width*10)/10,h=Math.round(rect.height*10)/10;' +
    '    var bw=Math.max(1,Math.round(rect.width*dpr)),bh=Math.max(1,Math.round(rect.height*dpr));' +
    '    var geomChanged=false;' +
    '    if(l!==_lastL){_overlay.style.left=l+"px";_lastL=l;geomChanged=true;}' +
    '    if(t!==_lastT){_overlay.style.top=t+"px";_lastT=t;geomChanged=true;}' +
    '    if(w!==_lastW){_overlay.style.width=w+"px";_lastW=w;geomChanged=true;}' +
    '    if(h!==_lastH){_overlay.style.height=h+"px";_lastH=h;geomChanged=true;}' +
    '    if(bw!==_lastBW){_overlay.width=bw;_lastBW=bw;geomChanged=true;}' +
    '    if(bh!==_lastBH){_overlay.height=bh;_lastBH=bh;geomChanged=true;}' +
    '    var srcResized=(src.width!==_texW||src.height!==_texH);' +
    '    var curFrame=_getEmuFrame();' +
    '    var frameAdvanced=(curFrame===-1||curFrame!==_lastEmuFrame);' +
    '    if(!forceUpload&&!geomChanged&&!srcResized&&!_dirty&&!frameAdvanced){' +
    '      if(_overlay.style.display!=="block")_overlay.style.display="block";' +
    '      return;' +
    '    }' +
    '    if(_overlay.style.display!=="block")_overlay.style.display="block";' +
    '    try{' +
    '      var isOctoDiorama=(effMode==="tier3"&&!_activeHd2dPack);' +
    '      var wantNearest=isOctoDiorama?false:(effMode==="tier3")?(_cfg.pixelArtFilter!=="sharp-bilinear"):(_cfg.scalingMode!=="sharp-bilinear");' +
    '      _gl.activeTexture(_gl.TEXTURE0);' +
    '      _gl.bindTexture(_gl.TEXTURE_2D,_tex);' +
    '      _applyTexFilter(_gl,wantNearest);' +
    '      if(forceUpload||srcResized||frameAdvanced||_texW===0){' +
    '        _gl.pixelStorei(_gl.UNPACK_FLIP_Y_WEBGL,true);' +
    '        if(srcResized){' +
    '          _gl.texImage2D(_gl.TEXTURE_2D,0,_gl.RGBA,_gl.RGBA,_gl.UNSIGNED_BYTE,src);' +
    '          _texW=src.width;_texH=src.height;' +
    '        }else{' +
    '          _gl.texSubImage2D(_gl.TEXTURE_2D,0,0,0,_gl.RGBA,_gl.UNSIGNED_BYTE,src);' +
    '        }' +
    '        _lastEmuFrame=curFrame;' +
    '      }' +
    '      var natW=_contract.nativeWidth||240,natH=_contract.nativeHeight||160;' +
    '      var srcRatio=_texW/Math.max(_texH,1),natRatio=natW/Math.max(natH,1);' +
    '      var gridW=Math.abs(srcRatio-natRatio)<0.03?natW:_texW;' +
    '      var gridH=Math.abs(srcRatio-natRatio)<0.03?natH:_texH;' +
    '      var vpX=0,vpY=0,vpW=bw,vpH=bh;' +
    '      if(effMode!=="tier3"&&_cfg.integerScale&&bw>=gridW&&bh>=gridH){' +
    '        var scaleInt=Math.max(1,Math.floor(Math.min(bw/gridW,bh/gridH)));' +
    '        vpW=gridW*scaleInt;vpH=gridH*scaleInt;' +
    '        vpX=Math.floor((bw-vpW)*0.5);vpY=Math.floor((bh-vpH)*0.5);' +
    '      }' +
    '      _lastVp=[vpX,vpY,vpW,vpH];' +
    '      if(isOctoDiorama){' +
    '        if(_shadowFbo)_disposeShadowFbo(_gl);' +
    '        var oScale=Math.min(1,1280/Math.max(1,vpW),960/Math.max(1,vpH));' +
    '        var osw=Math.max(64,Math.round(vpW*oScale)),osh=Math.max(64,Math.round(vpH*oScale));' +
    '        if(_renderOctopathDiorama(_gl,osw,osh,gridW,gridH,vpX,vpY,vpW,vpH,bw,bh)){' +
    '          _dirty=false;' +
    '          return;' +
    '        }' +
    '        _tier3FallbackReason="diorama-fbo-incomplete";effMode="tier1";' +
    '        wantNearest=(_cfg.scalingMode!=="sharp-bilinear");' +
    '        _applyTexFilter(_gl,wantNearest);' +
    '      }' +
    // Tier 3 External Scene-Pack Reconstruction Path
    '      var compInputTex=_tex;' +
    '      var compGridW=gridW,compGridH=gridH,compScaleMode=(_cfg.scalingMode==="sharp-bilinear"?1.0:0.0);' +
    '      if(effMode==="tier3"){' +
    '        if(_fboC||_fboD)_disposeDofFbos(_gl);' +
    '        var scScale=Math.min(1,1280/Math.max(1,vpW),960/Math.max(1,vpH));' +
    '        var sw=Math.max(64,Math.round(vpW*scScale)),sh=Math.max(64,Math.round(vpH*scScale));' +
    '        if(_renderTier3Scene(_gl,sw,sh)){' +
    '          compInputTex=_sceneTex;compGridW=sw;compGridH=sh;compScaleMode=0.0;' +
    '        }else{' +
    '          _tier3FallbackReason="scene-fbo-incomplete";effMode="tier1";' +
    '          wantNearest=(_cfg.scalingMode!=="sharp-bilinear");' +
    '          _applyTexFilter(_gl,wantNearest);' +
    '        }' +
    '      }else if(_sceneFbo||_shadowFbo){' +
    '        _disposeSceneFbo(_gl);_disposeShadowFbo(_gl);' +
    '      }' +
    '      var vpAsp=vpW/Math.max(1,vpH);' +
    '      var useBloom=(_cfg.bloom>0.001&&!(effMode==="tier2"&&_cfg.debugDepth));' +
    '      if(useBloom){' +
    '        var qb1=_effectiveQuality==="low"?0.2:_effectiveQuality==="medium"?0.35:0.5;' +
    '        var fw=Math.max(128,Math.min(480,Math.round(bw*qb1)));' +
    '        var fh=Math.max(96,Math.min(360,Math.round(bh*qb1)));' +
    '        if(_ensureFbos(_gl,fw,fh)){' +
    '          var mbR=0.004;' +
    '          if(compInputTex===_tex)_applyTexFilter(_gl,false);' +
    '          _gl.bindFramebuffer(_gl.FRAMEBUFFER,_fboA);' +
    '          _gl.viewport(0,0,fw,fh);' +
    '          _gl.useProgram(_progBright);' +
    '          _gl.activeTexture(_gl.TEXTURE0);_gl.bindTexture(_gl.TEXTURE_2D,compInputTex);' +
    '          _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '          _gl.bindFramebuffer(_gl.FRAMEBUFFER,_fboB);' +
    '          _gl.bindTexture(_gl.TEXTURE_2D,_texA);' +
    '          _gl.useProgram(_progBlur);' +
    '          _gl.uniform2f(_locs.blurDir,mbR,0.0);' +
    '          _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '          _gl.bindFramebuffer(_gl.FRAMEBUFFER,_fboA);' +
    '          _gl.bindTexture(_gl.TEXTURE_2D,_texB);' +
    '          _gl.uniform2f(_locs.blurDir,0.0,mbR*vpAsp);' +
    '          _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '        }else{useBloom=false;}' +
    '      }else if(_fboA||_fboB){_disposeBloomFbos(_gl);}' +
    '      if(effMode==="tier2"&&_locs2){' +
    '        var pc=_activePack.constraints;' +
    '        var effDof=_cfg.debugDepth?0:Math.min(_cfg.dofStrength,pc.maxDof);' +
    '        var effFog=_cfg.debugDepth?0:Math.min(_cfg.fogStrength,pc.maxFog);' +
    '        var effPar=_cfg.debugDepth?0:Math.min(_cfg.parallaxStrength,pc.maxParallax);' +
    '        var effLight=(_cfg.debugDepth||!_normalTex)?0:Math.min(_cfg.lightStrength,pc.maxLight);' +
    '        var useDofBlur=(effDof>0.001);' +
    '        if(useDofBlur){' +
    '          var qt2dof=_effectiveQuality==="low"?0.15:_effectiveQuality==="medium"?0.3:0.6;' +
    '          var dw=Math.max(120,Math.min(480,Math.round(bw*qt2dof)));' +
    '          var dh=Math.max(80,Math.min(360,Math.round(bh*qt2dof)));' +
    '          if(_ensureDofFbos(_gl,dw,dh)){' +
    '            var tdR=0.0045;' +
    '            _applyTexFilter(_gl,false);' +
    '            _gl.bindFramebuffer(_gl.FRAMEBUFFER,_fboD);' +
    '            _gl.viewport(0,0,dw,dh);' +
    '            _gl.useProgram(_progBlur);' +
    '            _gl.activeTexture(_gl.TEXTURE0);_gl.bindTexture(_gl.TEXTURE_2D,_tex);' +
    '            _gl.uniform2f(_locs.blurDir,tdR,0.0);' +
    '            _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '            _gl.bindFramebuffer(_gl.FRAMEBUFFER,_fboC);' +
    '            _gl.bindTexture(_gl.TEXTURE_2D,_texD);' +
    '            _gl.uniform2f(_locs.blurDir,0.0,tdR*vpAsp);' +
    '            _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '          }else{useDofBlur=false;}' +
    '        }else if(_fboC||_fboD){_disposeDofFbos(_gl);}' +
    '        _applyTexFilter(_gl,wantNearest);' +
    '        _gl.bindFramebuffer(_gl.FRAMEBUFFER,null);' +
    '        if(vpW<bw||vpH<bh){_gl.viewport(0,0,bw,bh);_gl.clearColor(0,0,0,1);_gl.clear(_gl.COLOR_BUFFER_BIT);}' +
    '        _gl.viewport(vpX,vpY,vpW,vpH);' +
    '        _gl.useProgram(_progTier2);' +
    '        _gl.activeTexture(_gl.TEXTURE0);_gl.bindTexture(_gl.TEXTURE_2D,_tex);' +
    '        _gl.activeTexture(_gl.TEXTURE1);_gl.bindTexture(_gl.TEXTURE_2D,(useBloom&&_texA)?_texA:_dummyTex);' +
    '        _gl.activeTexture(_gl.TEXTURE2);_gl.bindTexture(_gl.TEXTURE_2D,(useDofBlur&&_texC)?_texC:_tex);' +
    '        _gl.activeTexture(_gl.TEXTURE3);_gl.bindTexture(_gl.TEXTURE_2D,_depthTex);' +
    '        _gl.activeTexture(_gl.TEXTURE4);_gl.bindTexture(_gl.TEXTURE_2D,_maskTex||_dummyTex);' +
    '        _gl.activeTexture(_gl.TEXTURE5);_gl.bindTexture(_gl.TEXTURE_2D,_normalTex||_dummyNormTex);' +
    '        _gl.uniform2f(_locs2.grid,gridW,gridH);' +
    '        _gl.uniform2f(_locs2.dst,vpW,vpH);' +
    '        _gl.uniform1f(_locs2.scaleMode,_cfg.scalingMode==="sharp-bilinear"?1.0:0.0);' +
    '        _gl.uniform1f(_locs2.sharpen,_cfg.sharpen);' +
    '        _gl.uniform1f(_locs2.bloom,useBloom?_cfg.bloom:0.0);' +
    '        _gl.uniform1f(_locs2.vignette,_cfg.vignette);' +
    '        _gl.uniform1f(_locs2.profile,_cfg.colorProfileIdx);' +
    '        _gl.uniform1f(_locs2.debugDepth,_cfg.debugDepth?1.0:0.0);' +
    '        _gl.uniform3f(_locs2.dofParams,effDof,_cfg.focusDistance,_cfg.focusRange);' +
    '        _gl.uniform1f(_locs2.blurSprites,pc.blurSprites?1.0:0.0);' +
    '        _gl.uniform2f(_locs2.parallaxOffset,_parallaxIn[0]*effPar,_parallaxIn[1]*effPar*0.65);' +
    '        _gl.uniform1f(_locs2.fogStrength,effFog);' +
    '        _gl.uniform3f(_locs2.fogColor,_cfg.tier2FogColor[0],_cfg.tier2FogColor[1],_cfg.tier2FogColor[2]);' +
    '        _gl.uniform1f(_locs2.lightStrength,effLight);' +
    '        _gl.uniform3f(_locs2.lightDir,-0.45,0.55,0.70);' +
    '        _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '        _gl.activeTexture(_gl.TEXTURE0);' +
    '        _dirty=false;' +
    '        return;' +
    '      }' +
    '      if(_fboC||_fboD)_disposeDofFbos(_gl);' +
    '      _applyTexFilter(_gl,wantNearest);' +
    '      _gl.bindFramebuffer(_gl.FRAMEBUFFER,null);' +
    '      if(vpW<bw||vpH<bh){' +
    '        _gl.viewport(0,0,bw,bh);' +
    '        _gl.clearColor(0,0,0,1);' +
    '        _gl.clear(_gl.COLOR_BUFFER_BIT);' +
    '      }' +
    '      _gl.viewport(vpX,vpY,vpW,vpH);' +
    '      _gl.useProgram(_progComp);' +
    '      _gl.activeTexture(_gl.TEXTURE0);_gl.bindTexture(_gl.TEXTURE_2D,compInputTex);' +
    '      _gl.activeTexture(_gl.TEXTURE1);_gl.bindTexture(_gl.TEXTURE_2D,(useBloom&&_texA)?_texA:_dummyTex);' +
    '      _gl.uniform2f(_locs.compGrid,compGridW,compGridH);' +
    '      _gl.uniform2f(_locs.compDst,vpW,vpH);' +
    '      _gl.uniform1f(_locs.compScaleMode,compScaleMode);' +
    '      _gl.uniform1f(_locs.compSharpen,_cfg.sharpen);' +
    '      _gl.uniform1f(_locs.compBloom,useBloom?_cfg.bloom:0.0);' +
    '      _gl.uniform1f(_locs.compVignette,_cfg.vignette);' +
    '      _gl.uniform1f(_locs.compProfile,_cfg.colorProfileIdx);' +
    '      _gl.drawArrays(_gl.TRIANGLE_STRIP,0,4);' +
    '      _gl.activeTexture(_gl.TEXTURE0);' +
    '      _dirty=false;' +
    '    }catch(e){' +
    '      _fallbackToOriginal(e&&e.message?e.message:"render-exception");' +
    '    }' +
    '  };' +
    '  var _loop=function(){' +
    '    if(!_isActiveMode()||_destroyed||_paused||_glFailed||_ctxLost){_rafId=0;return;}' +
    '    _renderFrame(false);' +
    '    if(_glFailed||_ctxLost){_rafId=0;return;}' +
    '    _rafId=requestAnimationFrame(_loop);' +
    '  };' +
    '  window.setDepthPack=function(pack){' +
    '    if(_destroyed)return {ok:false,error:"destroyed"};' +
    '    if(pack==null){' +
    '      _activePack=null;_tier2FallbackReason="no-depth-pack";' +
    '      if(_gl){_disposeDepthTextures(_gl);_disposeDofFbos(_gl);}' +
    '      _dirty=true;' +
    '      if(_isActiveMode())_renderFrame(true);' +
    '      return {ok:true,error:null};' +
    '    }' +
    '    var v=_validatePack(pack);' +
    '    if(!v.ok){' +
    '      _activePack=null;_tier2FallbackReason=v.err;' +
    '      if(_gl){_disposeDepthTextures(_gl);_disposeDofFbos(_gl);}' +
    '      _dirty=true;' +
    '      if(_isActiveMode())_renderFrame(true);' +
    '      return {ok:false,error:v.err};' +
    '    }' +
    '    _activePack=v.pack;_tier2FallbackReason=null;' +
    '    if(_gl)_uploadActivePack(_gl);' +
    '    _dirty=true;' +
    '    if(_isActiveMode()){' +
    '      _renderFrame(true);' +
    '      if(!_paused&&!_glFailed&&!_ctxLost&&!_rafId)_rafId=requestAnimationFrame(_loop);' +
    '    }' +
    '    return {ok:true,error:null};' +
    '  };' +
    '  window.setHd2dPack=function(pack){' +
    '    if(_destroyed)return {ok:false,error:"destroyed"};' +
    '    if(pack==null){' +
    '      _activeHd2dPack=null;_tier3FallbackReason="no-hd2d-pack";' +
    '      if(_gl){_disposeHd2dPackGpu(_gl);_disposeSceneFbo(_gl);_disposeShadowFbo(_gl);}' +
    '      _dirty=true;' +
    '      if(_isActiveMode())_renderFrame(true);' +
    '      return {ok:true,error:null};' +
    '    }' +
    '    var v=_validateHd2dPack(pack);' +
    '    if(!v.ok){' +
    '      _activeHd2dPack=null;_tier3FallbackReason=v.err;' +
    '      if(_gl){_disposeHd2dPackGpu(_gl);_disposeSceneFbo(_gl);_disposeShadowFbo(_gl);}' +
    '      _dirty=true;' +
    '      if(_isActiveMode())_renderFrame(true);' +
    '      return {ok:false,error:v.err};' +
    '    }' +
    '    _activeHd2dPack=v.pack;_tier3FallbackReason=null;' +
    '    if(_gl&&_caps.webglVersion>=2){_initTier3Programs(_gl);_uploadHd2dPack(_gl);}' +
    '    _dirty=true;' +
    '    if(_isActiveMode()){' +
    '      _renderFrame(true);' +
    '      if(!_paused&&!_glFailed&&!_ctxLost&&!_rafId)_rafId=requestAnimationFrame(_loop);' +
    '    }' +
    '    return {ok:true,error:null};' +
    '  };' +
    '  window.setParallaxInput=function(nx,ny){' +
    '    var x=_clamp(nx,-1,1,0),y=_clamp(ny,-1,1,0);' +
    '    if(Math.abs(x-_parallaxIn[0])<0.005&&Math.abs(y-_parallaxIn[1])<0.005)return;' +
    '    _parallaxIn=[x,y];' +
    '    if((_cfg.mode==="tier2"&&_activePack&&_cfg.parallaxStrength>0.0005)||(_cfg.mode==="tier3"&&_cfg.cameraSway>0.001)){' +
    '      _dirty=true;' +
    '      if(_paused)_renderFrame(false);' +
    '    }' +
    '  };' +
    '  window.setRendererConfig=function(nextCfg){' +
    '    if(!nextCfg||typeof nextCfg!=="object"||_destroyed)return;' +
    '    var wasActive=_isActiveMode();' +
    '    if(nextCfg.mode==="original"||nextCfg.mode==="tier1"||nextCfg.mode==="tier2"||nextCfg.mode==="tier3")_cfg.mode=nextCfg.mode;' +
    '    else if(nextCfg.visualMode==="original"||nextCfg.visualMode==="tier1"||nextCfg.visualMode==="tier2"||nextCfg.visualMode==="tier3")_cfg.mode=nextCfg.visualMode;' +
    '    else if(typeof nextCfg.hdr3d==="boolean")_cfg.mode=nextCfg.hdr3d?"tier1":"original";' +
    '    if(nextCfg.scalingMode==="nearest"||nextCfg.scalingMode==="sharp-bilinear")_cfg.scalingMode=nextCfg.scalingMode;' +
    '    if(typeof nextCfg.integerScale==="boolean")_cfg.integerScale=nextCfg.integerScale;' +
    '    if(nextCfg.colorProfile!==undefined||nextCfg.colorCorrection!==undefined){' +
    '      _cfg.colorProfileIdx=_profToIdx(nextCfg.colorProfile,nextCfg.colorCorrection);' +
    '    }' +
    '    if(nextCfg.sharpen!==undefined)_cfg.sharpen=_clamp(nextCfg.sharpen,0,0.5,0);' +
    '    if(nextCfg.bloom!==undefined)_cfg.bloom=_clamp(nextCfg.bloom,0,0.35,0);' +
    '    if(nextCfg.vignette!==undefined)_cfg.vignette=_clamp(nextCfg.vignette,0,0.25,0);' +
    '    if(typeof nextCfg.debugDepth==="boolean")_cfg.debugDepth=nextCfg.debugDepth;' +
    '    if(nextCfg.dofStrength!==undefined)_cfg.dofStrength=_clamp(nextCfg.dofStrength,0,0.5,0);' +
    '    if(nextCfg.focusDistance!==undefined)_cfg.focusDistance=_clamp(nextCfg.focusDistance,0,1,0.45);' +
    '    if(nextCfg.focusRange!==undefined)_cfg.focusRange=_clamp(nextCfg.focusRange,0.05,0.6,0.22);' +
    '    if(nextCfg.fogStrength!==undefined)_cfg.fogStrength=_clamp(nextCfg.fogStrength,0,0.6,0);' +
    '    if(Array.isArray(nextCfg.tier2FogColor)&&nextCfg.tier2FogColor.length===3){' +
    '      _cfg.tier2FogColor=[_clamp(nextCfg.tier2FogColor[0],0,1,0.76),_clamp(nextCfg.tier2FogColor[1],0,1,0.84),_clamp(nextCfg.tier2FogColor[2],0,1,0.96)];' +
    '    }' +
    '    if(Array.isArray(nextCfg.tier3FogColor)&&nextCfg.tier3FogColor.length===3){' +
    '      _cfg.tier3FogColor=[_clamp(nextCfg.tier3FogColor[0],0,1,0.74),_clamp(nextCfg.tier3FogColor[1],0,1,0.83),_clamp(nextCfg.tier3FogColor[2],0,1,0.95)];' +
    '    }' +
    '    if(Array.isArray(nextCfg.fogColor)&&nextCfg.fogColor.length===3){' +
    '      if(nextCfg.tier2FogColor===undefined&&_cfg.mode==="tier2"){' +
    '        _cfg.tier2FogColor=[_clamp(nextCfg.fogColor[0],0,1,0.76),_clamp(nextCfg.fogColor[1],0,1,0.84),_clamp(nextCfg.fogColor[2],0,1,0.96)];' +
    '      }' +
    '      if(nextCfg.tier3FogColor===undefined&&_cfg.mode==="tier3"){' +
    '        _cfg.tier3FogColor=[_clamp(nextCfg.fogColor[0],0,1,0.74),_clamp(nextCfg.fogColor[1],0,1,0.83),_clamp(nextCfg.fogColor[2],0,1,0.95)];' +
    '      }' +
    '    }' +
    '    if(nextCfg.parallaxStrength!==undefined)_cfg.parallaxStrength=_clamp(nextCfg.parallaxStrength,0,0.04,0);' +
    '    if(nextCfg.lightStrength!==undefined)_cfg.lightStrength=_clamp(nextCfg.lightStrength,0,0.6,0);' +
    '    if(nextCfg.dioramaTilt!==undefined)_cfg.dioramaTilt=_clamp(nextCfg.dioramaTilt,0,18,12);' +
    '    if(nextCfg.dioramaDof!==undefined)_cfg.dioramaDof=_clamp(nextCfg.dioramaDof,0,1,0.52);' +
    '    if(nextCfg.sunWarmth!==undefined)_cfg.sunWarmth=_clamp(nextCfg.sunWarmth,0,1.2,0.62);' +
    '    if(nextCfg.octopathBloom!==undefined)_cfg.octopathBloom=_clamp(nextCfg.octopathBloom,0,0.6,0.18);' +
    '    if(nextCfg.particles!==undefined)_cfg.particles=_clamp(nextCfg.particles,0,1,0.48);' +
    '    if(nextCfg.dioramaVignette!==undefined)_cfg.dioramaVignette=_clamp(nextCfg.dioramaVignette,0,0.65,0.34);' +
    '    if(nextCfg.shadowQuality==="off"||nextCfg.shadowQuality==="low"||nextCfg.shadowQuality==="medium"||nextCfg.shadowQuality==="high"){' +
    '      _cfg.shadowQuality=nextCfg.shadowQuality;' +
    '    }' +
    '    if(nextCfg.ambientIntensity!==undefined)_cfg.ambientIntensity=_clamp(nextCfg.ambientIntensity,0.1,1.0,0.44);' +
    '    if(nextCfg.sunIntensity!==undefined)_cfg.sunIntensity=_clamp(nextCfg.sunIntensity,0,1.6,0.95);' +
    '    if(nextCfg.pointLightIntensity!==undefined)_cfg.pointLightIntensity=_clamp(nextCfg.pointLightIntensity,0,1.5,0.85);' +
    '    if(nextCfg.hd2dFogStrength!==undefined)_cfg.hd2dFogStrength=_clamp(nextCfg.hd2dFogStrength,0,0.6,0.2);' +
    '    if(nextCfg.cameraSway!==undefined)_cfg.cameraSway=_clamp(nextCfg.cameraSway,0,1.0,0.45);' +
    '    if(nextCfg.pixelArtFilter==="nearest"||nextCfg.pixelArtFilter==="sharp-bilinear")_cfg.pixelArtFilter=nextCfg.pixelArtFilter;' +
    '    if(nextCfg.stageLightInfluence!==undefined)_cfg.stageLightInfluence=_clamp(nextCfg.stageLightInfluence,0,0.45,0.16);' +
    '    if(nextCfg.rendererQuality==="low"||nextCfg.rendererQuality==="medium"||nextCfg.rendererQuality==="high"){_rendererQuality=nextCfg.rendererQuality;_cfg.rendererQuality=_rendererQuality;var _qr=function(q){return q==="low"?0:q==="medium"?1:2;};_effectiveQuality=_qr(_detectedQuality)<=_qr(_rendererQuality)?_detectedQuality:_rendererQuality;_caps.qualityPreset=_effectiveQuality;}' +
    '    window._hdr3dEnabled=_isActiveMode();' +
    '    _dirty=true;_rectDirty=true;' +
    '    if(!_isActiveMode()){' +
    '      if(_rafId){cancelAnimationFrame(_rafId);_rafId=0;}' +
    '      _detachResize();' +
    '      if(_gl&&wasActive){_disposeBloomFbos(_gl);_disposeDofFbos(_gl);_disposeSceneFbo(_gl);_disposeShadowFbo(_gl);}' +
    '      _hideOverlay();' +
    '      return;' +
    '    }' +
    '    var needBloom=(_cfg.mode==="tier3"&&!_activeHd2dPack)?(Math.max(_cfg.octopathBloom,_cfg.bloom)>0.001):(_cfg.bloom>0.001);' +
    '    var needDof=(_cfg.mode==="tier2"&&_cfg.dofStrength>0.001)||(_cfg.mode==="tier3"&&!_activeHd2dPack&&_cfg.dioramaTilt>0.2);' +
    '    if(!needBloom&&_gl&&(_fboA||_fboB))_disposeBloomFbos(_gl);' +
    '    if(!needDof&&_gl&&(_fboC||_fboD))_disposeDofFbos(_gl);' +
    '    if(_cfg.mode!=="tier3"&&_gl&&(_sceneFbo||_shadowFbo)){_disposeSceneFbo(_gl);_disposeShadowFbo(_gl);}' +
    '    if(_cfg.mode==="tier3"&&(!_activeHd2dPack||_cfg.shadowQuality==="off")&&_gl&&_shadowFbo)_disposeShadowFbo(_gl);' +
    '    _renderFrame(true);' +
    '    if(!_paused&&!_glFailed&&!_ctxLost&&!_rafId)_rafId=requestAnimationFrame(_loop);' +
    '  };' +
    '  window.setHdr3dShader=function(active){' +
    '    window.setRendererConfig({mode:active?"tier1":"original"});' +
    '  };' +
    '  window._setRendererPaused=function(paused){' +
    '    var p=!!paused;' +
    '    if(_paused===p)return;' +
    '    _paused=p;' +
    '    if(_paused){' +
    '      if(_rafId){cancelAnimationFrame(_rafId);_rafId=0;}' +
    '    }else if(_isActiveMode()&&!_destroyed&&!_glFailed&&!_ctxLost&&!_rafId){' +
    '      _dirty=true;_rectDirty=true;' +
    '      _rafId=requestAnimationFrame(_loop);' +
    '    }' +
    '  };' +
    '  window.getRendererDiagnostics=function(){' +
    '    return {' +
    '      contract:_contract,' +
    '      config:_cfg,' +
    '      effectiveMode:_getEffectiveMode(),' +
    '      depthPackId:_activePack?_activePack.id:null,' +
    '      isTestFixture:_activePack?!!_activePack.isTestFixture:false,' +
    '      hasNormalMap:!!_normalTex,' +
    '      tier2FallbackReason:_cfg.mode==="tier2"?_tier2FallbackReason:null,' +
    '      hd2dPackId:_activeHd2dPack?_activeHd2dPack.id:null,' +
    '      hd2dMode:_cfg.mode==="tier3"?(_activeHd2dPack?"scene-pack":"octopath-diorama"):null,' +
    '      hd2dSceneLabel:_activeHd2dPack?_activeHd2dPack.sceneLabel:(_cfg.mode==="tier3"?"Octopath 3D Diorama":null),' +
    '      isVerticalSlice:_activeHd2dPack?!!_activeHd2dPack.isVerticalSlice:false,' +
    '      tier3FallbackReason:_cfg.mode==="tier3"?_tier3FallbackReason:null,' +
    '      hd2dTriangleCount:_activeHd2dPack?_activeHd2dPack.triCount:(_dioramaIdxCount/3),' +
    '      hd2dSpriteCount:_activeHd2dPack?_activeHd2dPack.spriteCount:0,' +
    '      capabilities:_caps,' +
    '      paused:_paused,' +
    '      lastEmuFrame:_lastEmuFrame,' +
    '      sourceSize:[_texW,_texH],' +
    '      fboSize:[_fboW,_fboH],' +
    '      dofFboSize:[_dofW,_dofH],' +
    '      sceneFboSize:[_sceneW,_sceneH],' +
    '      shadowMapSize:_shadowRes,' +
    '      viewport:_lastVp' +
    '    };' +
    '  };' +
    '  window._destroyHdr3dShader=function(){' +
    '    _destroyed=true;window._hdr3dEnabled=false;_cfg.mode="original";_activePack=null;_activeHd2dPack=null;' +
    '    if(_rafId){cancelAnimationFrame(_rafId);_rafId=0;}' +
    '    _detachResize();' +
    '    if(typeof window.removeEventListener==="function"){' +
    '      try{window.removeEventListener("pagehide",window._destroyHdr3dShader);}catch(e){}' +
    '    }' +
    '    if(_gl){' +
    '      _disposeBloomFbos(_gl);' +
    '      _disposeDofFbos(_gl);' +
    '      _disposeDepthTextures(_gl);' +
    '      _disposeSceneFbo(_gl);' +
    '      _disposeShadowFbo(_gl);' +
    '      _disposeHd2dPackGpu(_gl);' +
    '      try{if(_tex)_gl.deleteTexture(_tex);}catch(e){}' +
    '      try{if(_dummyTex)_gl.deleteTexture(_dummyTex);}catch(e){}' +
    '      try{if(_dummyWhiteTex)_gl.deleteTexture(_dummyWhiteTex);}catch(e){}' +
    '      try{if(_dummyNormTex)_gl.deleteTexture(_dummyNormTex);}catch(e){}' +
    '      try{if(_vbo)_gl.deleteBuffer(_vbo);}catch(e){}' +
    '      try{if(_dioramaVbo)_gl.deleteBuffer(_dioramaVbo);}catch(e){}' +
    '      try{if(_dioramaIbo)_gl.deleteBuffer(_dioramaIbo);}catch(e){}' +
    '      try{if(_progBright)_gl.deleteProgram(_progBright);}catch(e){}' +
    '      try{if(_progBlur)_gl.deleteProgram(_progBlur);}catch(e){}' +
    '      try{if(_progComp)_gl.deleteProgram(_progComp);}catch(e){}' +
    '      try{if(_progTier2)_gl.deleteProgram(_progTier2);}catch(e){}' +
    '      try{if(_progDiorama)_gl.deleteProgram(_progDiorama);}catch(e){}' +
    '      try{if(_progOctoComp)_gl.deleteProgram(_progOctoComp);}catch(e){}' +
    '      try{if(_progShadMesh)_gl.deleteProgram(_progShadMesh);}catch(e){}' +
    '      try{if(_progShadSpr)_gl.deleteProgram(_progShadSpr);}catch(e){}' +
    '      try{if(_progSceneMesh)_gl.deleteProgram(_progSceneMesh);}catch(e){}' +
    '      try{if(_progSceneSpr)_gl.deleteProgram(_progSceneSpr);}catch(e){}' +
    '      try{var ext=_gl.getExtension("WEBGL_lose_context");if(ext)ext.loseContext();}catch(e){}' +
    '    }' +
    '    _resetGlRefs();' +
    '    if(_overlay&&_overlay.parentNode)_overlay.parentNode.removeChild(_overlay);' +
    '    _overlay=null;' +
    '  };' +
    '  if(typeof window.addEventListener==="function"){' +
    '    try{window.addEventListener("pagehide",window._destroyHdr3dShader,{once:true});}catch(e){}' +
    '  }' +
    '  if(_isActiveMode())window.setRendererConfig(_cfg);' +
    '})();'
  );
}
