const MP4_CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'edts']);
const MP4_METADATA_BOXES = new Set(['udta', 'meta', 'uuid', 'prft', 'XMP_', 'xml ']);
const MP4_PADDING_BOXES = new Set(['free', 'skip']);
const MP4_TIMESTAMP_BOXES = new Set(['mvhd', 'tkhd', 'mdhd']);

const EBML_ID_HEADER = 0x1a45dfa3;
const EBML_ID_SEGMENT = 0x18538067;
const EBML_ID_INFO = 0x1549a966;
const EBML_ID_TAGS = 0x1254c367;
const EBML_ID_ATTACHMENTS = 0x1941a469;
const EBML_INFO_STRIP_IDS = new Set([0x7ba9, 0x4461, 0x4d80, 0x5741]); // Title, DateUTC, MuxingApp, WritingApp

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function writeFreeHeader(bytes: Uint8Array, offset: number) {
  bytes[offset] = 0x66; // 'f'
  bytes[offset + 1] = 0x72; // 'r'
  bytes[offset + 2] = 0x65; // 'e'
  bytes[offset + 3] = 0x65; // 'e'
}

function zeroBoxTimestamps(bytes: Uint8Array, payloadStart: number, boxEnd: number) {
  if (payloadStart + 1 >= boxEnd) return;
  const version = bytes[payloadStart];
  if (version === 0) {
    if (payloadStart + 12 <= boxEnd) {
      bytes.fill(0, payloadStart + 4, payloadStart + 12);
    }
  } else if (version === 1) {
    if (payloadStart + 20 <= boxEnd) {
      bytes.fill(0, payloadStart + 4, payloadStart + 20);
    }
  }
}

function stripIsoBmffRange(
  view: DataView,
  bytes: Uint8Array,
  start: number,
  end: number,
  topLevel: boolean,
  seen: { ftyp: boolean; moov: boolean }
) {
  let offset = start;
  while (offset < end) {
    if (offset + 8 > end) {
      throw new Error('Truncated MP4/MOV box header');
    }

    const size32 = view.getUint32(offset, false);
    const type = readFourCC(bytes, offset + 4);
    let headerSize = 8;
    let boxSize = size32;

    if (size32 === 1) {
      if (offset + 16 > end) {
        throw new Error('Truncated extended MP4/MOV box header');
      }
      const bigSize = view.getBigUint64(offset + 8, false);
      if (bigSize > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('MP4/MOV box exceeds supported size');
      }
      headerSize = 16;
      boxSize = Number(bigSize);
    } else if (size32 === 0) {
      boxSize = end - offset;
    }

    if (boxSize < headerSize || offset + boxSize > end) {
      throw new Error(`Invalid MP4/MOV box size for "${type}"`);
    }

    const payloadStart = offset + headerSize;
    const boxEnd = offset + boxSize;

    if (topLevel) {
      if (type === 'ftyp') seen.ftyp = true;
      if (type === 'moov') seen.moov = true;
    }

    if (MP4_METADATA_BOXES.has(type)) {
      writeFreeHeader(bytes, offset + 4);
      bytes.fill(0, payloadStart, boxEnd);
    } else if (MP4_PADDING_BOXES.has(type)) {
      bytes.fill(0, payloadStart, boxEnd);
    } else if (MP4_TIMESTAMP_BOXES.has(type)) {
      zeroBoxTimestamps(bytes, payloadStart, boxEnd);
    } else if (MP4_CONTAINER_BOXES.has(type)) {
      stripIsoBmffRange(view, bytes, payloadStart, boxEnd, false, seen);
    }

    offset = boxEnd;
  }
}

function stripIsoBmff(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const seen = { ftyp: false, moov: false };
  stripIsoBmffRange(view, bytes, 0, bytes.length, true, seen);
  if (!seen.ftyp || !seen.moov) {
    throw new Error('Not a valid MP4/MOV file');
  }
  return buffer;
}

function readEbmlVint(bytes: Uint8Array, offset: number, end: number, maskMarker: boolean): { value: number; length: number; unknown: boolean } {
  if (offset >= end) throw new Error('Truncated EBML vint');
  const first = bytes[offset];
  if (first === 0) throw new Error('Invalid EBML vint');

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    length++;
    mask >>= 1;
  }
  if (length > 8 || offset + length > end) {
    throw new Error('Invalid EBML vint length');
  }

  let value = maskMarker ? first & (mask - 1) : first;
  let allOnes = maskMarker ? value === mask - 1 : false;

  for (let i = 1; i < length; i++) {
    const b = bytes[offset + i];
    if (maskMarker && b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }

  return { value, length, unknown: maskMarker && allOnes };
}

function overwriteWithEbmlVoid(bytes: Uint8Array, start: number, end: number, headerLen: number) {
  const totalLen = end - start;
  if (totalLen < 2) {
    throw new Error('EBML element too small to replace with Void');
  }

  const sizeLen = Math.min(8, Math.max(1, headerLen - 1));
  const payloadLen = totalLen - 1 - sizeLen;
  if (payloadLen < 0) {
    throw new Error('Invalid EBML Void length');
  }

  bytes[start] = 0xec; // Void ID
  let rem = payloadLen;
  for (let i = sizeLen - 1; i >= 0; i--) {
    bytes[start + 1 + i] = rem % 256;
    rem = Math.floor(rem / 256);
  }
  if (rem !== 0) {
    throw new Error('EBML Void payload overflow');
  }
  bytes[start + 1] |= 0x80 >> (sizeLen - 1);
  bytes.fill(0, start + 1 + sizeLen, end);
}

function stripEbmlInfo(bytes: Uint8Array, start: number, end: number) {
  let offset = start;
  while (offset < end) {
    const id = readEbmlVint(bytes, offset, end, false);
    const size = readEbmlVint(bytes, offset + id.length, end, true);
    if (size.unknown) break;
    const headerLen = id.length + size.length;
    const elemEnd = offset + headerLen + size.value;
    if (elemEnd > end) throw new Error('Truncated EBML Info element');

    if (EBML_INFO_STRIP_IDS.has(id.value)) {
      overwriteWithEbmlVoid(bytes, offset, elemEnd, headerLen);
    }
    offset = elemEnd;
  }
}

function stripEbml(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer);
  const end = bytes.length;
  let offset = 0;
  let seenHeader = false;
  let seenSegment = false;

  while (offset < end) {
    const id = readEbmlVint(bytes, offset, end, false);
    const size = readEbmlVint(bytes, offset + id.length, end, true);
    const headerLen = id.length + size.length;
    const dataStart = offset + headerLen;
    const elemEnd = size.unknown ? end : dataStart + size.value;
    if (elemEnd > end) throw new Error('Truncated top-level EBML element');

    if (id.value === EBML_ID_HEADER) {
      seenHeader = true;
    } else if (id.value === EBML_ID_SEGMENT) {
      seenSegment = true;
      let inner = dataStart;
      while (inner < elemEnd) {
        const cid = readEbmlVint(bytes, inner, elemEnd, false);
        const csize = readEbmlVint(bytes, inner + cid.length, elemEnd, true);
        const cheaderLen = cid.length + csize.length;
        const cdataStart = inner + cheaderLen;
        const cend = csize.unknown ? elemEnd : cdataStart + csize.value;
        if (cend > elemEnd) throw new Error('Truncated EBML Segment element');

        if (cid.value === EBML_ID_TAGS || cid.value === EBML_ID_ATTACHMENTS) {
          overwriteWithEbmlVoid(bytes, inner, cend, cheaderLen);
        } else if (cid.value === EBML_ID_INFO && !csize.unknown) {
          stripEbmlInfo(bytes, cdataStart, cend);
        }

        if (csize.unknown) break;
        inner = cend;
      }
      if (size.unknown) break;
    }

    offset = elemEnd;
  }

  if (!seenHeader || !seenSegment) {
    throw new Error('Not a valid WebM/EBML file');
  }
  return buffer;
}

export function stripVideoMetadataBytes(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12) {
    throw new Error('Video file is too small or truncated');
  }

  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return stripEbml(buffer);
  }

  const boxType = readFourCC(bytes, 4);
  if (boxType === 'ftyp' || boxType === 'moov' || boxType === 'free' || boxType === 'skip' || boxType === 'wide') {
    return stripIsoBmff(buffer);
  }

  throw new Error('Unsupported video container format');
}

export async function stripVideoMetadata(file: File): Promise<Blob> {
  const buffer = await file.arrayBuffer();
  const cleaned = stripVideoMetadataBytes(buffer);
  return new Blob([cleaned], { type: file.type || 'video/mp4' });
}
