import { unzip } from 'fflate';
import type { Unzipped } from 'fflate';
import { createExtractorFromData } from 'node-unrar-js';
import { CORE_MAP } from '../constants/cores.ts';
import { MAX_PATCHED_ROM_BYTES, toBytes } from './patchCommon.ts';

let cachedUnrarWasm: ArrayBuffer | null = null;
let unrarWasmPromise: Promise<ArrayBuffer | undefined> | null = null;

function resolveUnrarWasmUrl(): string {
  try {
    if (typeof document !== 'undefined' && document.baseURI) {
      return new URL('unrar.wasm', document.baseURI).toString();
    }
  } catch {
    // Fallback to relative URL when baseURI is invalid/unavailable
  }
  return './unrar.wasm';
}

function hasWasmMagic(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 4) return false;
  const view = new Uint8Array(buf, 0, 4);
  return view[0] === 0x00 && view[1] === 0x61 && view[2] === 0x73 && view[3] === 0x6d;
}

async function getUnrarWasmBinary(): Promise<ArrayBuffer | undefined> {
  if (typeof window === 'undefined') return undefined;
  if (cachedUnrarWasm) return cachedUnrarWasm;
  if (unrarWasmPromise) return unrarWasmPromise;

  unrarWasmPromise = (async () => {
    const res = await fetch(resolveUnrarWasmUrl());
    if (!res.ok) {
      throw new Error(`Failed to load unrar.wasm (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    if (!hasWasmMagic(buf)) {
      throw new Error('Invalid unrar.wasm binary (missing WASM magic header).');
    }
    cachedUnrarWasm = buf;
    return cachedUnrarWasm;
  })().finally(() => {
    unrarWasmPromise = null;
  });

  return unrarWasmPromise;
}

function parseRomFileName(rawPath: string): string | null {
  if (!rawPath || rawPath.endsWith('/')) return null;

  const normalizedPath = rawPath.replace(/\\/g, '/');
  const segments = normalizedPath.split('/');
  const fileName = segments[segments.length - 1];

  // Filter macOS resource forks and hidden files
  if (
    !fileName ||
    normalizedPath.includes('__MACOSX/') ||
    fileName.startsWith('.') ||
    fileName.startsWith('._')
  ) {
    return null;
  }

  const parts = fileName.split('.');
  if (parts.length < 2) return null;
  const ext = parts.pop()!.toLowerCase();

  return CORE_MAP[ext] ? fileName : null;
}

function isSupportedRomPath(rawPath: string): boolean {
  return parseRomFileName(rawPath) !== null;
}

function collectSupportedRomFile(rawPath: string, data: Uint8Array | null | undefined, out: File[]): void {
  if (!data || data.length === 0) return;
  const fileName = parseRomFileName(rawPath);
  if (!fileName) return;

  const part: BlobPart =
    typeof SharedArrayBuffer !== 'undefined' && data.buffer instanceof SharedArrayBuffer
      ? new Uint8Array(data)
      : (data as Uint8Array<ArrayBuffer>);

  out.push(
    new File([part], fileName, {
      type: 'application/octet-stream',
      lastModified: Date.now(),
    })
  );
}

function sortRomFiles(romFiles: File[]): File[] {
  return romFiles.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );
}

/**
 * Checks if a file represents a ZIP archive by extension or MIME type.
 */
export function isZipFile(file: { name?: string; type?: string }): boolean {
  if (file.name && /\.zip$/i.test(file.name)) return true;
  if (file.type && /^(application\/zip|application\/x-zip|application\/x-zip-compressed)$/i.test(file.type)) {
    return true;
  }
  return false;
}

/**
 * Checks if a binary buffer has the standard PK zip header magic signature
 * (PK\x03\x04 local header, PK\x05\x06 empty archive, or PK\x07\x08 spanned archive).
 */
export function isZipBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

/**
 * Checks if a file represents a RAR archive by extension or MIME type.
 */
export function isRarFile(file: { name?: string; type?: string }): boolean {
  if (file.name && /\.rar$/i.test(file.name)) return true;
  if (file.type && /^(application\/vnd\.rar|application\/x-rar-compressed|application\/x-rar)$/i.test(file.type)) {
    return true;
  }
  return false;
}

/**
 * Checks if a binary buffer has the RAR4 or RAR5 magic signature ("Rar!\x1a\x07").
 */
export function isRarBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 7 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x72 &&
    bytes[3] === 0x21 &&
    bytes[4] === 0x1a &&
    bytes[5] === 0x07 &&
    (bytes[6] === 0x00 || bytes[6] === 0x01)
  );
}

/**
 * Decompresses a ZIP archive and extracts all recognized ROM files inside it.
 * Automatically ignores directories, macOS metadata files (__MACOSX, ._*),
 * and non-game files (readme, images, etc.).
 */
export async function extractRomsFromZip(
  fileOrBytes: File | Blob | ArrayBuffer | Uint8Array
): Promise<File[]> {
  const bytes = await toBytes(fileOrBytes);

  const unzipped = await new Promise<Unzipped>((resolve, reject) => {
    unzip(
      bytes,
      {
        filter: (f) => isSupportedRomPath(f.name) && f.originalSize <= MAX_PATCHED_ROM_BYTES,
      },
      (err, data) => {
        if (err) reject(err);
        else resolve(data);
      }
    );
  });

  const romFiles: File[] = [];
  for (const rawPath of Object.keys(unzipped)) {
    const data = unzipped[rawPath];
    delete unzipped[rawPath];
    collectSupportedRomFile(rawPath, data, romFiles);
  }

  return sortRomFiles(romFiles);
}

/**
 * Decompresses a RAR archive (RAR4/RAR5) and extracts all recognized ROM files inside it.
 */
export async function extractRomsFromRar(
  fileOrBytes: File | Blob | ArrayBuffer | Uint8Array
): Promise<File[]> {
  const bytes = await toBytes(fileOrBytes);
  const wasmBinary = await getUnrarWasmBinary();
  const data =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const extractor = await createExtractorFromData({ data, wasmBinary });

  const fileList = extractor.getFileList();
  const filesToExtract: string[] = [];
  for (const header of fileList.fileHeaders) {
    if (header.flags.directory) continue;
    if (!isSupportedRomPath(header.name)) continue;
    if (header.flags.encrypted) {
      throw new Error(`Encrypted RAR archive entries are not supported: "${header.name}".`);
    }
    if (header.unpSize > MAX_PATCHED_ROM_BYTES) continue;
    filesToExtract.push(header.name);
  }

  if (filesToExtract.length === 0) {
    return [];
  }

  const extracted = extractor.extract({ files: filesToExtract });

  const romFiles: File[] = [];
  for (const item of extracted.files) {
    if (item.fileHeader.flags.directory) continue;
    collectSupportedRomFile(item.fileHeader.name, item.extraction, romFiles);
  }

  return sortRomFiles(romFiles);
}
