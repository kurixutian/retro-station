const FOOTER_TEXT = '|<--Snip above here to create a raw sav by excluding this DeSmuME savedata footer:';
const COOKIE = '|-DESMUME SAVE-|';
const FOOTER_TEXT_LEN = 82;
const META_LEN = 24; // 6 x uint32 LE: size, padSize, type, addr_size, mem_size, version
const COOKIE_LEN = 16;
export const DSV_FOOTER_BYTES = FOOTER_TEXT_LEN + META_LEN + COOKIE_LEN; // 122

interface DsvSpec {
  type: number;
  addrSize: number;
  memSize: number;
}

// Mirrors DeSmuME 2015 mc.cpp saveSizes / save_types:
// MC_TYPE_EEPROM1 = 1, MC_TYPE_EEPROM2 = 2, MC_TYPE_FLASH = 3
const RAW_SIZE_SPECS: Record<number, DsvSpec> = {
  512: { type: 1, addrSize: 1, memSize: 512 },
  [8 * 1024]: { type: 2, addrSize: 2, memSize: 8 * 1024 },
  [32 * 1024]: { type: 2, addrSize: 2, memSize: 32 * 1024 },
  [64 * 1024]: { type: 2, addrSize: 2, memSize: 64 * 1024 },
  [256 * 1024]: { type: 3, addrSize: 3, memSize: 256 * 1024 },
  [512 * 1024]: { type: 3, addrSize: 3, memSize: 512 * 1024 },
  [1024 * 1024]: { type: 3, addrSize: 3, memSize: 1024 * 1024 },
  [2048 * 1024]: { type: 3, addrSize: 3, memSize: 2048 * 1024 },
  [4096 * 1024]: { type: 3, addrSize: 3, memSize: 4096 * 1024 },
  [8192 * 1024]: { type: 3, addrSize: 3, memSize: 8192 * 1024 },
  [16384 * 1024]: { type: 3, addrSize: 3, memSize: 16384 * 1024 },
  [32768 * 1024]: { type: 3, addrSize: 3, memSize: 32768 * 1024 },
  [65536 * 1024]: { type: 3, addrSize: 3, memSize: 65536 * 1024 },
};

const ONE_MBIT_BYTES = 128 * 1024;

function isValidRawSize(len: number): boolean {
  return len === ONE_MBIT_BYTES || Object.prototype.hasOwnProperty.call(RAW_SIZE_SPECS, len);
}

function encodeAscii(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

const FOOTER_TEXT_BYTES = encodeAscii(FOOTER_TEXT);
const COOKIE_BYTES = encodeAscii(COOKIE);

export function isDsv(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length <= DSV_FOOTER_BYTES) return false;
  const start = bytes.length - COOKIE_LEN;
  for (let i = 0; i < COOKIE_LEN; i++) {
    if (bytes[start + i] !== COOKIE_BYTES[i]) return false;
  }
  return true;
}

export function dsvToRawSrm(bytes: Uint8Array): Uint8Array {
  if (!bytes || bytes.length === 0) {
    throw new Error('NDS save buffer is empty');
  }
  if (!isDsv(bytes)) {
    if (!isValidRawSize(bytes.length)) {
      throw new Error(`Unrecognized raw NDS save size: ${bytes.length} bytes`);
    }
    return bytes.slice();
  }

  const footerStart = bytes.length - DSV_FOOTER_BYTES;
  for (let i = 0; i < FOOTER_TEXT_LEN; i++) {
    if (bytes[footerStart + i] !== FOOTER_TEXT_BYTES[i]) {
      throw new Error('Corrupt DeSmuME .dsv footer text');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset + footerStart + FOOTER_TEXT_LEN, META_LEN);
  const size = view.getUint32(0, true);
  const padSize = view.getUint32(4, true);
  const type = view.getUint32(8, true);
  const memSize = view.getUint32(16, true);
  const version = view.getUint32(20, true);

  if (version !== 0) {
    throw new Error(`Unsupported DeSmuME .dsv footer version: ${version}`);
  }
  if (type < 1 || type > 3) {
    throw new Error(`Invalid DeSmuME .dsv save type: ${type}`);
  }
  if (padSize === 0 || padSize !== footerStart || size > padSize) {
    throw new Error(`Invalid DeSmuME .dsv payload bounds: size=${size}, padSize=${padSize}, available=${footerStart}`);
  }
  if (memSize !== padSize) {
    throw new Error(`Mismatched DeSmuME .dsv mem_size: memSize=${memSize}, padSize=${padSize}`);
  }
  if (!isValidRawSize(padSize)) {
    throw new Error(`Unrecognized DeSmuME .dsv payload size: ${padSize} bytes`);
  }

  return bytes.slice(0, padSize);
}

export function rawSrmToDsv(bytes: Uint8Array): Uint8Array {
  if (!bytes || bytes.length === 0) {
    throw new Error('NDS save buffer is empty');
  }
  if (isDsv(bytes)) {
    // Validate existing footer before returning
    dsvToRawSrm(bytes);
    return bytes;
  }

  let payload = bytes;
  if (bytes.length === ONE_MBIT_BYTES) {
    // DeSmuME has no 1 Mbit (128 KiB) save type; pad with 0xFF to 256 KiB (2 Mbit)
    payload = new Uint8Array(256 * 1024);
    payload.fill(0xff);
    payload.set(bytes, 0);
  }

  const spec = RAW_SIZE_SPECS[payload.length];
  if (!spec) {
    throw new Error(`Unsupported raw NDS save size for .dsv conversion: ${bytes.length} bytes`);
  }

  const out = new Uint8Array(payload.length + DSV_FOOTER_BYTES);
  out.set(payload, 0);
  out.set(FOOTER_TEXT_BYTES, payload.length);

  const view = new DataView(out.buffer, out.byteOffset + payload.length + FOOTER_TEXT_LEN, META_LEN);
  view.setUint32(0, payload.length, true);     // size
  view.setUint32(4, payload.length, true);     // padSize
  view.setUint32(8, spec.type, true);          // type
  view.setUint32(12, spec.addrSize, true);     // addr_size
  view.setUint32(16, spec.memSize, true);      // mem_size
  view.setUint32(20, 0, true);                 // version = 0

  out.set(COOKIE_BYTES, payload.length + FOOTER_TEXT_LEN + META_LEN);
  return out;
}
