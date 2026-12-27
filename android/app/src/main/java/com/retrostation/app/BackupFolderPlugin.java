package com.retrostation.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "BackupFolder")
public class BackupFolderPlugin extends Plugin {
    private static final String TAG = "BackupFolder";

    private static class WriteSession {
        final OutputStream stream;
        final Uri tempDocUri;
        final Uri treeUri;
        final String targetDirId;
        final String fileName;
        final String tempFileName;

        WriteSession(
            OutputStream stream,
            Uri tempDocUri,
            Uri treeUri,
            String targetDirId,
            String fileName,
            String tempFileName
        ) {
            this.stream = stream;
            this.tempDocUri = tempDocUri;
            this.treeUri = treeUri;
            this.targetDirId = targetDirId;
            this.fileName = fileName;
            this.tempFileName = tempFileName;
        }
    }

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Map<String, WriteSession> writeSessions = new ConcurrentHashMap<>();
    private final Map<String, InputStream> readSessions = new ConcurrentHashMap<>();
    private volatile String lastTreeAuthority;

    static boolean isSafeSegment(String s) {
        if (s == null || s.trim().isEmpty()) return false;
        String trimmed = s.trim();
        if (".".equals(s) || "..".equals(s) || ".".equals(trimmed) || "..".equals(trimmed)) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x20 || c == 0x7F || c == '/' || c == '\\') {
                return false;
            }
        }
        return true;
    }

    private void runOnIo(PluginCall call, Runnable task) {
        try {
            ioExecutor.execute(task);
        } catch (Throwable t) {
            if (call != null) {
                call.reject("IO executor unavailable: " + t.getMessage());
            }
        }
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onPickFolderResult");
    }

    @ActivityCallback
    private void onPickFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri treeUri = result.getData().getData();
        boolean persisted = false;
        String persistWarning = null;
        try {
            int flags = result.getData().getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (flags != 0) {
                getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
                persisted = true;
            } else {
                persistWarning = "Folder grant did not include read/write permission flags";
                Log.w(TAG, persistWarning + " for " + treeUri);
            }
        } catch (Throwable t) {
            persistWarning = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
            Log.w(TAG, "takePersistableUriPermission failed for " + treeUri, t);
        }
        lastTreeAuthority = treeUri.getAuthority();

        String docId = DocumentsContract.getTreeDocumentId(treeUri);
        String name = docId;
        int idx = Math.max(docId.lastIndexOf('/'), docId.lastIndexOf(':'));
        if (idx >= 0 && idx + 1 < docId.length()) {
            name = docId.substring(idx + 1);
        }

        JSObject ret = new JSObject();
        ret.put("cancelled", false);
        ret.put("treeUri", treeUri.toString());
        ret.put("name", name);
        ret.put("persisted", persisted);
        if (persistWarning != null) {
            ret.put("warning", persistWarning);
        }
        call.resolve(ret);
    }

    private String findChildDocumentId(ContentResolver cr, Uri treeUri, String parentDocId, String targetName) {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        };
        try (Cursor c = cr.query(childrenUri, projection, null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    String id = c.getString(0);
                    String name = c.getString(1);
                    if (targetName.equals(name)) {
                        return id;
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "findChildDocumentId query failed for " + targetName, t);
        }
        return null;
    }

    private String ensureSubdirectory(ContentResolver cr, Uri treeUri, String parentDocId, String subdir) throws Exception {
        if (subdir == null || subdir.trim().isEmpty()) return parentDocId;
        String currentId = parentDocId;
        for (String part : subdir.split("/")) {
            String clean = part.trim();
            if (clean.isEmpty()) continue;
            if (!isSafeSegment(clean)) {
                throw new IllegalArgumentException("Invalid subfolder segment: " + clean);
            }
            String existing = findChildDocumentId(cr, treeUri, currentId, clean);
            if (existing != null) {
                currentId = existing;
            } else {
                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, currentId);
                Uri created = DocumentsContract.createDocument(
                    cr,
                    parentUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    clean
                );
                if (created == null) {
                    throw new IllegalStateException("Failed to create subfolder " + clean);
                }
                currentId = DocumentsContract.getDocumentId(created);
            }
        }
        return currentId;
    }

    @PluginMethod
    public void beginWriteFile(PluginCall call) {
        String treeUriStr = call.getString("treeUri");
        String subdir = call.getString("subdir", "");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        if (treeUriStr == null || fileName == null || fileName.trim().isEmpty()) {
            call.reject("treeUri and fileName are required");
            return;
        }
        if (!isSafeSegment(fileName)) {
            call.reject("Invalid fileName");
            return;
        }
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        final ContentResolver cr = context.getContentResolver();
        runOnIo(call, () -> {
            Uri tempDocUri = null;
            try {
                Uri treeUri = Uri.parse(treeUriStr);
                if (!"content".equalsIgnoreCase(treeUri.getScheme())) {
                    call.reject("treeUri must use content scheme");
                    return;
                }
                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                String targetDirId = ensureSubdirectory(cr, treeUri, rootDocId, subdir);

                // Write to a sibling .tmp document so existing good file is preserved until flush & close succeed
                String tempFileName = fileName + ".tmp";
                String staleTempId = findChildDocumentId(cr, treeUri, targetDirId, tempFileName);
                if (staleTempId != null) {
                    try {
                        Uri staleTempUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, staleTempId);
                        DocumentsContract.deleteDocument(cr, staleTempUri);
                    } catch (Throwable t) {
                        Log.w(TAG, "Could not delete stale temp file " + tempFileName, t);
                    }
                }

                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, targetDirId);
                tempDocUri = DocumentsContract.createDocument(cr, parentUri, mimeType, tempFileName);
                if (tempDocUri == null) {
                    call.reject("Failed to create temp document " + tempFileName);
                    return;
                }
                OutputStream raw = cr.openOutputStream(tempDocUri, "w");
                if (raw == null) {
                    try { DocumentsContract.deleteDocument(cr, tempDocUri); } catch (Throwable ignored) {}
                    call.reject("Failed to open output stream for " + fileName);
                    return;
                }
                String sid = UUID.randomUUID().toString();
                writeSessions.put(
                    sid,
                    new WriteSession(
                        new BufferedOutputStream(raw, 65536),
                        tempDocUri,
                        treeUri,
                        targetDirId,
                        fileName,
                        tempFileName
                    )
                );
                JSObject ret = new JSObject();
                ret.put("sessionId", sid);
                call.resolve(ret);
            } catch (Throwable t) {
                if (tempDocUri != null) {
                    try { DocumentsContract.deleteDocument(cr, tempDocUri); } catch (Throwable ignored) {}
                }
                call.reject("beginWriteFile failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeChunk(PluginCall call) {
        String sid = call.getString("sessionId");
        String b64 = call.getString("base64");
        if (sid == null || b64 == null) {
            call.reject("Invalid write session");
            return;
        }
        runOnIo(call, () -> {
            WriteSession session = writeSessions.get(sid);
            if (session == null) {
                call.reject("Invalid write session");
                return;
            }
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                session.stream.write(bytes);
                call.resolve();
            } catch (Throwable t) {
                closeWriteSession(sid, true);
                call.reject("writeChunk failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void finishWriteFile(PluginCall call) {
        String sid = call.getString("sessionId");
        if (sid == null || !writeSessions.containsKey(sid)) {
            call.reject("Invalid or missing write session");
            return;
        }
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        final ContentResolver cr = context.getContentResolver();
        runOnIo(call, () -> {
            WriteSession session = writeSessions.remove(sid);
            if (session == null) {
                call.reject("Invalid or missing write session");
                return;
            }
            try {
                session.stream.flush();
                session.stream.close();
            } catch (Throwable t) {
                try { session.stream.close(); } catch (Throwable ignored) {}
                if (session.tempDocUri != null) {
                    try { DocumentsContract.deleteDocument(cr, session.tempDocUri); } catch (Throwable ignored) {}
                }
                call.reject("finishWriteFile failed while flushing: " + t.getMessage());
                return;
            }

            try {
                // Only remove the old file after the replacement .tmp file is fully flushed and closed
                String existingId = findChildDocumentId(cr, session.treeUri, session.targetDirId, session.fileName);
                if (existingId != null) {
                    Uri existingUri = DocumentsContract.buildDocumentUriUsingTree(session.treeUri, existingId);
                    try {
                        DocumentsContract.deleteDocument(cr, existingUri);
                    } catch (Throwable t) {
                        Log.w(TAG, "Could not delete existing file " + session.fileName, t);
                    }
                }
                Uri renamed = DocumentsContract.renameDocument(cr, session.tempDocUri, session.fileName);
                if (renamed == null) {
                    throw new IOException("renameDocument returned null; flushed data preserved in " + session.tempFileName);
                }
                call.resolve();
            } catch (Throwable t) {
                // Do not delete tempDocUri here so flushed data is not lost if rename failed
                call.reject("finishWriteFile finalize failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void abortWriteFile(PluginCall call) {
        String sid = call.getString("sessionId");
        runOnIo(call, () -> {
            if (sid != null) {
                closeWriteSession(sid, true);
            }
            call.resolve();
        });
    }

    private void closeWriteSession(String sid, boolean deletePartial) {
        WriteSession session = writeSessions.remove(sid);
        if (session == null) return;
        try { session.stream.close(); } catch (Throwable ignored) {}
        if (deletePartial && session.tempDocUri != null) {
            try {
                Context context = getContext();
                if (context != null) {
                    DocumentsContract.deleteDocument(context.getContentResolver(), session.tempDocUri);
                }
            } catch (Throwable ignored) {}
        }
    }

    private void listDirRecursive(ContentResolver cr, Uri treeUri, String parentDocId, String prefix, JSArray out, int depth) {
        if (depth > 3) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[] {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
        };
        try (Cursor c = cr.query(childrenUri, projection, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String docId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long size = c.isNull(3) ? 0L : c.getLong(3);
                if (name == null) continue;
                String relPath = prefix.isEmpty() ? name : (prefix + "/" + name);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    if (depth < 3 && isSafeSegment(name)) {
                        listDirRecursive(cr, treeUri, docId, relPath, out, depth + 1);
                    }
                } else {
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    JSObject item = new JSObject();
                    item.put("path", relPath);
                    item.put("docUri", docUri.toString());
                    item.put("size", size);
                    out.put(item);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "listDirRecursive failed at " + prefix, t);
        }
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        String treeUriStr = call.getString("treeUri");
        if (treeUriStr == null) {
            call.reject("treeUri is required");
            return;
        }
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        final ContentResolver cr = context.getContentResolver();
        runOnIo(call, () -> {
            try {
                Uri treeUri = Uri.parse(treeUriStr);
                if (!"content".equalsIgnoreCase(treeUri.getScheme())) {
                    call.reject("treeUri must use content scheme");
                    return;
                }
                String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
                JSArray files = new JSArray();
                listDirRecursive(cr, treeUri, rootDocId, "", files, 0);
                JSObject ret = new JSObject();
                ret.put("files", files);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("listFiles failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void beginReadFile(PluginCall call) {
        String docUriStr = call.getString("docUri");
        if (docUriStr == null) {
            call.reject("docUri is required");
            return;
        }
        Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }
        final ContentResolver cr = context.getContentResolver();
        runOnIo(call, () -> {
            try {
                Uri docUri = Uri.parse(docUriStr);
                if (!"content".equalsIgnoreCase(docUri.getScheme())) {
                    call.reject("docUri must use content scheme");
                    return;
                }
                String docAuthority = docUri.getAuthority();
                if (docAuthority == null || docAuthority.isEmpty()) {
                    call.reject("docUri missing authority");
                    return;
                }
                List<UriPermission> persisted = cr.getPersistedUriPermissions();
                boolean hasPersistedTree = false;
                boolean authorityAllowed = false;
                for (UriPermission perm : persisted) {
                    Uri pUri = perm.getUri();
                    if (pUri != null && perm.isReadPermission() && DocumentsContract.isTreeUri(pUri)) {
                        hasPersistedTree = true;
                        if (docAuthority.equals(pUri.getAuthority())) {
                            authorityAllowed = true;
                            break;
                        }
                    }
                }
                String sessionAuthority = lastTreeAuthority;
                if (hasPersistedTree && !authorityAllowed) {
                    call.reject("docUri authority does not match persisted backup folder");
                    return;
                }
                if (!hasPersistedTree && sessionAuthority != null && !docAuthority.equals(sessionAuthority)) {
                    call.reject("docUri authority does not match selected backup folder");
                    return;
                }
                InputStream raw = cr.openInputStream(docUri);
                if (raw == null) {
                    call.reject("Failed to open input stream");
                    return;
                }
                String sid = UUID.randomUUID().toString();
                readSessions.put(sid, new BufferedInputStream(raw, 65536));
                JSObject ret = new JSObject();
                ret.put("sessionId", sid);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("beginReadFile failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void readChunk(PluginCall call) {
        String sid = call.getString("sessionId");
        int chunkSize = Math.max(4096, Math.min(2 * 1024 * 1024, call.getInt("chunkSize", 1024 * 1024)));
        if (sid == null) {
            call.reject("Invalid read session");
            return;
        }
        runOnIo(call, () -> {
            InputStream stream = readSessions.get(sid);
            if (stream == null) {
                call.reject("Invalid read session");
                return;
            }
            try {
                byte[] buf = new byte[chunkSize];
                int total = 0;
                while (total < chunkSize) {
                    int n = stream.read(buf, total, chunkSize - total);
                    if (n < 0) break;
                    total += n;
                }
                JSObject ret = new JSObject();
                if (total <= 0) {
                    ret.put("base64", "");
                    ret.put("eof", true);
                } else {
                    ret.put("base64", Base64.encodeToString(buf, 0, total, Base64.NO_WRAP));
                    ret.put("eof", total < chunkSize);
                }
                call.resolve(ret);
            } catch (Throwable t) {
                InputStream s = readSessions.remove(sid);
                if (s != null) {
                    try { s.close(); } catch (Throwable ignored) {}
                }
                call.reject("readChunk failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void finishReadFile(PluginCall call) {
        String sid = call.getString("sessionId");
        runOnIo(call, () -> {
            if (sid != null) {
                InputStream s = readSessions.remove(sid);
                if (s != null) {
                    try { s.close(); } catch (Throwable ignored) {}
                }
            }
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        ioExecutor.shutdown();
        try {
            if (!ioExecutor.awaitTermination(2, TimeUnit.SECONDS)) {
                ioExecutor.shutdownNow();
            }
        } catch (InterruptedException e) {
            ioExecutor.shutdownNow();
            Thread.currentThread().interrupt();
        }
        for (String sid : writeSessions.keySet()) {
            closeWriteSession(sid, true);
        }
        for (InputStream s : readSessions.values()) {
            try { s.close(); } catch (Throwable ignored) {}
        }
        readSessions.clear();
        super.handleOnDestroy();
    }
}
