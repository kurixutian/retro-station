package com.retrostation.app;

import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.swordfish.libretrodroid.GLRetroView;
import com.swordfish.libretrodroid.GLRetroViewData;
import com.swordfish.libretrodroid.ShaderConfig;
import com.swordfish.libretrodroid.Variable;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@CapacitorPlugin(name = "NativeNds")
public class NativeNdsPlugin extends Plugin {
    private static final String TAG = "NativeNds";

    private static class CacheSession {
        final File tmpFile;
        final File targetFile;
        final OutputStream stream;

        CacheSession(File tmpFile, File targetFile, OutputStream stream) {
            this.tmpFile = tmpFile;
            this.targetFile = targetFile;
            this.stream = stream;
        }
    }

    private final Map<String, CacheSession> cacheSessions = new ConcurrentHashMap<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private GLRetroView retroView;
    private boolean isRunning = false;
    private String currentScreenLayout = "top-bottom";

    private void applyScreenLayoutVariables(GLRetroView view) {
        if (view == null) return;
        String layoutDesc = null;
        String ratioDesc = null;
        String smallDesc = null;
        try {
            Variable[] vars = view.getVariables();
            if (vars != null) {
                for (Variable v : vars) {
                    if ("melonds_screen_layout1".equals(v.getKey())) layoutDesc = v.getDescription();
                    else if ("melonds_hybrid_ratio".equals(v.getKey())) ratioDesc = v.getDescription();
                    else if ("melonds_hybrid_small_screen".equals(v.getKey())) smallDesc = v.getDescription();
                }
            }
        } catch (Throwable ignored) {}
        view.updateVariables(
            new Variable("melonds_screen_layout1", currentScreenLayout, layoutDesc),
            new Variable("melonds_hybrid_ratio", "3", ratioDesc),
            new Variable("melonds_hybrid_small_screen", "bottom", smallDesc)
        );
    }

    private String sanitizeId(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "nds_rom";
        return raw.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private File getRomCacheDir() {
        File dir = new File(getContext().getCacheDir(), "nds_roms");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    @PluginMethod
    public void hasCachedRom(PluginCall call) {
        String gameId = sanitizeId(call.getString("gameId"));
        long expectedSize = call.getLong("expectedSize", -1L);
        File target = new File(getRomCacheDir(), gameId + ".nds");
        boolean exists = target.exists() && target.isFile() && (expectedSize <= 0 || target.length() == expectedSize);
        JSObject ret = new JSObject();
        ret.put("exists", exists);
        ret.put("path", target.getAbsolutePath());
        call.resolve(ret);
    }

    @PluginMethod
    public void beginRomCache(PluginCall call) {
        String gameId = sanitizeId(call.getString("gameId"));
        File dir = getRomCacheDir();
        File target = new File(dir, gameId + ".nds");
        File tmp = new File(dir, gameId + ".nds.tmp");
        try {
            if (tmp.exists()) tmp.delete();
            OutputStream os = new BufferedOutputStream(new FileOutputStream(tmp), 65536);
            String sid = UUID.randomUUID().toString();
            cacheSessions.put(sid, new CacheSession(tmp, target, os));
            JSObject ret = new JSObject();
            ret.put("sessionId", sid);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to open ROM cache file", e);
        }
    }

    @PluginMethod
    public void writeRomChunk(PluginCall call) {
        String sid = call.getString("sessionId");
        String b64 = call.getString("base64");
        CacheSession session = sid != null ? cacheSessions.get(sid) : null;
        if (session == null || b64 == null) {
            call.reject("Invalid ROM cache session");
            return;
        }
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            session.stream.write(bytes);
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to write ROM chunk", e);
        }
    }

    @PluginMethod
    public void finishRomCache(PluginCall call) {
        String sid = call.getString("sessionId");
        CacheSession session = sid != null ? cacheSessions.remove(sid) : null;
        if (session == null) {
            call.reject("Missing ROM cache session");
            return;
        }
        try {
            session.stream.flush();
            session.stream.close();
            if (session.targetFile.exists()) session.targetFile.delete();
            if (!session.tmpFile.renameTo(session.targetFile)) {
                call.reject("Failed to finalize ROM cache file");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("path", session.targetFile.getAbsolutePath());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to close ROM cache file", e);
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        String romPath = call.getString("romPath");
        if (romPath == null || romPath.trim().isEmpty()) {
            call.reject("romPath is required");
            return;
        }
        int x = call.getInt("x", 0);
        int y = call.getInt("y", 0);
        int width = Math.max(1, call.getInt("width", 1));
        int height = Math.max(1, call.getInt("height", 1));
        String sramBase64 = call.getString("sramBase64");
        String rawLayout = call.getString("screenLayout", "top-bottom");
        String screenLayout = "hybrid-top".equals(rawLayout) ? "hybrid-top" : "top-bottom";
        currentScreenLayout = screenLayout;

        getActivity().runOnUiThread(() -> {
            try {
                cleanupRetroViewOnUiThread();

                String corePath = getContext().getApplicationInfo().nativeLibraryDir + "/libmelondsds_libretro_android.so";
                File coreFile = new File(corePath);
                if (!coreFile.exists()) {
                    call.reject("Missing native core at " + corePath);
                    return;
                }

                File sysDir = new File(getContext().getFilesDir(), "nds_system");
                if (!sysDir.exists()) sysDir.mkdirs();
                File saveDir = new File(getContext().getFilesDir(), "nds_saves");
                if (!saveDir.exists()) saveDir.mkdirs();

                GLRetroViewData data = new GLRetroViewData(getContext());
                data.setCoreFilePath(corePath);
                data.setGameFilePath(romPath);
                data.setSystemDirectory(sysDir.getAbsolutePath());
                data.setSavesDirectory(saveDir.getAbsolutePath());
                data.setPreferLowLatencyAudio(false);
                data.setRumbleEventsEnabled(false);
                if (sramBase64 != null && !sramBase64.isEmpty()) {
                    try {
                        data.setSaveRAMState(Base64.decode(sramBase64, Base64.DEFAULT));
                    } catch (Throwable t) {
                        Log.w(TAG, "Failed to decode initial sramBase64", t);
                    }
                }
                data.setShader(ShaderConfig.Sharp.INSTANCE);
                data.setVariables(new Variable[] {
                    new Variable("melonds_jit_enable", "enabled", null),
                    new Variable("melonds_jit_branch_optimisations", "enabled", null),
                    new Variable("melonds_jit_literal_optimisations", "enabled", null),
                    new Variable("melonds_jit_fast_memory", "enabled", null),
                    new Variable("melonds_boot_mode", "direct", null),
                    new Variable("melonds_render_mode", "opengl", null),
                    new Variable("melonds_opengl_resolution", "2", null),
                    new Variable("melonds_opengl_better_polygons", "enabled", null),
                    new Variable("melonds_audio_bitdepth", "16-bit", null),
                    new Variable("melonds_audio_interpolation", "cosine", null),
                    new Variable("melonds_screen_layout1", screenLayout, null),
                    new Variable("melonds_hybrid_ratio", "3", null),
                    new Variable("melonds_hybrid_small_screen", "bottom", null)
                });

                GLRetroView view = new GLRetroView(getContext(), data);
                WebView webView = getBridge().getWebView();
                ViewGroup parent = (ViewGroup) webView.getParent();
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(width, height);
                lp.leftMargin = Math.max(0, x);
                lp.topMargin = Math.max(0, y);

                parent.addView(view, 0, lp);
                parent.setBackgroundColor(Color.BLACK);
                webView.setBackgroundColor(Color.TRANSPARENT);
                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

                getActivity().getLifecycle().addObserver(view);
                view.onResume();
                retroView = view;
                isRunning = true;
                Log.i(TAG, "Started GLRetroView viewport=" + x + "," + y + " " + width + "x" + height);

                mainHandler.postDelayed(() -> {
                    GLRetroView current = retroView;
                    if (current == null || !isRunning) return;
                    try {
                        applyScreenLayoutVariables(current);
                        Variable[] vars = current.getVariables();
                        for (Variable v : vars) {
                            Log.i(TAG, "VAR " + v.getKey() + "=" + v.getValue() + " (" + v.getDescription() + ")");
                            String k = v.getKey() != null ? v.getKey().toLowerCase() : "";
                            if ((k.contains("jit") && k.contains("enable")) && !"enabled".equalsIgnoreCase(v.getValue())) {
                                current.updateVariables(new Variable(v.getKey(), "enabled", v.getDescription()));
                            }
                        }
                    } catch (Throwable t) {
                        Log.w(TAG, "getVariables check failed", t);
                    }
                }, 1500);

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "Failed to start GLRetroView", t);
                call.reject("Failed to start NativeNds: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void setViewport(PluginCall call) {
        int x = call.getInt("x", 0);
        int y = call.getInt("y", 0);
        int width = Math.max(1, call.getInt("width", 1));
        int height = Math.max(1, call.getInt("height", 1));
        String sramBase64 = call.getString("sramBase64");
        String rawLayout = call.getString("screenLayout", "top-bottom");
        String screenLayout = "hybrid-top".equals(rawLayout) ? "hybrid-top" : "top-bottom";
        currentScreenLayout = screenLayout;

        getActivity().runOnUiThread(() -> {
            if (retroView == null) {
                call.resolve();
                return;
            }
            ViewGroup.LayoutParams rawLp = retroView.getLayoutParams();
            if (rawLp instanceof ViewGroup.MarginLayoutParams) {
                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) rawLp;
                lp.width = width;
                lp.height = height;
                lp.leftMargin = Math.max(0, x);
                lp.topMargin = Math.max(0, y);
                retroView.setLayoutParams(lp);
                retroView.requestLayout();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setScreenLayout(PluginCall call) {
        String rawLayout = call.getString("layout", "top-bottom");
        currentScreenLayout = "hybrid-top".equals(rawLayout) ? "hybrid-top" : "top-bottom";

        getActivity().runOnUiThread(() -> {
            if (retroView != null && isRunning) {
                try {
                    applyScreenLayoutVariables(retroView);
                    retroView.requestLayout();
                } catch (Throwable t) {
                    Log.w(TAG, "setScreenLayout error", t);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void sendButton(PluginCall call) {
        String button = call.getString("button");
        boolean pressed = Boolean.TRUE.equals(call.getBoolean("pressed", false));
        int keyCode = mapButtonToKeyCode(button);
        if (keyCode != 0 && retroView != null && isRunning) {
            int action = pressed ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP;
            retroView.sendKeyEvent(action, keyCode, 0);
        }
        call.resolve();
    }

    @PluginMethod
    public void sendTouch(PluginCall call) {
        float x = call.getFloat("x", -1f);
        float y = call.getFloat("y", -1f);
        boolean pressed = Boolean.TRUE.equals(call.getBoolean("pressed", false));
        if (retroView != null && isRunning) {
            if (pressed) {
                float cx = Math.max(0f, Math.min(1f, x));
                float cy = Math.max(0f, Math.min(1f, y));
                retroView.sendMotionEvent(GLRetroView.MOTION_SOURCE_POINTER, cx, cy, 0);
            } else {
                retroView.sendMotionEvent(GLRetroView.MOTION_SOURCE_POINTER, -1f, -1f, 0);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (retroView != null && isRunning) {
                try {
                    retroView.onPause();
                } catch (Throwable t) {
                    Log.w(TAG, "pause error", t);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void resume(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (retroView != null && isRunning) {
                try {
                    retroView.onResume();
                } catch (Throwable t) {
                    Log.w(TAG, "resume error", t);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setFastForward(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        int speed = Math.max(2, call.getInt("speed", 2));
        getActivity().runOnUiThread(() -> {
            if (retroView != null && isRunning) {
                try {
                    retroView.setFrameSpeed(enabled ? speed : 1);
                } catch (Throwable t) {
                    Log.w(TAG, "setFastForward error", t);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getSram(PluginCall call) {
        GLRetroView current = retroView;
        if (current == null || !isRunning) {
            JSObject ret = new JSObject();
            ret.put("base64", "");
            call.resolve(ret);
            return;
        }
        try {
            byte[] sram = current.serializeSRAM(true);
            JSObject ret = new JSObject();
            ret.put("base64", (sram != null && sram.length > 0) ? Base64.encodeToString(sram, Base64.NO_WRAP) : "");
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "getSram error", t);
            JSObject ret = new JSObject();
            ret.put("base64", "");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void loadSram(PluginCall call) {
        String b64 = call.getString("base64");
        GLRetroView current = retroView;
        if (current == null || !isRunning || b64 == null || b64.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        try {
            byte[] sram = Base64.decode(b64, Base64.DEFAULT);
            boolean ok = current.unserializeSRAM(sram, true);
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "loadSram error", t);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void getState(PluginCall call) {
        GLRetroView current = retroView;
        if (current == null || !isRunning) {
            JSObject ret = new JSObject();
            ret.put("base64", "");
            call.resolve(ret);
            return;
        }
        try {
            byte[] state = current.serializeState(true);
            JSObject ret = new JSObject();
            ret.put("base64", (state != null && state.length > 0) ? Base64.encodeToString(state, Base64.NO_WRAP) : "");
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "getState error", t);
            JSObject ret = new JSObject();
            ret.put("base64", "");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void loadState(PluginCall call) {
        String b64 = call.getString("base64");
        GLRetroView current = retroView;
        if (current == null || !isRunning || b64 == null || b64.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        try {
            byte[] state = Base64.decode(b64, Base64.DEFAULT);
            boolean ok = current.unserializeState(state, true);
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "loadState error", t);
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cleanupRetroViewOnUiThread();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        for (CacheSession s : cacheSessions.values()) {
            try { s.stream.close(); } catch (Exception ignored) {}
        }
        cacheSessions.clear();
        getActivity().runOnUiThread(this::cleanupRetroViewOnUiThread);
        super.handleOnDestroy();
    }

    private void cleanupRetroViewOnUiThread() {
        isRunning = false;
        if (retroView != null) {
            try {
                getActivity().getLifecycle().removeObserver(retroView);
            } catch (Throwable ignored) {}
            try {
                retroView.onPause();
            } catch (Throwable ignored) {}
            try {
                retroView.onDestroy();
            } catch (Throwable ignored) {}
            try {
                ViewGroup parent = (ViewGroup) retroView.getParent();
                if (parent != null) parent.removeView(retroView);
            } catch (Throwable ignored) {}
            retroView = null;
        }
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().setBackgroundColor(Color.BLACK);
            }
        } catch (Throwable ignored) {}
    }

    private int mapButtonToKeyCode(String button) {
        if (button == null) return 0;
        switch (button) {
            case "up": return KeyEvent.KEYCODE_DPAD_UP;
            case "down": return KeyEvent.KEYCODE_DPAD_DOWN;
            case "left": return KeyEvent.KEYCODE_DPAD_LEFT;
            case "right": return KeyEvent.KEYCODE_DPAD_RIGHT;
            case "actionA": return KeyEvent.KEYCODE_BUTTON_A;
            case "actionB": return KeyEvent.KEYCODE_BUTTON_B;
            case "actionX": return KeyEvent.KEYCODE_BUTTON_X;
            case "actionY": return KeyEvent.KEYCODE_BUTTON_Y;
            case "btnL": return KeyEvent.KEYCODE_BUTTON_L1;
            case "btnR": return KeyEvent.KEYCODE_BUTTON_R1;
            case "start": return KeyEvent.KEYCODE_BUTTON_START;
            case "select": return KeyEvent.KEYCODE_BUTTON_SELECT;
            default: return 0;
        }
    }
}
