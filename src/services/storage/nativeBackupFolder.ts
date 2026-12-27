import { Capacitor, registerPlugin } from '@capacitor/core';
import { uint8ArrayToBase64, base64ToUint8Array } from './binary';

export interface NativeFolderFileEntry {
  path: string;
  docUri: string;
  size: number;
}

interface BackupFolderPluginInterface {
  pickFolder(): Promise<{ cancelled: boolean; treeUri?: string; name?: string }>;
  beginWriteFile(opts: {
    treeUri: string;
    subdir?: string;
    fileName: string;
    mimeType?: string;
  }): Promise<{ sessionId: string }>;
  writeChunk(opts: { sessionId: string; base64: string }): Promise<void>;
  finishWriteFile(opts: { sessionId: string }): Promise<void>;
  abortWriteFile(opts: { sessionId: string }): Promise<void>;
  listFiles(opts: { treeUri: string }): Promise<{ files: NativeFolderFileEntry[] }>;
  beginReadFile(opts: { docUri: string }): Promise<{ sessionId: string }>;
  readChunk(opts: { sessionId: string; chunkSize?: number }): Promise<{ base64: string; eof: boolean }>;
  finishReadFile(opts: { sessionId: string }): Promise<void>;
}

const BackupFolder = registerPlugin<BackupFolderPluginInterface>('BackupFolder');

export const isNativeBackupFolderSupported = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export const pickNativeBackupFolder = () => BackupFolder.pickFolder();

export const listNativeBackupFolderFiles = (treeUri: string) =>
  BackupFolder.listFiles({ treeUri });

const IO_CHUNK_BYTES = 1024 * 1024; // 1 MB chunks keep Android WebView memory low

export async function writeBlobToNativeFolder(
  treeUri: string,
  subdir: string,
  fileName: string,
  data: Blob | Uint8Array | string,
  mimeType = 'application/octet-stream'
): Promise<void> {
  const { sessionId } = await BackupFolder.beginWriteFile({
    treeUri,
    subdir,
    fileName,
    mimeType,
  });
  try {
    if (typeof data === 'string') {
      const bytes = new TextEncoder().encode(data);
      for (let off = 0; off < bytes.length; off += IO_CHUNK_BYTES) {
        const slice = bytes.subarray(off, Math.min(bytes.length, off + IO_CHUNK_BYTES));
        await BackupFolder.writeChunk({ sessionId, base64: uint8ArrayToBase64(slice) });
      }
    } else if (data instanceof Uint8Array) {
      for (let off = 0; off < data.length; off += IO_CHUNK_BYTES) {
        const slice = data.subarray(off, Math.min(data.length, off + IO_CHUNK_BYTES));
        await BackupFolder.writeChunk({ sessionId, base64: uint8ArrayToBase64(slice) });
      }
    } else {
      for (let off = 0; off < data.size; off += IO_CHUNK_BYTES) {
        const buf = new Uint8Array(await data.slice(off, Math.min(data.size, off + IO_CHUNK_BYTES)).arrayBuffer());
        await BackupFolder.writeChunk({ sessionId, base64: uint8ArrayToBase64(buf) });
      }
    }
    await BackupFolder.finishWriteFile({ sessionId });
  } catch (err) {
    await BackupFolder.abortWriteFile({ sessionId }).catch(() => {});
    throw err;
  }
}

export async function readBlobFromNativeFolder(docUri: string, mimeType = 'application/octet-stream'): Promise<Blob> {
  const { sessionId } = await BackupFolder.beginReadFile({ docUri });
  const parts: BlobPart[] = [];
  try {
    while (true) {
      const res = await BackupFolder.readChunk({ sessionId, chunkSize: IO_CHUNK_BYTES });
      if (res.base64) {
        parts.push(new Blob([base64ToUint8Array(res.base64) as unknown as BlobPart]));
      }
      if (res.eof) break;
    }
  } finally {
    await BackupFolder.finishReadFile({ sessionId }).catch(() => {});
  }
  return new Blob(parts, { type: mimeType });
}
