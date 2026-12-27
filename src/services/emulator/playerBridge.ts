import type { Tier1Config, RendererQuality } from '../../renderer/types.ts';
import type { Tier2Config } from '../../renderer/depthTypes.ts';
import type { Tier3Config } from '../../renderer/hd2dTypes.ts';
import {
  getFrameContract,
  resolveTier1Config,
  resolveTier2Config,
  resolveTier3Config,
  DEFAULT_RENDERER_QUALITY,
} from '../../renderer/types.ts';
import { buildIframeRendererScript } from '../../renderer/iframeRendererScript.ts';

export interface PlayerHtmlOptions {
  hdr3d?: boolean;
  tier1?: Partial<Tier1Config>;
  tier2?: Partial<Tier2Config>;
  tier3?: Partial<Tier3Config>;
  shaders?: Record<string, any>;
  gameId?: string | null;
  /** User's preferred renderer quality preset; the iframe caps it by detected GPU capability. */
  rendererQuality?: RendererQuality;
}

function safeJsonForScript(v: unknown): string {
  return JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// ============================================================================
// EMULATORJS IFRAME PLAYER HTML BUILDER
// ============================================================================
export function buildPlayerHtml(
  core: string,
  romUrl: string,
  title?: string,
  options?: PlayerHtmlOptions
): string {
  const mergedInput: Record<string, any> = {
    ...(options?.shaders || {}),
    ...(options?.tier1 || {}),
    ...(options?.tier2 || {}),
    ...(options?.tier3 || {}),
  };
  if (options?.tier1?.mode) {
    mergedInput.visualMode = options.tier1.mode;
  } else if (options?.hdr3d !== undefined && mergedInput.visualMode === undefined) {
    mergedInput.hdr3d = Boolean(options?.hdr3d);
  }
  const resolvedTier1 = resolveTier1Config(mergedInput, options?.gameId);
  const resolvedTier2 = resolveTier2Config(mergedInput, options?.gameId);
  const resolvedTier3 = resolveTier3Config(mergedInput, options?.gameId);
  const rendererQuality: RendererQuality =
    options?.rendererQuality === 'low' ||
    options?.rendererQuality === 'medium' ||
    options?.rendererQuality === 'high'
      ? options.rendererQuality
      : DEFAULT_RENDERER_QUALITY;
  const frameContract = getFrameContract(core, resolvedTier1.coreColorCorrection);
  const isNds = core === 'nds' || core === 'melonds' || core === 'desmume' || core === 'desmume2015';
  const effectiveCore = isNds ? 'desmume2015' : core;
  const isGba = frameContract.core === 'gba';
  const coreOptsJson = isGba
    ? frameContract.coreColorCorrection
      ? '{"mgba_frameskip":"0","mgba_color_correction":"Auto"}'
      : '{"mgba_frameskip":"0","mgba_color_correction":"OFF"}'
    : '{}';
  const close = '<' + '/script>';
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">' +
    '<style>' +
    'html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;touch-action:none;user-select:none}' +
    '#game{width:100%;height:100%}canvas{image-rendering:pixelated;touch-action:none}' +
    '.ejs_virtualGamepad_parent,.ejs_virtualGamepad_parent *,' +
    '.ejs_virtualGamepad_top,.ejs_virtualGamepad_bottom,.ejs_virtualGamepad_left,.ejs_virtualGamepad_right,' +
    '.ejs_dpad_main,.ejs_dpad_vertical,.ejs_dpad_horizontal,' +
    '.ejs_virtual_gamepad,.ejs_menu_bar,.ejs_context_menu,#ejs_menu_bar,.ejs_message,' +
    'div[class*="virtualGamepad"],div[class*="dpad"],div[class*="gamepad"],div[class*="touch"]{' +
    'display:none!important;opacity:0!important;pointer-events:none!important;visibility:hidden!important;' +
    'width:0!important;height:0!important;overflow:hidden!important}' +
    '</style></head><body>' +
    '<div id="game"></div><script>' +
    'var _isNds=' + (isNds ? 'true' : 'false') + ';' +
    'var _targetOrigin=(window.location.origin&&window.location.origin!=="null")?window.location.origin:"*";' +
    'var _parentSearch="";try{_parentSearch=parent.location.search||"";}catch(e){}' +
    'var _canThread=(typeof window.SharedArrayBuffer==="function"&&window.crossOriginIsolated===true&&!/[?&]nothread=1/.test(_parentSearch));' +
    'var _initFrameskip=_isNds?(_canThread?"1":"2"):"0";' +
    'var _curFrameskip=_isNds?(_canThread?1:2):0;' +
    'var _ndsCores=_canThread?"2":"1";' +
    (isNds
      ? 'if(/[?&]debug=1/.test(_parentSearch)){(function(){var d=document.createElement("div");d.style.cssText="position:fixed;left:0;top:0;right:0;max-height:40%;overflow:hidden;z-index:99999;pointer-events:none;background:rgba(0,0,0,.75);color:#0f0;font:10px monospace;white-space:pre-wrap";var L=["threads="+_canThread+" isolated="+window.crossOriginIsolated];var r=function(){d.textContent=L.slice(-12).join("\\n")+"\\nfps="+(window.getMeasuredFps?window.getMeasuredFps():0)+" skip="+_curFrameskip};var a=function(m){L.push(String(m).slice(0,160));r()};window.addEventListener("error",function(e){a("ERR "+e.message)});window.addEventListener("unhandledrejection",function(e){a("REJ "+(e.reason&&e.reason.message||e.reason))});document.addEventListener("DOMContentLoaded",function(){document.body.appendChild(d);r()});window._debugIv=setInterval(r,1000)})()}'
      : '') +
    '(function(){' +
    '  var origGetCtx=HTMLCanvasElement.prototype.getContext;' +
    '  if(typeof origGetCtx==="function"){' +
    '    HTMLCanvasElement.prototype.getContext=function(type,attrs){' +
    '      if((type==="webgl"||type==="webgl2"||type==="experimental-webgl")&&(!this.dataset||this.dataset.rsShaderOverlay!=="1")){' +
    '        var nextAttrs={};' +
    '        if(attrs&&typeof attrs==="object"){' +
    '          for(var k in attrs){if(Object.prototype.hasOwnProperty.call(attrs,k))nextAttrs[k]=attrs[k];}' +
    '        }' +
    (isNds
      ? '        nextAttrs.alpha=false;nextAttrs.depth=false;nextAttrs.stencil=false;nextAttrs.antialias=false;nextAttrs.powerPreference="high-performance";nextAttrs.preserveDrawingBuffer=false;'
      : '        nextAttrs.preserveDrawingBuffer=true;') +
    '        return origGetCtx.call(this,type,nextAttrs);' +
    '      }' +
    '      return origGetCtx.apply(this,arguments);' +
    '    };' +
    '  }' +
    '})();' +
    'window.EJS_player="#game";' +
    'window.EJS_core=' + safeJsonForScript(effectiveCore) + ';' +
    'window.EJS_gameUrl=' + safeJsonForScript(romUrl) + ';' +
    'window.EJS_gameName=' + safeJsonForScript(title || 'game') + ';' +
    'window.EJS_pathtodata="https://cdn.emulatorjs.org/stable/data/";' +
    'window.EJS_startOnLoaded=true;' +
    (isNds ? 'window.EJS_threads=_canThread;window.EJS_rewindEnabled=false;' : '') +
    'window.EJS_fixedSaveInterval=' + (isNds ? '45000' : '10000') + ';' +
    'window.EJS_VirtualGamepadSettings=[];' +
    'window.EJS_coreOpts=' + (isNds
      ? 'JSON.stringify({desmume_frameskip:_initFrameskip,desmume_cpu_mode:"jit",desmume_advanced_timing:"enabled",desmume_num_cores:_ndsCores,desmume_internal_resolution:"256x192",desmume_pointer_type:"touch",desmume_pointer_mouse:"enabled",desmume_gfx_edgemark:"disabled",desmume_gfx_linehack:"disabled",desmume_gfx_txthack:"disabled",desmume_screens_layout:"top/bottom",desmume_screens_gap:"0"})'
      : coreOptsJson) + ';' +
    'window.EJS_defaultOptions=' + (isNds
      ? '{"vsync":"disabled","virtual-gamepad":"disabled","settings.virtual-gamepad":"disabled","ff-ratio":"2","rewindEnabled":"disabled","settings.rewindEnabled":"disabled","rewind-granularity":"0","retroarch_core":"desmume2015","desmume_cpu_mode":"jit","desmume_advanced_timing":"enabled","desmume_internal_resolution":"256x192","desmume_pointer_type":"touch","desmume_pointer_mouse":"enabled","desmume_gfx_edgemark":"disabled","desmume_gfx_linehack":"disabled","desmume_gfx_txthack":"disabled","desmume_screens_layout":"top/bottom","desmume_screens_gap":"0"}'
      : '{"virtual-gamepad":"disabled","settings.virtual-gamepad":"disabled","ff-ratio":"2","rewindEnabled":"enabled"}') + ';' +
    (isNds
      ? 'window.EJS_defaultOptions.ejs_threads=_canThread?"enabled":"disabled";window.EJS_defaultOptions.desmume_frameskip=_initFrameskip;window.EJS_defaultOptions["settings.desmume_frameskip"]=_initFrameskip;window.EJS_defaultOptions.desmume_num_cores=_ndsCores;'
      : '') +
    'window.EJS_retroarchOpts=[' +
    '  {name:"video_font_enable",default:false,isString:false},' +
    '  {name:"notification_show_fast_forward",default:false,isString:false},' +
    '  {name:"fastforward_frameskip",default:true,isString:false},' +
    '  {name:"fastforward_ratio",default:0.0,isString:false},' +
    '  {name:"input_poll_type_behavior",default:2,isString:false},' +
    '  {name:"rewind_enable",default:' + (isNds ? 'false' : 'true') + ',isString:false},' +
    '  {name:"rewind_granularity",default:' + (isNds ? '0' : '6') + ',isString:false},' +
    '  {name:"rewind_buffer_size",default:' + (isNds ? '0' : '20') + ',isString:false}' +
    '];' +
    'var _realGM=undefined;' +
    'Object.defineProperty(window,"EJS_GameManager",{' +
    '  configurable:true,enumerable:true,' +
    '  get:function(){return _realGM;},' +
    '  set:function(cls){' +
    '    _realGM=cls;' +
    '    if(_realGM&&_realGM.prototype&&_realGM.prototype.getRetroArchCfg){' +
    '      var _origCfg=_realGM.prototype.getRetroArchCfg;' +
    '      _realGM.prototype.getRetroArchCfg=function(){' +
    '        var cfg=_origCfg.call(this);' +
    '        cfg=cfg.replace(/fastforward_ratio\\s*=\\s*[^\\n]+/g,"fastforward_ratio = 0.0");' +
    '        cfg=cfg.replace(/input_poll_type_behavior\\s*=\\s*[^\\n]+/g,"input_poll_type_behavior = 2");' +
    '        cfg+="video_font_enable = false\\n";' +
    '        cfg+="notification_show_fast_forward = false\\n";' +
    '        cfg+="fastforward_frameskip = true\\n";' +
    '        cfg+="fastforward_ratio = 0.0\\n";' +
    '        cfg+="input_poll_type_behavior = 2\\n";' +
    '        cfg+="rewind_enable = \\"' + (isNds ? 'false' : 'true') + '\\"\\n";' +
    '        cfg+="rewind_granularity = \\"' + (isNds ? '0' : '6') + '\\"\\n";' +
    '        cfg+="rewind_buffer_size = \\"' + (isNds ? '0' : '20') + '\\"\\n";' +
    '        return cfg;' +
    '      };' +
    '    }' +
    '  }' +
    '});' +
    'var _audioCtxs=[];' +
    'var _OrigAC=window.AudioContext||window.webkitAudioContext;' +
    'if(_OrigAC){' +
    '  var _PatchedAC=function(o){var c=o!==undefined?new _OrigAC(o):new _OrigAC();_audioCtxs.push(c);return c;};' +
    '  _PatchedAC.prototype=_OrigAC.prototype;' +
    '  window.AudioContext=_PatchedAC;' +
    '  if(window.webkitAudioContext)window.webkitAudioContext=_PatchedAC;' +
    '}' +
    'window.unlockAudio=function(){' +
    '  try{' +
    '    _audioCtxs.forEach(function(c){if(c&&c.state==="suspended"&&typeof c.resume==="function")c.resume().catch(function(){});});' +
    '    var emu=window.EJS_emulator;' +
    '    if(emu&&emu.Module&&emu.Module.AL&&emu.Module.AL.currentCtx&&emu.Module.AL.currentCtx.ctx){' +
    '      var actx=emu.Module.AL.currentCtx.ctx;' +
    '      if(actx&&actx.state==="suspended"&&typeof actx.resume==="function")actx.resume().catch(function(){});' +
    '    }' +
    '  }catch(e){}' +
    '};' +
    'var _dispatchKb=function(kName,down){' +
    '  var keyMap={' +
    '    up:["ArrowUp",38],down:["ArrowDown",40],left:["ArrowLeft",37],right:["ArrowRight",39],' +
    '    actiona:["x",88],a:["x",88],actionb:["z",90],b:["z",90],' +
    '    actionx:["s",83],x:["s",83],actiony:["a",65],y:["a",65],' +
    '    start:["Enter",13],select:["v",86],' +
    '    btnl:["q",81],l:["q",81],btnr:["e",69],r:["e",69]' +
    '  };' +
    '  var k=keyMap[kName];' +
    '  if(k){' +
    '    try{' +
    '      var ev=new KeyboardEvent(down?"keydown":"keyup",{' +
    '        key:k[0],code:k[0],bubbles:true,cancelable:true' +
    '      });' +
    '      Object.defineProperty(ev,"keyCode",{get:function(){return k[1];}});' +
    '      Object.defineProperty(ev,"which",{get:function(){return k[1];}});' +
    '      var target=document.getElementById("game")||document.querySelector("canvas")||window;' +
    '      target.dispatchEvent(ev);' +
    '    }catch(e){}' +
    '  }' +
    '};' +
    'var _btnIndexMap={actionb:0,b:0,actiony:1,y:1,select:2,start:3,up:4,down:5,left:6,right:7,actiona:8,a:8,actionx:9,x:9,btnl:10,l:10,btnr:11,r:11};' +
    'var _btnDownFrame={};' +
    'var _btnReleaseRaf={};' +
    'var _btnReleaseTimer={};' +
    'var _clearPendingRelease=function(idx){' +
    '  if(_btnReleaseRaf[idx]){cancelAnimationFrame(_btnReleaseRaf[idx]);delete _btnReleaseRaf[idx];}' +
    '  if(_btnReleaseTimer[idx]){clearTimeout(_btnReleaseTimer[idx]);delete _btnReleaseTimer[idx];}' +
    '};' +
    'var _getFrameNum=function(gm){' +
    '  try{return gm&&typeof gm.getFrameNum==="function"?gm.getFrameNum():-1;}catch(e){return -1;}' +
    '};' +
    'var _commitButtonBit=function(idx,down){' +
    '  var emu=window.EJS_emulator;' +
    '  var gm=emu&&emu.gameManager;' +
    '  if(!gm||typeof gm.simulateInput!=="function")return false;' +
    '  _clearPendingRelease(idx);' +
    '  if(down){' +
    '    _btnDownFrame[idx]=_getFrameNum(gm);' +
    '    gm.simulateInput(0,idx,1);' +
    '    return true;' +
    '  }' +
    '  var downFrame=_btnDownFrame[idx];' +
    '  var curFrame=_getFrameNum(gm);' +
    '  if(curFrame===-1||downFrame===undefined||curFrame>downFrame){' +
    '    delete _btnDownFrame[idx];' +
    '    gm.simulateInput(0,idx,0);' +
    '    return true;' +
    '  }' +
    '  var waitNextFrame=function(){' +
    '    delete _btnReleaseRaf[idx];' +
    '    var f=_getFrameNum(gm);' +
    '    if(f===-1||f>downFrame){' +
    '      _clearPendingRelease(idx);' +
    '      delete _btnDownFrame[idx];' +
    '      try{gm.simulateInput(0,idx,0);}catch(e){}' +
    '      return;' +
    '    }' +
    '    _btnReleaseRaf[idx]=requestAnimationFrame(waitNextFrame);' +
    '  };' +
    '  _btnReleaseRaf[idx]=requestAnimationFrame(waitNextFrame);' +
    '  _btnReleaseTimer[idx]=setTimeout(function(){' +
    '    _clearPendingRelease(idx);' +
    '    delete _btnDownFrame[idx];' +
    '    try{gm.simulateInput(0,idx,0);}catch(e){}' +
    '  },34);' +
    '  return true;' +
    '};' +
    'window.simulateButton=function(name,down){' +
    '  var key=String(name).toLowerCase();' +
    '  var idx=_btnIndexMap[key];' +
    '  window._markInteracted&&window._markInteracted();' +
    '  if(down&&!window._audioUnlocked){' +
    '    window._audioUnlocked=true;' +
    '    window.unlockAudio&&window.unlockAudio();' +
    '  }' +
    '  var handled=false;' +
    '  if(idx!==undefined){' +
    '    try{handled=_commitButtonBit(idx,down);}catch(e){}' +
    '  }' +
    '  if(!handled){' +
    '    _dispatchKb(key,down);' +
    '  }' +
    '};' +
    'window.setButtonBit=function(idx,down){' +
    '  window._markInteracted&&window._markInteracted();' +
    '  if(down&&!window._audioUnlocked){window._audioUnlocked=true;window.unlockAudio&&window.unlockAudio();}' +
    '  try{' +
    '    if(_commitButtonBit(idx,down))return;' +
    '  }catch(e){}' +
    '  var revMap={0:"actionb",1:"actiony",2:"select",3:"start",4:"up",5:"down",6:"left",7:"right",8:"actiona",9:"actionx",10:"btnl",11:"btnr"};' +
    '  var name=revMap[idx];' +
    '  if(name)_dispatchKb(name,down);' +
    '};' +
    'window.setRewind=function(active){' +
    '  try{' +
    '    var emu=window.EJS_emulator;' +
    '    if(!emu)return;' +
    '    var gm=emu.gameManager;' +
    '    var v=active?1:0;' +
    '    if(gm){' +
    '      if(typeof gm.simulateInput==="function"){try{gm.simulateInput(0,28,v);}catch(e){}}' +
    '      if(gm.functions&&typeof gm.functions.toggleRewind==="function"){try{gm.functions.toggleRewind(v);}catch(e){}}' +
    '    }' +
    '  }catch(e){}' +
    '};' +
    'window.setPaused=function(p){if(window._setRendererPaused)window._setRendererPaused(!!p);};' +
    'window.addEventListener("message",function(ev){' +
    '  if(ev.source!==window.parent)return;' +
    '  try{' +
    '    if(ev.data&&ev.data.type==="ejs-set-rewind"){' +
    '      window.setRewind(!!ev.data.active);' +
    '    }else if(ev.data&&ev.data.type==="ejs-set-hdr3d"){' +
    '      if(typeof window.setHdr3dShader==="function")window.setHdr3dShader(!!ev.data.active);' +
    '    }else if(ev.data&&ev.data.type==="ejs-set-renderer-config"){' +
    '      if(typeof window.setRendererConfig==="function")window.setRendererConfig(ev.data.config);' +
    '    }else if(ev.data&&ev.data.type==="ejs-set-depth-pack"){' +
    '      if(typeof window.setDepthPack==="function")window.setDepthPack(ev.data.pack);' +
    '    }else if(ev.data&&ev.data.type==="ejs-set-hd2d-pack"){' +
    '      if(typeof window.setHd2dPack==="function")window.setHd2dPack(ev.data.pack);' +
    '    }else if(ev.data&&ev.data.type==="ejs-set-parallax"){' +
    '      if(typeof window.setParallaxInput==="function")window.setParallaxInput(ev.data.x,ev.data.y);' +
    '    }' +
    '  }catch(e){}' +
    '});' +
    'window.setFastForward=function(active,ratio){' +
    '  try{' +
    '    var emu=window.EJS_emulator;' +
    '    if(!emu)return;' +
    '    var gm=emu.gameManager;' +
    '    var r=typeof ratio==="number"&&ratio>=1?ratio:2;' +
    '    if(active){' +
    '      if(typeof emu.handleSpecialOptions==="function"){' +
    '        var wasFastForward=emu.isFastForward===true;' +
    '        emu.handleSpecialOptions("ff-ratio",String(r));' +
    '        if(!wasFastForward){' +
    '          emu.handleSpecialOptions("fastForward","enabled");' +
    '        }else if(gm&&typeof gm.setFastForwardRatio==="function"&&typeof gm.toggleFastForward==="function"){' +
    '          gm.setFastForwardRatio(r);' +
    '          gm.toggleFastForward(0);' +
    '          gm.toggleFastForward(1);' +
    '        }' +
    '      }else if(gm&&typeof gm.setFastForwardRatio==="function"&&typeof gm.toggleFastForward==="function"){' +
    '        var wasActive=emu.isFastForward===true;' +
    '        gm.setFastForwardRatio(r);' +
    '        if(wasActive)gm.toggleFastForward(0);' +
    '        gm.toggleFastForward(1);' +
    '        emu.isFastForward=true;' +
    '      }' +
    '    }else{' +
    '      if(typeof emu.handleSpecialOptions==="function"){' +
    '        emu.handleSpecialOptions("fastForward","disabled");' +
    '      }else if(gm&&typeof gm.toggleFastForward==="function"){' +
    '        gm.toggleFastForward(0);' +
    '      }' +
    '      emu.isFastForward=false;' +
    '      if(gm&&typeof gm.setFastForwardRatio==="function")gm.setFastForwardRatio(1);' +
    '    }' +
    '  }catch(e){}' +
    '};' +
    'window._toU8=function(b){' +
    '  if(!b)return null;' +
    '  if(b instanceof Uint8Array)return b;' +
    '  if(ArrayBuffer.isView(b))return new Uint8Array(b.buffer,b.byteOffset,b.byteLength);' +
    '  if(b instanceof ArrayBuffer)return new Uint8Array(b);' +
    '  if(Array.isArray(b))return new Uint8Array(b);' +
    '  if(typeof b==="object"){var v=Object.values(b);if(v.length>0)return new Uint8Array(v);}' +
    '  return null;' +
    '};' +
    'var _safeGameName=function(){return String(window.EJS_gameName||"game").replace(/[\\\\/]+/g,"_");};' +
    'var _hashSrm=function(srm){' +
    '  var h=0,nonEmpty=false;' +
    '  for(var i=0;i<srm.length;i++){' +
    '    var b=srm[i];' +
    '    if(b!==0&&b!==255)nonEmpty=true;' +
    '    h=((h<<5)-h+b)|0;' +
    '  }' +
    '  return {h:h,nonEmpty:nonEmpty};' +
    '};' +
    'window.loadSrmData=function(srmBytes,rtcBytes){' +
    '  try{' +
    '    if(!window.EJS_emulator||!window.EJS_emulator.gameManager)return false;' +
    '    var gm=window.EJS_emulator.gameManager;' +
    '    var mod=gm.Module||window.EJS_emulator.Module;' +
    '    var fs=gm.FS||(mod&&mod.FS);' +
    '    var srmArr=window._toU8(srmBytes);' +
    '    var rtcArr=window._toU8(rtcBytes);' +
    '    var writeFiles=function(){' +
    '      if(!fs)return;' +
    '      try{fs.mkdir("/data");}catch(e){}' +
    '      try{fs.mkdir("/data/saves");}catch(e){}' +
    '      var paths=[];' +
    '      if(typeof gm.getSaveFilePath==="function"){try{paths.push(gm.getSaveFilePath());}catch(e){}}' +
    '      if(gm.savePath)paths.push(gm.savePath);' +
    '      if(window.EJS_gameName){' +
    '        var safeName=_safeGameName();' +
    '        paths.push("/data/saves/"+safeName+".srm");' +
    '        paths.push("/data/saves/"+safeName+".sav");' +
    '      }' +
    '      try{' +
    '        var existing=fs.readdir("/data/saves");' +
    '        existing.forEach(function(fn){' +
    '          if(fn!=="."&&fn!==".."&&(fn.endsWith(".srm")||fn.endsWith(".sav")))paths.push("/data/saves/"+fn);' +
    '        });' +
    '      }catch(e){}' +
    '      paths.forEach(function(p){' +
    '        if(!p)return;' +
    '        if(srmArr){try{fs.writeFile(p,srmArr);}catch(e){}}' +
    '        if(rtcArr){var r=p.replace(/\\.[^/.]+$/,".rtc");try{fs.writeFile(r,rtcArr);}catch(e){}}' +
    '      });' +
    '    };' +
    '    var applyWasmMemory=function(){' +
    '      writeFiles();' +
    '      if(typeof gm.loadSaveFiles==="function"){try{gm.loadSaveFiles();}catch(e){}}' +
    '      if(mod&&mod.HEAPU8){' +
    '        var getMemData=mod._retro_get_memory_data||(gm.functions&&gm.functions.getMemoryData);' +
    '        var getMemSize=mod._retro_get_memory_size||(gm.functions&&gm.functions.getMemorySize);' +
    '        if(typeof getMemData==="function"&&typeof getMemSize==="function"){' +
    '          if(srmArr){' +
    '            var ptr=getMemData(0),sz=getMemSize(0);' +
    '            if(ptr&&sz>0)mod.HEAPU8.set(srmArr.subarray(0,Math.min(srmArr.length,sz)),ptr);' +
    '          }' +
    '          if(rtcArr){' +
    '            var rPtr=getMemData(1),rSz=getMemSize(1);' +
    '            if(rPtr&&rSz>0)mod.HEAPU8.set(rtcArr.subarray(0,Math.min(rtcArr.length,rSz)),rPtr);' +
    '          }' +
    '        }' +
    '      }' +
    '    };' +
    '    applyWasmMemory();' +
    '    if(srmArr){var _lh=_hashSrm(srmArr);if(_lh.nonEmpty)_lastSrmHash=_lh.h;}' +
    '    if(fs&&typeof fs.syncfs==="function"){try{fs.syncfs(false,function(){});}catch(e){}}' +
    '    return true;' +
    '  }catch(e){console.error("loadSrmData err",e);return false;}' +
    '};' +
    'window.getSrmData=function(){' +
    '  try{' +
    '    if(!window.EJS_emulator||!window.EJS_emulator.gameManager)return null;' +
    '    var gm=window.EJS_emulator.gameManager;' +
    '    var mod=gm.Module||window.EJS_emulator.Module;' +
    '    if(mod&&mod.HEAPU8){' +
    '      var getMemData=mod._retro_get_memory_data||(gm.functions&&gm.functions.getMemoryData);' +
    '      var getMemSize=mod._retro_get_memory_size||(gm.functions&&gm.functions.getMemorySize);' +
    '      if(typeof getMemData==="function"&&typeof getMemSize==="function"){' +
    '        var ptr=getMemData(0),sz=getMemSize(0);' +
    '        if(ptr&&sz>0)return new Uint8Array(mod.HEAPU8.buffer,ptr,sz).slice();' +
    '      }' +
    '    }' +
    '    if(typeof gm.saveSaveFiles==="function"){try{gm.saveSaveFiles();}catch(e){}}' +
    '    if(typeof gm.getSaveFile==="function"){' +
    '      var sf=gm.getSaveFile(false);' +
    '      if(sf&&sf.length>0)return new Uint8Array(sf).slice();' +
    '    }' +
    '    var fs=gm.FS||(mod&&mod.FS);' +
    '    var p=typeof gm.getSaveFilePath==="function"?gm.getSaveFilePath():("/data/saves/"+_safeGameName()+".srm");' +
    '    if(fs&&fs.readFile){var rf=fs.readFile(p);return rf?new Uint8Array(rf).slice():null;}' +
    '  }catch(e){}' +
    '  return null;' +
    '};' +
    'window.getRtcData=function(){' +
    '  try{' +
    '    if(!window.EJS_emulator||!window.EJS_emulator.gameManager)return null;' +
    '    var gm=window.EJS_emulator.gameManager;' +
    '    var mod=gm.Module||window.EJS_emulator.Module;' +
    '    if(mod&&mod.HEAPU8){' +
    '      var getMemData=mod._retro_get_memory_data||(gm.functions&&gm.functions.getMemoryData);' +
    '      var getMemSize=mod._retro_get_memory_size||(gm.functions&&gm.functions.getMemorySize);' +
    '      if(typeof getMemData==="function"&&typeof getMemSize==="function"){' +
    '        var rPtr=getMemData(1),rSz=getMemSize(1);' +
    '        if(rPtr&&rSz>0)return new Uint8Array(mod.HEAPU8.buffer,rPtr,rSz).slice();' +
    '      }' +
    '    }' +
    '    if(typeof gm.saveSaveFiles==="function"){try{gm.saveSaveFiles();}catch(e){}}' +
    '    var fs=gm.FS||(mod&&mod.FS);' +
    '    var p=typeof gm.getSaveFilePath==="function"?gm.getSaveFilePath():("/data/saves/"+_safeGameName()+".srm");' +
    '    var r=p.replace(/\\.[^/.]+$/,".rtc");' +
    '    if(fs&&fs.readFile){var rf=fs.readFile(r);return rf?new Uint8Array(rf).slice():null;}' +
    '  }catch(e){}' +
    '  return null;' +
    '};' +
    'window.loadStateData=function(bytes){' +
    '  try{' +
    '    if(!window.EJS_emulator||!window.EJS_emulator.gameManager)return false;' +
    '    var arr=window._toU8(bytes);' +
    '    if(!arr||!arr.length)return false;' +
    '    window.EJS_emulator.gameManager.loadState(arr);' +
    '    return true;' +
    '  }catch(e){console.error("loadStateData err",e);return false;}' +
    '};' +
    'window.getStateData=function(){' +
    '  try{' +
    '    if(!window.EJS_emulator||!window.EJS_emulator.gameManager)return null;' +
    '    var st=window.EJS_emulator.gameManager.getState();' +
    '    return st?new Uint8Array(st).slice():null;' +
    '  }catch(e){return null;}' +
    '};' +
    'window.captureGameScreenshot=async function(){' +
    '  try{' +
    '    var downscale=function(source){' +
    '      if(!source)return null;' +
    '      var maxW=320;' +
    '      var w=source.width||320,h=source.height||240;' +
    '      if(w>maxW){var s=maxW/w;w=Math.round(w*s);h=Math.round(h*s);}' +
    '      var thumb=document.createElement("canvas");' +
    '      thumb.width=w;thumb.height=h;' +
    '      var ctx=thumb.getContext("2d");' +
    '      if(!ctx)return null;' +
    '      ctx.imageSmoothingEnabled=true;' +
    '      ctx.drawImage(source,0,0,w,h);' +
    '      return thumb.toDataURL("image/jpeg",0.85);' +
    '    };' +
    '    var withTimeout=function(p,ms){' +
    '      var tid=null;' +
    '      return Promise.race([' +
    '        Promise.resolve(p).then(function(v){if(tid!==null)clearTimeout(tid);return v;},function(){if(tid!==null)clearTimeout(tid);return null;}),' +
    '        new Promise(function(r){tid=setTimeout(function(){tid=null;r(null);},ms);})' +
    '      ]);' +
    '    };' +
    '    var emu=window.EJS_emulator;' +
    '    if(emu&&typeof emu.takeScreenshot==="function"){' +
    '      try{' +
    '        var res=await withTimeout(emu.takeScreenshot("canvas","jpeg",1),500);' +
    '        if(res&&res.blob){' +
    '          var blobUrl=URL.createObjectURL(res.blob);' +
    '          var shot=await new Promise(function(resolve){' +
    '            var img=new Image();' +
    '            img.onload=function(){var d=downscale(img);URL.revokeObjectURL(blobUrl);resolve(d);};' +
    '            img.onerror=function(){URL.revokeObjectURL(blobUrl);resolve(null);};' +
    '            img.src=blobUrl;' +
    '          });' +
    '          if(shot)return shot;' +
    '        }' +
    '      }catch(e){}' +
    '    }' +
    '    if(emu&&emu.gameManager&&typeof emu.gameManager.screenshot==="function"){' +
    '      try{' +
    '        var u8=await withTimeout(emu.gameManager.screenshot(),500);' +
    '        if(u8&&u8.length>0){' +
    '          var blob=new Blob([u8],{type:"image/png"});' +
    '          var bUrl=URL.createObjectURL(blob);' +
    '          var shot2=await new Promise(function(resolve){' +
    '            var img=new Image();' +
    '            img.onload=function(){var d=downscale(img);URL.revokeObjectURL(bUrl);resolve(d);};' +
    '            img.onerror=function(){URL.revokeObjectURL(bUrl);resolve(null);};' +
    '            img.src=bUrl;' +
    '          });' +
    '          if(shot2)return shot2;' +
    '        }' +
    '      }catch(e){}' +
    '    }' +
    '    var canvases=Array.from(document.querySelectorAll("canvas"));' +
    '    var best=null,maxArea=0;' +
    '    for(var i=0;i<canvases.length;i++){' +
    '      var c=canvases[i];' +
    '      if(c.dataset&&c.dataset.rsShaderOverlay==="1")continue;' +
    '      var area=(c.width||0)*(c.height||0);' +
    '      if(area>maxArea&&c.style.display!=="none"){maxArea=area;best=c;}' +
    '    }' +
    '    if(!best&&emu&&emu.canvas)best=emu.canvas;' +
    '    if(!best)best=document.querySelector("canvas");' +
    '    if(best&&best.width>0&&best.height>0){' +
    '      var dShot=downscale(best);' +
    '      if(dShot)return dShot;' +
    '      return best.toDataURL("image/jpeg",0.85);' +
    '    }' +
    '  }catch(e){console.error("captureGameScreenshot err",e);}' +
    '  return null;' +
    '};' +
    'var _lastSrmHash=0;' +
    'window._userInteracted=false;' +
    'var _markInteracted=window._markInteracted=function(){if(!window._userInteracted){window._userInteracted=true;parent.postMessage({type:"ejs-user-input"},_targetOrigin);}};' +
    'window.addEventListener("keydown",_markInteracted,true);' +
    'window.addEventListener("pointerdown",_markInteracted,true);' +
    'window.addEventListener("touchstart",_markInteracted,true);' +
    'window._saveIv=setInterval(function(){' +
    '  try{' +
    '    if(!window._userInteracted)return;' +
    '    var srm=window.getSrmData&&window.getSrmData();' +
    '    if(!srm||!srm.length)return;' +
    '    var _res=_hashSrm(srm);' +
    '    if(_res.nonEmpty&&_res.h!==_lastSrmHash){' +
    '      _lastSrmHash=_res.h;' +
    '      parent.postMessage({type:"ejs-srm-update",save:srm},_targetOrigin,[srm.buffer]);' +
    '    }' +
    '  }catch(e){}' +
    '},3000);' +
    'window.EJS_onSaveUpdate=function(e){' +
    '  try{' +
    '    if(window._userInteracted&&e&&e.save){' +
    '      var _upd=e.save instanceof Uint8Array?e.save.slice():new Uint8Array(e.save).slice();' +
    '      parent.postMessage({type:"ejs-srm-update",save:_upd},_targetOrigin,[_upd.buffer]);' +
    '    }' +
    '  }catch(e){}' +
    '};' +
    'window.EJS_onGameStart=function(){' +
    '  try{' +
    '    if(window.EJS_emulator){' +
    '      if(typeof window.EJS_emulator.toggleVirtualGamepad==="function")window.EJS_emulator.toggleVirtualGamepad(false);' +
    '      if(window.EJS_emulator.virtualGamepad)window.EJS_emulator.virtualGamepad.remove();' +
    '    }' +
    '    var el=document.querySelector(".ejs_virtualGamepad_parent");if(el)el.remove();' +
    '  }catch(e){}' +
    '  if(window._hdr3dEnabled&&typeof window.setRendererConfig==="function"){window.setRendererConfig({});}' +
    '  parent.postMessage({type:"ejs-ready"},_targetOrigin);' +
    '};' +
    'var _lastFpsFrame=null,_lastFpsTime=0,_lastFpsVal=60;' +
    'window.getMeasuredFps=function(){' +
    '  try{' +
    '    var gm=window.EJS_emulator&&window.EJS_emulator.gameManager;' +
    '    if(!gm||typeof gm.getFrameNum!=="function")return 60;' +
    '    var f=gm.getFrameNum(),t=performance.now();' +
    '    if(_lastFpsFrame!==null&&t-_lastFpsTime>=250){' +
    '      var df=f-_lastFpsFrame,dt=t-_lastFpsTime;' +
    '      if(df>0&&dt>0)_lastFpsVal=Math.max(1,Math.round((df*1000)/dt));' +
    '      _lastFpsFrame=f;_lastFpsTime=t;' +
    '    }else if(_lastFpsFrame===null){' +
    '      _lastFpsFrame=f;_lastFpsTime=t;' +
    '    }' +
    '    return _lastFpsVal;' +
    '  }catch(e){return 60;}' +
    '};' +
    'window.setAudioMuted=function(m){' +
    '  try{' +
    '    if(window.EJS_emulator){' +
    '      if(typeof window.EJS_emulator.setVolume==="function")window.EJS_emulator.setVolume(m?0:1);' +
    '      if(window.EJS_emulator.gameManager&&typeof window.EJS_emulator.gameManager.setVolume==="function")window.EJS_emulator.gameManager.setVolume(m?0:1);' +
    '    }' +
    '  }catch(e){}' +
    '  try{' +
    '    var audios=document.querySelectorAll("audio,video");' +
    '    for(var i=0;i<audios.length;i++){audios[i].muted=m;}' +
    '  }catch(e){}' +
    '};' +
    'window.destroyEmulator=function(){' +
    '  try{' +
    '    if(typeof window._destroyHdr3dShader==="function")window._destroyHdr3dShader();' +
    '    if(window._saveIv)clearInterval(window._saveIv);' +
    '    if(window._vgpCleanIv)clearInterval(window._vgpCleanIv);' +
    '    if(window._debugIv)clearInterval(window._debugIv);' +
    '    for(var rk in _btnReleaseRaf){if(Object.prototype.hasOwnProperty.call(_btnReleaseRaf,rk)){cancelAnimationFrame(_btnReleaseRaf[rk]);delete _btnReleaseRaf[rk];}}' +
    '    for(var tk in _btnReleaseTimer){if(Object.prototype.hasOwnProperty.call(_btnReleaseTimer,tk)){clearTimeout(_btnReleaseTimer[tk]);delete _btnReleaseTimer[tk];}}' +
    '    if(window.EJS_emulator){' +
    '      var emu=window.EJS_emulator;' +
    '      if(emu.gameManager&&typeof emu.gameManager.toggleMainLoop==="function"){' +
    '        emu.gameManager.toggleMainLoop(0);' +
    '      }' +
    '      if(emu.Module&&typeof emu.Module.abort==="function"){' +
    '        try{emu.Module.abort();}catch(e){}' +
    '      }' +
    '    }' +
    '    if(_audioCtxs){' +
    '      _audioCtxs.forEach(function(c){try{c.close();}catch(e){}});' +
    '      _audioCtxs=[];' +
    '    }' +
    '  }catch(e){}' +
    '};' +
    (isNds
      ? 'window._hdr3dEnabled=false;window.setHdr3dShader=function(){};window.setRendererConfig=function(){};window.setDepthPack=function(){};window.setHd2dPack=function(){};window.setParallaxInput=function(){};window.getRendererDiagnostics=function(){return {effectiveMode:"original",capabilities:{webglVersion:0,maxTextureSize:0,renderer:"",fallbackReason:"nds-bypass",qualityPreset:null},paused:false,measuredFps:window.getMeasuredFps?window.getMeasuredFps():60};};window._destroyHdr3dShader=function(){};'
      : buildIframeRendererScript(frameContract, resolvedTier1, resolvedTier2, resolvedTier3, rendererQuality)) +
    'var _vgpCleanCount=0;' +
    'window._vgpCleanIv=setInterval(function(){' +
    '  _vgpCleanCount++;' +
    '  try{' +
    '    var el=document.querySelector(".ejs_virtualGamepad_parent");' +
    '    if(el)el.remove();' +
    '    if(window.EJS_emulator&&window.EJS_emulator.virtualGamepad)window.EJS_emulator.virtualGamepad.style.display="none";' +
    '  }catch(e){}' +
    '  if(_vgpCleanCount>20)clearInterval(window._vgpCleanIv);' +
    '},500);' + close +
    '<script src="https://cdn.emulatorjs.org/stable/data/loader.js">' + close + '</body></html>';
}
