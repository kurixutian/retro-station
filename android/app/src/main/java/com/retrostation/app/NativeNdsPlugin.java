package com.retrostation.app;

import android.content.Context;
import android.graphics.Color;
import android.opengl.GLES20;
import android.opengl.GLES30;
import android.opengl.GLSurfaceView;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.view.Display;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.swordfish.libretrodroid.GLRetroShader;
import com.swordfish.libretrodroid.GLRetroView;
import com.swordfish.libretrodroid.GLRetroViewData;
import com.swordfish.libretrodroid.LibretroDroid;
import com.swordfish.libretrodroid.ShaderConfig;
import com.swordfish.libretrodroid.Variable;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.Collections;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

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
    private final Object coreLock = new Object();

    private NdsSurfaceView retroView;
    private GLRetroView shadowToken;
    private volatile boolean isRunning = false;
    private volatile boolean isPausedState = false;
    private volatile String currentScreenLayout = "top-bottom";

    private static String normalizeScreenLayout(String raw) {
        if ("hybrid-top".equals(raw)) return "hybrid-top";
        if ("hybrid-bottom".equals(raw)) return "hybrid-bottom";
        return "top-bottom";
    }

    private static boolean isHybridLayout(String layout) {
        return "hybrid-top".equals(layout) || "hybrid-bottom".equals(layout);
    }

    private static boolean isSwappedLayout(String layout) {
        return "hybrid-bottom".equals(layout);
    }

    private final class NdsSurfaceView extends GLSurfaceView {
        private final NdsRenderer renderer;

        NdsSurfaceView(Context context, String romPath, byte[] initialSram, boolean initialHybrid, boolean initialSwapped) {
            super(context);
            setEGLContextClientVersion(3);
            setEGLConfigChooser(8, 8, 8, 8, 16, 0);
            setPreserveEGLContextOnPause(true);
            renderer = new NdsRenderer(romPath, initialSram, initialHybrid, initialSwapped);
            setRenderer(renderer);
            setRenderMode(RENDERMODE_CONTINUOUSLY);
        }

        void setHybridMode(boolean hybrid, boolean swapped) {
            queueEvent(() -> renderer.setHybridMode(hybrid, swapped));
        }

        boolean isGameLoaded() {
            return renderer.gameLoaded;
        }
    }

    private final class NdsRenderer implements GLSurfaceView.Renderer {
        private final String romPath;
        private byte[] initialSram;
        private volatile boolean hybridMode;
        private volatile boolean hybridSwapped;
        private volatile boolean pendingLayoutSync = false;
        private volatile boolean gameLoaded = false;

        private int viewW = 1;
        private int viewH = 1;
        private int coreW = 0;
        private int coreH = 0;

        private int blitProgram = 0;
        private int copyTex = 0;
        private int copyTexW = 0;
        private int copyTexH = 0;
        private int quadVao = 0;
        private int quadVbo = 0;
        private int aPosLoc = -1;
        private int aUvLoc = -1;
        private int uTexLoc = -1;

        NdsRenderer(String romPath, byte[] initialSram, boolean initialHybrid, boolean initialSwapped) {
            this.romPath = romPath;
            this.initialSram = initialSram;
            this.hybridMode = initialHybrid;
            this.hybridSwapped = initialSwapped;
        }

        void setHybridMode(boolean hybrid, boolean swapped) {
            if (this.hybridMode != hybrid) {
                this.hybridMode = hybrid;
                this.pendingLayoutSync = true;
            }
            this.hybridSwapped = swapped;
        }

        @Override
        public void onSurfaceCreated(GL10 gl, EGLConfig config) {
            Thread.currentThread().setPriority(Thread.MAX_PRIORITY);
            synchronized (coreLock) {
                if (!isRunning) return;
                if (!gameLoaded) {
                    LibretroDroid.loadGameFromPath(romPath);
                    if (initialSram != null && initialSram.length > 0) {
                        LibretroDroid.unserializeSRAM(initialSram);
                        initialSram = null;
                    }
                    LibretroDroid.onSurfaceCreated();
                    if (!isPausedState) {
                        LibretroDroid.resume();
                    }
                    gameLoaded = true;
                    scheduleVariableCheck();
                } else {
                    LibretroDroid.onSurfaceCreated();
                }
            }
            coreW = 0;
            coreH = 0;
            resetBlitResources();
            initBlitResources();
        }

        @Override
        public void onSurfaceChanged(GL10 gl, int width, int height) {
            Thread.currentThread().setPriority(Thread.MAX_PRIORITY);
            viewW = Math.max(1, width);
            viewH = Math.max(1, height);
            syncCoreDimensions();
        }

        private void syncCoreDimensions() {
            int nextW;
            int nextH;
            if (hybridMode) {
                int hFit = Math.min(viewH, Math.round(viewW * 1.5f));
                int exactH = Math.max(6, (hFit / 6) * 6);
                nextH = exactH;
                nextW = Math.max(4, (exactH * 2) / 3);
                if (nextW > viewW) {
                    int wFit = Math.max(4, (viewW / 4) * 4);
                    nextW = wFit;
                    nextH = Math.min(viewH, (wFit * 3) / 2);
                }
            } else {
                nextW = viewW;
                nextH = viewH;
            }
            if (nextW != coreW || nextH != coreH) {
                coreW = nextW;
                coreH = nextH;
                synchronized (coreLock) {
                    if (isRunning) {
                        LibretroDroid.onSurfaceChanged(coreW, coreH);
                    }
                }
            }
            pendingLayoutSync = false;
        }

        @Override
        public void onDrawFrame(GL10 gl) {
            if (!isRunning || !gameLoaded) return;
            if (pendingLayoutSync) {
                syncCoreDimensions();
            }
            synchronized (coreLock) {
                if (!isRunning || !gameLoaded) return;
                LibretroDroid.step(shadowToken);
            }
            if (!hybridMode) {
                return;
            }
            blitHybridScreens();
        }

        private void blitHybridScreens() {
            if (blitProgram == 0 || copyTex == 0 || coreW <= 0 || coreH <= 0) return;

            boolean resized = (copyTexW != coreW || copyTexH != coreH);
            if (resized) {
                while (GLES20.glGetError() != GLES20.GL_NO_ERROR) {}
            }

            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
            GLES20.glDisable(GLES20.GL_SCISSOR_TEST);
            GLES20.glDisable(GLES20.GL_DEPTH_TEST);
            GLES20.glDisable(GLES20.GL_CULL_FACE);
            GLES20.glDisable(GLES20.GL_BLEND);

            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, copyTex);
            if (resized) {
                GLES20.glTexImage2D(
                    GLES20.GL_TEXTURE_2D,
                    0,
                    GLES20.GL_RGB,
                    coreW,
                    coreH,
                    0,
                    GLES20.GL_RGB,
                    GLES20.GL_UNSIGNED_BYTE,
                    null
                );
                copyTexW = coreW;
                copyTexH = coreH;
            }
            GLES20.glCopyTexSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, 0, 0, coreW, coreH);

            GLES20.glViewport(0, 0, viewW, viewH);
            GLES20.glClearColor(0f, 0f, 0f, 1f);
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);

            GLES20.glUseProgram(blitProgram);
            GLES20.glUniform1i(uTexLoc, 0);
            GLES30.glBindVertexArray(quadVao);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLES, hybridSwapped ? 12 : 0, 12);
            if (resized) {
                int err = GLES20.glGetError();
                Log.i(TAG, "Hybrid blit active view=" + viewW + "x" + viewH + " core=" + coreW + "x" + coreH + " glErr=" + err);
            }
            GLES30.glBindVertexArray(0);
            GLES20.glUseProgram(0);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0);
        }

        private void resetBlitResources() {
            blitProgram = 0;
            copyTex = 0;
            copyTexW = 0;
            copyTexH = 0;
            quadVao = 0;
            quadVbo = 0;
        }

        private void initBlitResources() {
            String vsSrc =
                "attribute vec2 aPos;\n" +
                "attribute vec2 aUv;\n" +
                "varying vec2 vUv;\n" +
                "void main() {\n" +
                "  vUv = aUv;\n" +
                "  gl_Position = vec4(aPos, 0.0, 1.0);\n" +
                "}\n";
            String fsSrc =
                "precision mediump float;\n" +
                "varying vec2 vUv;\n" +
                "uniform sampler2D uTex;\n" +
                "void main() {\n" +
                "  gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0);\n" +
                "}\n";

            int vs = compileShader(GLES20.GL_VERTEX_SHADER, vsSrc);
            int fs = compileShader(GLES20.GL_FRAGMENT_SHADER, fsSrc);
            int prog = GLES20.glCreateProgram();
            GLES20.glAttachShader(prog, vs);
            GLES20.glAttachShader(prog, fs);
            GLES20.glLinkProgram(prog);
            GLES20.glDeleteShader(vs);
            GLES20.glDeleteShader(fs);

            int[] linkStatus = new int[1];
            GLES20.glGetProgramiv(prog, GLES20.GL_LINK_STATUS, linkStatus, 0);
            if (linkStatus[0] == 0) {
                Log.e(TAG, "Blit shader link failed: " + GLES20.glGetProgramInfoLog(prog));
                GLES20.glDeleteProgram(prog);
                return;
            }
            blitProgram = prog;
            aPosLoc = GLES20.glGetAttribLocation(prog, "aPos");
            aUvLoc = GLES20.glGetAttribLocation(prog, "aUv");
            uTexLoc = GLES20.glGetUniformLocation(prog, "uTex");

            int[] texIds = new int[1];
            GLES20.glGenTextures(1, texIds, 0);
            copyTex = texIds[0];
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, copyTex);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);

            float[] verts = new float[] {
                // Normal (offset 0, 12 verts):
                // Quad 1: Big left 75% (Top DS screen -> GL top half v: 0.5..1.0)
                -1.0f,  1.0f, 0.0f, 1.0f,
                 0.5f,  1.0f, 1.0f, 1.0f,
                -1.0f, -1.0f, 0.0f, 0.5f,
                -1.0f, -1.0f, 0.0f, 0.5f,
                 0.5f,  1.0f, 1.0f, 1.0f,
                 0.5f, -1.0f, 1.0f, 0.5f,
                // Quad 2: Small top-right 25% x 33.33% (Bottom DS touch screen -> GL bottom half v: 0.0..0.5)
                 0.5f,  1.0f,      0.0f, 0.5f,
                 1.0f,  1.0f,      1.0f, 0.5f,
                 0.5f,  1.0f / 3f, 0.0f, 0.0f,
                 0.5f,  1.0f / 3f, 0.0f, 0.0f,
                 1.0f,  1.0f,      1.0f, 0.5f,
                 1.0f,  1.0f / 3f, 1.0f, 0.0f,
                // Swapped (offset 12, 12 verts):
                // Quad 1: Big left 75% (Bottom DS touch screen -> GL bottom half v: 0.0..0.5)
                -1.0f,  1.0f, 0.0f, 0.5f,
                 0.5f,  1.0f, 1.0f, 0.5f,
                -1.0f, -1.0f, 0.0f, 0.0f,
                -1.0f, -1.0f, 0.0f, 0.0f,
                 0.5f,  1.0f, 1.0f, 0.5f,
                 0.5f, -1.0f, 1.0f, 0.0f,
                // Quad 2: Small top-right 25% x 33.33% (Top DS screen -> GL top half v: 0.5..1.0)
                 0.5f,  1.0f,      0.0f, 1.0f,
                 1.0f,  1.0f,      1.0f, 1.0f,
                 0.5f,  1.0f / 3f, 0.0f, 0.5f,
                 0.5f,  1.0f / 3f, 0.0f, 0.5f,
                 1.0f,  1.0f,      1.0f, 1.0f,
                 1.0f,  1.0f / 3f, 1.0f, 0.5f,
            };
            FloatBuffer fb = ByteBuffer.allocateDirect(verts.length * 4)
                .order(ByteOrder.nativeOrder())
                .asFloatBuffer();
            fb.put(verts).position(0);

            int[] vaos = new int[1];
            int[] vbos = new int[1];
            GLES30.glGenVertexArrays(1, vaos, 0);
            GLES20.glGenBuffers(1, vbos, 0);
            quadVao = vaos[0];
            quadVbo = vbos[0];

            GLES30.glBindVertexArray(quadVao);
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, quadVbo);
            GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, verts.length * 4, fb, GLES20.GL_STATIC_DRAW);
            GLES20.glEnableVertexAttribArray(aPosLoc);
            GLES20.glVertexAttribPointer(aPosLoc, 2, GLES20.GL_FLOAT, false, 16, 0);
            GLES20.glEnableVertexAttribArray(aUvLoc);
            GLES20.glVertexAttribPointer(aUvLoc, 2, GLES20.GL_FLOAT, false, 16, 8);
            GLES30.glBindVertexArray(0);
            GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0);
        }

        private int compileShader(int type, String src) {
            int s = GLES20.glCreateShader(type);
            GLES20.glShaderSource(s, src);
            GLES20.glCompileShader(s);
            int[] compiled = new int[1];
            GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, compiled, 0);
            if (compiled[0] == 0) {
                Log.e(TAG, "Blit shader compile failed (" + type + "): " + GLES20.glGetShaderInfoLog(s));
            }
            return s;
        }
    }

    private float getDisplayRefreshRate() {
        try {
            WindowManager wm = (WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) {
                Display d = wm.getDefaultDisplay();
                if (d != null && d.getRefreshRate() > 0f) return d.getRefreshRate();
            }
        } catch (Throwable ignored) {}
        return 60f;
    }

    private void scheduleVariableCheck() {
        mainHandler.postDelayed(() -> {
            if (!isRunning) return;
            try {
                Variable[] vars = LibretroDroid.getVariables();
                if (vars == null) return;
                for (Variable v : vars) {
                    String k = v.getKey() != null ? v.getKey().toLowerCase() : "";
                    if ((k.contains("jit") && k.contains("enable")) && !"enabled".equalsIgnoreCase(v.getValue())) {
                        LibretroDroid.updateVariable(new Variable(v.getKey(), "enabled", v.getDescription()));
                    }
                    if ("melonds_jit_fast_memory".equals(v.getKey()) && !"disabled".equalsIgnoreCase(v.getValue())) {
                        LibretroDroid.updateVariable(new Variable(v.getKey(), "disabled", v.getDescription()));
                    }
                    if ("melonds_screen_layout1".equals(v.getKey()) && !"top-bottom".equals(v.getValue())) {
                        LibretroDroid.updateVariable(new Variable(v.getKey(), "top-bottom", v.getDescription()));
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "getVariables check failed", t);
            }
        }, 1500);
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
        currentScreenLayout = normalizeScreenLayout(rawLayout);
        boolean initialHybrid = isHybridLayout(currentScreenLayout);
        boolean initialSwapped = isSwappedLayout(currentScreenLayout);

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

                byte[] sramBytes = null;
                if (sramBase64 != null && !sramBase64.isEmpty()) {
                    try {
                        sramBytes = Base64.decode(sramBase64, Base64.DEFAULT);
                    } catch (Throwable t) {
                        Log.w(TAG, "Failed to decode initial sramBase64", t);
                    }
                }

                Variable[] vars = new Variable[] {
                    new Variable("melonds_jit_enable", "enabled", null),
                    new Variable("melonds_jit_branch_optimisations", "enabled", null),
                    new Variable("melonds_jit_literal_optimisations", "enabled", null),
                    new Variable("melonds_jit_fast_memory", "disabled", null),
                    new Variable("melonds_boot_mode", "direct", null),
                    new Variable("melonds_render_mode", "opengl", null),
                    new Variable("melonds_opengl_resolution", "2", null),
                    new Variable("melonds_opengl_better_polygons", "enabled", null),
                    new Variable("melonds_audio_bitdepth", "16-bit", null),
                    new Variable("melonds_audio_interpolation", "cosine", null),
                    new Variable("melonds_screen_layout1", "top-bottom", null)
                };

                GLRetroViewData data = new GLRetroViewData(getContext());
                data.setCoreFilePath(corePath);
                data.setGameFilePath(romPath);
                data.setSystemDirectory(sysDir.getAbsolutePath());
                data.setSavesDirectory(saveDir.getAbsolutePath());
                data.setPreferLowLatencyAudio(false);
                data.setRumbleEventsEnabled(false);
                data.setShader(ShaderConfig.Sharp.INSTANCE);
                data.setVariables(vars);

                synchronized (coreLock) {
                    LibretroDroid.create(
                        3,
                        corePath,
                        sysDir.getAbsolutePath(),
                        saveDir.getAbsolutePath(),
                        vars,
                        new GLRetroShader(LibretroDroid.SHADER_SHARP, Collections.emptyMap()),
                        getDisplayRefreshRate(),
                        false,
                        false,
                        false,
                        false,
                        null,
                        Locale.getDefault().getLanguage()
                    );
                    LibretroDroid.setRumbleEnabled(false);
                }

                GLRetroView token = new GLRetroView(getContext(), data);
                token.onPause();
                shadowToken = token;

                isPausedState = false;
                isRunning = true;

                NdsSurfaceView view = new NdsSurfaceView(getContext(), romPath, sramBytes, initialHybrid, initialSwapped);
                WebView webView = getBridge().getWebView();
                ViewGroup parent = (ViewGroup) webView.getParent();
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(width, height);
                lp.leftMargin = Math.max(0, x);
                lp.topMargin = Math.max(0, y);

                parent.addView(view, 0, lp);
                parent.setBackgroundColor(Color.BLACK);
                webView.setBackgroundColor(Color.TRANSPARENT);
                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

                view.onResume();
                retroView = view;
                Log.i(TAG, "Started NdsSurfaceView viewport=" + x + "," + y + " " + width + "x" + height + " hybrid=" + initialHybrid);

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "Failed to start NdsSurfaceView", t);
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
        final boolean hasScreenLayout = call.hasOption("screenLayout");
        if (hasScreenLayout) {
            String rawLayout = call.getString("screenLayout", currentScreenLayout);
            currentScreenLayout = normalizeScreenLayout(rawLayout);
        }
        final boolean hybrid = isHybridLayout(currentScreenLayout);
        final boolean swapped = isSwappedLayout(currentScreenLayout);

        getActivity().runOnUiThread(() -> {
            if (retroView == null) {
                call.resolve();
                return;
            }
            if (hasScreenLayout && isRunning) {
                retroView.setHybridMode(hybrid, swapped);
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
        currentScreenLayout = normalizeScreenLayout(rawLayout);
        boolean hybrid = isHybridLayout(currentScreenLayout);
        boolean swapped = isSwappedLayout(currentScreenLayout);

        getActivity().runOnUiThread(() -> {
            if (retroView != null && isRunning) {
                retroView.setHybridMode(hybrid, swapped);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void sendButton(PluginCall call) {
        String button = call.getString("button");
        boolean pressed = Boolean.TRUE.equals(call.getBoolean("pressed", false));
        int keyCode = mapButtonToKeyCode(button);
        NdsSurfaceView view = retroView;
        if (keyCode != 0 && view != null && isRunning) {
            int action = pressed ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP;
            view.queueEvent(() -> {
                if (isRunning) LibretroDroid.onKeyEvent(0, action, keyCode);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void sendTouch(PluginCall call) {
        float x = call.getFloat("x", -1f);
        float y = call.getFloat("y", -1f);
        boolean pressed = Boolean.TRUE.equals(call.getBoolean("pressed", false));
        NdsSurfaceView view = retroView;
        if (view != null && isRunning) {
            float tx = pressed ? Math.max(0f, Math.min(1f, x)) : -1f;
            float ty = pressed ? Math.max(0f, Math.min(1f, y)) : -1f;
            view.queueEvent(() -> {
                if (isRunning) LibretroDroid.onMotionEvent(0, GLRetroView.MOTION_SOURCE_POINTER, tx, ty);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (retroView != null && isRunning && !isPausedState) {
                isPausedState = true;
                try {
                    retroView.onPause();
                    if (retroView.isGameLoaded()) {
                        synchronized (coreLock) {
                            LibretroDroid.pause();
                        }
                    }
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
            if (retroView != null && isRunning && isPausedState) {
                isPausedState = false;
                try {
                    if (retroView.isGameLoaded()) {
                        synchronized (coreLock) {
                            LibretroDroid.resume();
                        }
                    }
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
        NdsSurfaceView view = retroView;
        if (view != null && isRunning) {
            int targetSpeed = enabled ? speed : 1;
            view.queueEvent(() -> {
                if (isRunning) LibretroDroid.setFrameSpeed(targetSpeed);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void getSram(PluginCall call) {
        NdsSurfaceView view = retroView;
        if (view == null || !isRunning) {
            JSObject ret = new JSObject();
            ret.put("base64", "");
            call.resolve(ret);
            return;
        }
        try {
            AtomicReference<byte[]> ref = new AtomicReference<>();
            CountDownLatch latch = new CountDownLatch(1);
            view.queueEvent(() -> {
                try {
                    synchronized (coreLock) {
                        if (isRunning) ref.set(LibretroDroid.serializeSRAM());
                    }
                } finally {
                    latch.countDown();
                }
            });
            latch.await(2500, TimeUnit.MILLISECONDS);
            byte[] sram = ref.get();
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
        NdsSurfaceView view = retroView;
        if (view == null || !isRunning || b64 == null || b64.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        try {
            byte[] sram = Base64.decode(b64, Base64.DEFAULT);
            AtomicReference<Boolean> ref = new AtomicReference<>(false);
            CountDownLatch latch = new CountDownLatch(1);
            view.queueEvent(() -> {
                try {
                    synchronized (coreLock) {
                        if (isRunning) ref.set(LibretroDroid.unserializeSRAM(sram));
                    }
                } finally {
                    latch.countDown();
                }
            });
            latch.await(2500, TimeUnit.MILLISECONDS);
            JSObject ret = new JSObject();
            ret.put("ok", Boolean.TRUE.equals(ref.get()));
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
        NdsSurfaceView view = retroView;
        if (view == null || !isRunning) {
            JSObject ret = new JSObject();
            ret.put("base64", "");
            call.resolve(ret);
            return;
        }
        try {
            AtomicReference<byte[]> ref = new AtomicReference<>();
            CountDownLatch latch = new CountDownLatch(1);
            view.queueEvent(() -> {
                try {
                    synchronized (coreLock) {
                        if (isRunning) ref.set(LibretroDroid.serializeState());
                    }
                } finally {
                    latch.countDown();
                }
            });
            latch.await(4000, TimeUnit.MILLISECONDS);
            byte[] state = ref.get();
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
        NdsSurfaceView view = retroView;
        if (view == null || !isRunning || b64 == null || b64.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }
        try {
            byte[] state = Base64.decode(b64, Base64.DEFAULT);
            AtomicReference<Boolean> ref = new AtomicReference<>(false);
            CountDownLatch latch = new CountDownLatch(1);
            view.queueEvent(() -> {
                try {
                    synchronized (coreLock) {
                        if (isRunning) ref.set(LibretroDroid.unserializeState(state));
                    }
                } finally {
                    latch.countDown();
                }
            });
            latch.await(4000, TimeUnit.MILLISECONDS);
            JSObject ret = new JSObject();
            ret.put("ok", Boolean.TRUE.equals(ref.get()));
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
        boolean wasRunning = isRunning;
        isRunning = false;
        isPausedState = false;
        if (retroView != null) {
            try {
                retroView.onPause();
            } catch (Throwable ignored) {}
            try {
                ViewGroup parent = (ViewGroup) retroView.getParent();
                if (parent != null) parent.removeView(retroView);
            } catch (Throwable ignored) {}
            retroView = null;
        }
        if (wasRunning) {
            synchronized (coreLock) {
                try {
                    LibretroDroid.pause();
                } catch (Throwable ignored) {}
                try {
                    LibretroDroid.destroy();
                } catch (Throwable ignored) {}
            }
        }
        shadowToken = null;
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
