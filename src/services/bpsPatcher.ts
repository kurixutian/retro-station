/**
 * Pure TypeScript BPS (Beat Patching System) & UPS (Universal Patching System)
 * ROM patcher + IEEE 802.3 CRC-32.
 * BPS Spec: https://www.romhacking.net/documents/746/
 */

import { applyXdeltaPatch } from './xdeltaPatcher.ts';
import {
  computeCrc32,
  formatCrc32Hex,
  MAX_PATCHED_ROM_BYTES,
  readVarInt,
  type PatchResult,
  type PatchApplyOptions,
} from './patchCommon.ts';

export {
  computeCrc32,
  formatCrc32Hex,
  MAX_PATCHED_ROM_BYTES,
  type PatchResult,
  type PatchApplyOptions,
};

export type BpsPatchResult = PatchResult;

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

export function applyBpsPatch(
  source: Uint8Array,
  patch: Uint8Array,
  options?: PatchApplyOptions
): BpsPatchResult {
  if (patch.length < 19) {
    throw new Error('Invalid BPS patch: file is too small.');
  }

  // Magic "BPS1"
  if (patch[0] !== 0x42 || patch[1] !== 0x50 || patch[2] !== 0x53 || patch[3] !== 0x31) {
    throw new Error('Invalid BPS patch: missing BPS1 header.');
  }

  const footerOffset = patch.length - 12;
  const expectedSourceCrc = readUint32LE(patch, footerOffset);
  const expectedTargetCrc = readUint32LE(patch, footerOffset + 4);
  const expectedPatchCrc = readUint32LE(patch, footerOffset + 8);

  const actualPatchCrc = computeCrc32(patch.subarray(0, patch.length - 4));
  if (actualPatchCrc !== expectedPatchCrc) {
    throw new Error(
      `Corrupt BPS patch: patch checksum mismatch (expected ${formatCrc32Hex(expectedPatchCrc)}, got ${formatCrc32Hex(actualPatchCrc)}).`
    );
  }

  let offset = 4;
  const nextVarInt = (): number => {
    const r = readVarInt(patch, offset, footerOffset, 'BPS');
    offset = r.nextOffset;
    return r.value;
  };

  const sourceSize = nextVarInt();
  const targetSize = nextVarInt();
  const metadataSize = nextVarInt();

  const maxOut = options?.maxOutputBytes ?? MAX_PATCHED_ROM_BYTES;
  if (!Number.isSafeInteger(targetSize) || targetSize < 0 || targetSize > maxOut) {
    throw new Error(
      `Invalid BPS patch: target size (${targetSize} bytes) exceeds safety limit (${maxOut} bytes).`
    );
  }

  if (offset + metadataSize > footerOffset) {
    throw new Error('Invalid BPS patch: metadata extends past patch body.');
  }

  let metadata = '';
  if (metadataSize > 0) {
    metadata = new TextDecoder().decode(patch.subarray(offset, offset + metadataSize));
    offset += metadataSize;
  }

  const actualSourceCrc = computeCrc32(source);
  if (source.length !== sourceSize || actualSourceCrc !== expectedSourceCrc) {
    throw new Error(
      `Base ROM does not match this BPS patch (expected ${sourceSize} bytes / ${formatCrc32Hex(expectedSourceCrc)}, got ${source.length} bytes / ${formatCrc32Hex(actualSourceCrc)}).`
    );
  }

  const target = new Uint8Array(targetSize);
  let outputOffset = 0;
  let sourceRelativeOffset = 0;
  let targetRelativeOffset = 0;

  while (offset < footerOffset) {
    const data = nextVarInt();
    const command = data & 3;
    const length = Math.floor(data / 4) + 1;

    if (outputOffset + length > targetSize) {
      throw new Error('Invalid BPS patch: output exceeds target size.');
    }

    if (command === 0) {
      // SourceRead
      const copyEnd = Math.min(outputOffset + length, source.length);
      if (copyEnd > outputOffset) {
        target.set(source.subarray(outputOffset, copyEnd), outputOffset);
      }
      outputOffset += length;
    } else if (command === 1) {
      // TargetRead
      if (offset + length > footerOffset) {
        throw new Error('Invalid BPS patch: TargetRead extends past patch body.');
      }
      target.set(patch.subarray(offset, offset + length), outputOffset);
      offset += length;
      outputOffset += length;
    } else if (command === 2) {
      // SourceCopy
      const rawDelta = nextVarInt();
      const signedDelta = (rawDelta & 1 ? -1 : 1) * Math.floor(rawDelta / 2);
      sourceRelativeOffset += signedDelta;
      if (sourceRelativeOffset < 0 || sourceRelativeOffset + length > source.length) {
        throw new Error('Invalid BPS patch: SourceCopy out of bounds.');
      }
      target.set(source.subarray(sourceRelativeOffset, sourceRelativeOffset + length), outputOffset);
      sourceRelativeOffset += length;
      outputOffset += length;
    } else {
      // TargetCopy (must copy byte-by-byte to support overlapping runs)
      const rawDelta = nextVarInt();
      const signedDelta = (rawDelta & 1 ? -1 : 1) * Math.floor(rawDelta / 2);
      targetRelativeOffset += signedDelta;
      if (targetRelativeOffset < 0 || targetRelativeOffset >= outputOffset) {
        throw new Error('Invalid BPS patch: TargetCopy out of bounds.');
      }
      for (let i = 0; i < length; i++) {
        target[outputOffset++] = target[targetRelativeOffset++];
      }
    }
  }

  if (outputOffset !== targetSize) {
    throw new Error(
      `Invalid BPS patch: output size mismatch (expected ${targetSize}, got ${outputOffset}).`
    );
  }

  const actualTargetCrc = computeCrc32(target);
  if (actualTargetCrc !== expectedTargetCrc) {
    throw new Error(
      `Patched ROM checksum mismatch (expected ${formatCrc32Hex(expectedTargetCrc)}, got ${formatCrc32Hex(actualTargetCrc)}).`
    );
  }

  return {
    patched: target,
    metadata,
    sourceCrc32: formatCrc32Hex(actualSourceCrc),
    targetCrc32: formatCrc32Hex(actualTargetCrc),
  };
}

export function applyUpsPatch(
  source: Uint8Array,
  patch: Uint8Array,
  options?: PatchApplyOptions
): BpsPatchResult {
  if (patch.length < 18) {
    throw new Error('Invalid UPS patch: file is too small.');
  }

  // Magic "UPS1"
  if (patch[0] !== 0x55 || patch[1] !== 0x50 || patch[2] !== 0x53 || patch[3] !== 0x31) {
    throw new Error('Invalid UPS patch: missing UPS1 header.');
  }

  const footerOffset = patch.length - 12;
  const expectedSourceCrc = readUint32LE(patch, footerOffset);
  const expectedTargetCrc = readUint32LE(patch, footerOffset + 4);
  const expectedPatchCrc = readUint32LE(patch, footerOffset + 8);

  const actualPatchCrc = computeCrc32(patch.subarray(0, patch.length - 4));
  if (actualPatchCrc !== expectedPatchCrc) {
    throw new Error(
      `Corrupt UPS patch: patch checksum mismatch (expected ${formatCrc32Hex(expectedPatchCrc)}, got ${formatCrc32Hex(actualPatchCrc)}).`
    );
  }

  let offset = 4;
  const nextVarInt = (): number => {
    const r = readVarInt(patch, offset, footerOffset, 'UPS');
    offset = r.nextOffset;
    return r.value;
  };

  const sourceSize = nextVarInt();
  const targetSize = nextVarInt();

  const maxOut = options?.maxOutputBytes ?? MAX_PATCHED_ROM_BYTES;
  if (!Number.isSafeInteger(targetSize) || targetSize < 0 || targetSize > maxOut) {
    throw new Error(
      `Invalid UPS patch: target size (${targetSize} bytes) exceeds safety limit (${maxOut} bytes).`
    );
  }

  const actualSourceCrc = computeCrc32(source);
  if (source.length !== sourceSize || actualSourceCrc !== expectedSourceCrc) {
    throw new Error(
      `Base ROM does not match this UPS patch (expected ${sourceSize} bytes / ${formatCrc32Hex(expectedSourceCrc)}, got ${source.length} bytes / ${formatCrc32Hex(actualSourceCrc)}).`
    );
  }

  const target = new Uint8Array(targetSize);
  target.set(source.subarray(0, Math.min(source.length, targetSize)));

  const maxSize = Math.max(sourceSize, targetSize);
  let outputOffset = 0;
  while (offset < footerOffset) {
    outputOffset += nextVarInt();
    if (outputOffset > maxSize) {
      throw new Error(
        targetSize >= sourceSize
          ? 'Invalid UPS patch: skip offset exceeds target size.'
          : 'Invalid UPS patch: skip offset exceeds source size.'
      );
    }
    let terminated = false;
    while (offset < footerOffset) {
      const xorByte = patch[offset++];
      if (xorByte === 0) {
        outputOffset++;
        terminated = true;
        break;
      }
      if (outputOffset >= maxSize) {
        throw new Error(
          targetSize >= sourceSize
            ? 'Invalid UPS patch: output exceeds target size.'
            : 'Invalid UPS patch: output exceeds source size.'
        );
      }
      const srcByte = outputOffset < source.length ? source[outputOffset] : 0;
      if (outputOffset < targetSize) {
        target[outputOffset] = srcByte ^ xorByte;
      }
      outputOffset++;
    }
    if (!terminated) {
      throw new Error('Invalid UPS patch: unterminated XOR hunk.');
    }
  }

  const actualTargetCrc = computeCrc32(target);
  if (actualTargetCrc !== expectedTargetCrc) {
    throw new Error(
      `Patched ROM checksum mismatch (expected ${formatCrc32Hex(expectedTargetCrc)}, got ${formatCrc32Hex(actualTargetCrc)}).`
    );
  }

  return {
    patched: target,
    metadata: '',
    sourceCrc32: formatCrc32Hex(actualSourceCrc),
    targetCrc32: formatCrc32Hex(actualTargetCrc),
  };
}

export function applyRomPatch(
  source: Uint8Array,
  patch: Uint8Array,
  options?: PatchApplyOptions
): BpsPatchResult {
  if (patch.length >= 4) {
    if (patch[0] === 0x42 && patch[1] === 0x50 && patch[2] === 0x53 && patch[3] === 0x31) {
      return applyBpsPatch(source, patch, options);
    }
    if (patch[0] === 0x55 && patch[1] === 0x50 && patch[2] === 0x53 && patch[3] === 0x31) {
      return applyUpsPatch(source, patch, options);
    }
    if (patch[0] === 0xd6 && patch[1] === 0xc3 && patch[2] === 0xc4) {
      return applyXdeltaPatch(source, patch, options);
    }
  }
  throw new Error('Unsupported patch format. Expected a .bps (BPS1), .ups (UPS1), or .xdelta (VCDIFF) patch file.');
}

export function buildPatchedRomFileName(romFileName: string, patchFileName: string, metadata = ''): string {
  const romDot = romFileName.lastIndexOf('.');
  const romBase = romDot > 0 ? romFileName.slice(0, romDot) : romFileName;
  const romExt = romDot > 0 ? romFileName.slice(romDot) : '';

  const patchDot = patchFileName.lastIndexOf('.');
  let patchBase = (patchDot > 0 ? patchFileName.slice(0, patchDot) : patchFileName).trim() || 'Patched';
  const versionTokenRe = /(?:^|[\s._()[\]-])v(?:ersion)?\s*([0-9]+(?:\.[0-9]+)*[a-z]?)(?=$|[\s._()[\]-])/i;
  if (!versionTokenRe.test(patchBase)) {
    const version = `${patchFileName}\n${metadata}`.match(versionTokenRe)?.[1];
    if (version) {
      patchBase += ` v${version}`;
    }
  }

  return `${romBase} [${patchBase}]${romExt}`;
}
