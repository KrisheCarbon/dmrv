/**
 * Writes the capture time and GPS into a JPEG or MP4, in the file itself.
 * Photos get EXIF GPS plus an XMP/description record in decimal degrees.
 * Videos get a QuickTime location atom and the same decimal record.
 * The SHA-256 is computed by the caller over the bytes this returns.
 */

export type EvidenceStampInput = {
  capturedAt: string;
  latitude: number;
  longitude: number;
};

export type EmbeddedEvidence = {
  latitude: string;
  longitude: string;
  /** EXIF DateTimeOriginal, matching the watermark clock. `YYYY:MM:DD HH:MM:SS`. */
  dateTime: string;
  capturedAt: string;
  /** ISO 6709, six decimal places. `+17.465358+078.123456/` */
  iso6709: string;
  /** `latitude=17.465358;longitude=78.123456;captured_at=...` */
  summary: string;
};

const ASCII = 2;
const LONG = 4;
const RATIONAL = 5;
const UNDEFINED = 7;
const BYTE = 1;

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "udta"]);

export function describeEvidence(input: EvidenceStampInput): EmbeddedEvidence {
  if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) {
    throw new Error("Evidence file needs a GPS fix.");
  }
  if (input.latitude === 0 && input.longitude === 0) {
    throw new Error("Evidence file needs a GPS fix.");
  }
  const when = new Date(input.capturedAt);
  if (Number.isNaN(when.getTime())) {
    throw new Error("Evidence timestamp is invalid.");
  }

  const latitude = input.latitude.toFixed(6);
  const longitude = input.longitude.toFixed(6);
  const dateTime = formatExifDateTime(when);
  const capturedAt = input.capturedAt;
  const iso6709 = formatIso6709(Number(latitude), Number(longitude));
  return {
    latitude,
    longitude,
    dateTime,
    capturedAt,
    iso6709,
    summary: `latitude=${latitude};longitude=${longitude};iso6709=${iso6709};captured_at=${capturedAt};`,
  };
}

export function embedEvidence(bytes: Uint8Array, input: EvidenceStampInput): Uint8Array {
  if (isJpeg(bytes)) return embedJpegEvidence(bytes, input);
  if (isMp4(bytes)) return embedMp4Evidence(bytes, input);
  throw new Error("Evidence file is not a JPEG or a video.");
}

export function embedJpegEvidence(bytes: Uint8Array, input: EvidenceStampInput): Uint8Array {
  if (!isJpeg(bytes)) throw new Error("Evidence photo is not a JPEG.");
  const described = describeEvidence(input);
  const exif = app1(concat([ascii("Exif\0\0"), buildTiff(described)]));
  const xmp = app1(concat([ascii("http://ns.adobe.com/xap/1.0/\0"), ascii(xmpPacket(described))]));
  return concat([bytes.subarray(0, 2), exif, xmp, bytes.subarray(2)]);
}

export function embedMp4Evidence(bytes: Uint8Array, input: EvidenceStampInput): Uint8Array {
  if (!isMp4(bytes)) throw new Error("Evidence video is not an MP4.");
  const described = describeEvidence(input);
  const udta = box("udta", concat([
    userDataText(bytesOf([0xa9, 0x78, 0x79, 0x7a]), described.iso6709),
    userDataText(bytesOf([0xa9, 0x64, 0x61, 0x79]), described.dateTime),
    box("kcmt", ascii(described.summary)),
  ]));
  return insertMoovChild(bytes, udta);
}

/** Reads the decimal GPS and time written by `embedEvidence`. */
export function readEmbeddedEvidence(bytes: Uint8Array): {
  latitude: string | null;
  longitude: string | null;
  capturedAt: string | null;
  dateTime: string | null;
  iso6709: string | null;
} {
  const text = latin1(bytes);
  const summary = text.match(
    /latitude=(-?\d+\.\d{6});longitude=(-?\d+\.\d{6});(?:iso6709=[^;]+;)?captured_at=([^;]+)/,
  );
  const iso = text.match(/[+-]\d{2}\.\d{6}[+-]\d{3}\.\d{6}\//);
  const dateTime = text.match(/\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}/);
  return {
    latitude: summary?.[1] ?? null,
    longitude: summary?.[2] ?? null,
    capturedAt: summary?.[3] ?? null,
    dateTime: dateTime?.[0] ?? null,
    iso6709: iso?.[0] ?? null,
  };
}

/** Converts the EXIF GPS rationals back to decimal degrees. */
export function readJpegGpsDecimal(bytes: Uint8Array): { latitude: number; longitude: number } | null {
  const header = ascii("Exif\0\0");
  const at = indexOfBytes(bytes, header);
  if (at < 0) return null;
  const tiff = at + header.length;
  if (bytes[tiff] !== 0x49 || bytes[tiff + 1] !== 0x49) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ifd0 = tiff + view.getUint32(tiff + 4, true);
  const gpsPtr = findLong(view, ifd0, 0x8825);
  if (gpsPtr == null) return null;
  const gps = tiff + gpsPtr;
  const latRef = readAscii(bytes, view, tiff, gps, 0x0001);
  const lngRef = readAscii(bytes, view, tiff, gps, 0x0003);
  const lat = readRationals(view, tiff, gps, 0x0002);
  const lng = readRationals(view, tiff, gps, 0x0004);
  if (!lat || !lng || !latRef || !lngRef) return null;
  const latitude = dmsToDecimal(lat) * (latRef.startsWith("S") ? -1 : 1);
  const longitude = dmsToDecimal(lng) * (lngRef.startsWith("W") ? -1 : 1);
  return { latitude, longitude };
}

function formatExifDateTime(when: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${when.getUTCFullYear()}:${pad(when.getUTCMonth() + 1)}:${pad(when.getUTCDate())} ${pad(when.getUTCHours())}:${pad(when.getUTCMinutes())}:${pad(when.getUTCSeconds())}`;
}

function formatIso6709(latitude: number, longitude: number): string {
  const lat = Math.abs(latitude).toFixed(6).padStart(9, "0");
  const lng = Math.abs(longitude).toFixed(6).padStart(10, "0");
  return `${latitude < 0 ? "-" : "+"}${lat}${longitude < 0 ? "-" : "+"}${lng}/`;
}

function xmpPacket(described: EmbeddedEvidence): string {
  return (
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:krishe="https://krishecarbon.com/ns/evidence/1.0/"' +
    ` krishe:latitude="${described.latitude}" krishe:longitude="${described.longitude}"` +
    ` krishe:capturedAt="${xmlAttr(described.capturedAt)}" krishe:dateTime="${described.dateTime}"/>` +
    "</rdf:RDF></x:xmpmeta><?xpacket end=\"w\"?>"
  );
}

function xmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function buildTiff(described: EmbeddedEvidence): Uint8Array {
  const latitude = Number(described.latitude);
  const longitude = Number(described.longitude);
  const when = exifDate(described.dateTime);
  const description = ascii(`${described.summary}\0`);
  const dateTime = ascii(`${described.dateTime}\0`);
  const gpsDate = ascii(
    `${described.dateTime.slice(0, 4)}:${described.dateTime.slice(5, 7)}:${described.dateTime.slice(8, 10)}\0`,
  );
  const comment = concat([ascii("ASCII\0\0\0"), ascii(described.summary)]);

  const w = new Buf();
  w.u8(0x49);
  w.u8(0x49);
  w.u16(42);
  const ifd0PointerAt = w.reserve(4);

  const ifd0At = w.length;
  w.setU32(ifd0PointerAt, ifd0At);
  const ifd0 = [
    entry(0x010e, ASCII, description),
    entry(0x0132, ASCII, dateTime),
    pointer(0x8769),
    pointer(0x8825),
  ];
  const ifd0Entries = writeIfd(w, ifd0);
  placeData(w, ifd0, ifd0Entries);

  const exifAt = w.length;
  setPointer(w, ifd0Entries, 0x8769, exifAt);
  const exif = [
    entry(0x9003, ASCII, dateTime),
    entry(0x9004, ASCII, dateTime),
    entry(0x9286, UNDEFINED, comment),
  ];
  const exifEntries = writeIfd(w, exif);
  placeData(w, exif, exifEntries);

  const gpsAt = w.length;
  setPointer(w, ifd0Entries, 0x8825, gpsAt);
  const gps = [
    entry(0x0000, BYTE, bytesOf([2, 2, 0, 0])),
    entry(0x0001, ASCII, ascii(latitude >= 0 ? "N\0" : "S\0")),
    entry(0x0002, RATIONAL, rational(toDms(Math.abs(latitude)))),
    entry(0x0003, ASCII, ascii(longitude >= 0 ? "E\0" : "W\0")),
    entry(0x0004, RATIONAL, rational(toDms(Math.abs(longitude)))),
    entry(0x0007, RATIONAL, rational([
      [when.hours, 1],
      [when.minutes, 1],
      [when.seconds, 1],
    ])),
    entry(0x001d, ASCII, gpsDate),
  ];
  const gpsEntries = writeIfd(w, gps);
  placeData(w, gps, gpsEntries);
  return w.finish();
}

type IfdEntry = {
  tag: number;
  type: number;
  data: Uint8Array;
  pointer?: boolean;
};

function entry(tag: number, type: number, data: Uint8Array): IfdEntry {
  return { tag, type, data };
}

function pointer(tag: number): IfdEntry {
  return { tag, type: LONG, data: new Uint8Array(4), pointer: true };
}

function writeIfd(w: Buf, entries: IfdEntry[]): number {
  w.u16(entries.length);
  const at = w.length;
  w.reserve(entries.length * 12 + 4);
  return at;
}

function placeData(w: Buf, entries: IfdEntry[], entriesAt: number) {
  entries.forEach((item, index) => {
    const at = entriesAt + index * 12;
    w.setU16(at, item.tag);
    w.setU16(at + 2, item.type);
    w.setU32(at + 4, item.type === ASCII || item.type === UNDEFINED || item.type === BYTE
      ? item.data.length
      : item.type === RATIONAL
        ? item.data.length / 8
        : 1);
    if (item.pointer || item.data.length > 4) {
      if (!item.pointer) {
        const offset = w.length;
        w.raw(item.data);
        w.setU32(at + 8, offset);
      }
      return;
    }
    for (let i = 0; i < 4; i++) w.bytes[at + 8 + i] = i < item.data.length ? item.data[i] : 0;
  });
  w.setU32(entriesAt + entries.length * 12, 0);
}

function setPointer(w: Buf, entriesAt: number, tag: number, target: number) {
  const count = new DataView(w.bytes.buffer).getUint16(entriesAt - 2, true);
  for (let index = 0; index < count; index++) {
    const at = entriesAt + index * 12;
    if (new DataView(w.bytes.buffer).getUint16(at, true) === tag) {
      w.setU32(at + 8, target);
      return;
    }
  }
  throw new Error("EXIF pointer was not reserved.");
}

function exifDate(dateTime: string): { hours: number; minutes: number; seconds: number } {
  const match = dateTime.match(/(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) throw new Error("Evidence timestamp is invalid.");
  return { hours: Number(match[1]), minutes: Number(match[2]), seconds: Number(match[3]) };
}

function toDms(absDegrees: number): Array<[number, number]> {
  let degrees = Math.floor(absDegrees + 1e-10);
  let minutesFloat = (absDegrees - degrees) * 60;
  let minutes = Math.floor(minutesFloat + 1e-10);
  let seconds = (minutesFloat - minutes) * 60;
  let secondNumerator = Math.round(seconds * 1_000_000);
  if (secondNumerator >= 60_000_000) {
    secondNumerator = 0;
    minutes += 1;
  }
  if (minutes >= 60) {
    minutes = 0;
    degrees += 1;
  }
  return [
    [degrees, 1],
    [minutes, 1],
    [secondNumerator, 1_000_000],
  ];
}

function dmsToDecimal(parts: Array<[number, number]>): number {
  return parts[0][0] / parts[0][1] + parts[1][0] / parts[1][1] / 60 + parts[2][0] / parts[2][1] / 3600;
}

function rational(parts: Array<[number, number]>): Uint8Array {
  const out = new Uint8Array(parts.length * 8);
  const view = new DataView(out.buffer);
  parts.forEach(([numerator, denominator], index) => {
    view.setUint32(index * 8, numerator, true);
    view.setUint32(index * 8 + 4, denominator, true);
  });
  return out;
}

function findLong(view: DataView, ifd: number, tag: number): number | null {
  const count = view.getUint16(ifd, true);
  for (let index = 0; index < count; index++) {
    const at = ifd + 2 + index * 12;
    if (view.getUint16(at, true) !== tag) continue;
    return view.getUint32(at + 8, true);
  }
  return null;
}

function readAscii(
  bytes: Uint8Array,
  view: DataView,
  tiff: number,
  ifd: number,
  tag: number,
): string | null {
  const count = view.getUint16(ifd, true);
  for (let index = 0; index < count; index++) {
    const at = ifd + 2 + index * 12;
    if (view.getUint16(at, true) !== tag) continue;
    const length = view.getUint32(at + 4, true);
    const valueAt = length <= 4 ? at + 8 : tiff + view.getUint32(at + 8, true);
    let text = "";
    for (let i = 0; i < length && valueAt + i < bytes.length; i++) {
      const code = bytes[valueAt + i];
      if (code === 0) break;
      text += String.fromCharCode(code);
    }
    return text;
  }
  return null;
}

function readRationals(
  view: DataView,
  tiff: number,
  ifd: number,
  tag: number,
): Array<[number, number]> | null {
  const count = view.getUint16(ifd, true);
  for (let index = 0; index < count; index++) {
    const at = ifd + 2 + index * 12;
    if (view.getUint16(at, true) !== tag) continue;
    const n = view.getUint32(at + 4, true);
    const offset = tiff + view.getUint32(at + 8, true);
    const parts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      parts.push([
        view.getUint32(offset + i * 8, true),
        view.getUint32(offset + i * 8 + 4, true),
      ]);
    }
    return parts;
  }
  return null;
}

function insertMoovChild(file: Uint8Array, child: Uint8Array): Uint8Array {
  const boxes = readBoxes(file, 0, file.length);
  const moov = boxes.find((item) => item.type === "moov");
  if (!moov) throw new Error("Evidence video has no metadata section.");
  if (moov.header !== 8) throw new Error("Evidence video metadata is too large to update.");

  const children = readBoxes(file, moov.start + moov.header, moov.start + moov.size)
    .filter((item) => item.type !== "udta");
  const payloadParts = children.map((item) => file.subarray(item.start, item.start + item.size));
  payloadParts.push(child);
  const payload = concat(payloadParts);
  const nextMoov = box("moov", payload);
  const delta = nextMoov.length - moov.size;
  patchChunkOffsets(nextMoov, 8, moov.start + moov.size, delta);

  return concat([
    file.subarray(0, moov.start),
    nextMoov,
    file.subarray(moov.start + moov.size),
  ]);
}

function patchChunkOffsets(moov: Uint8Array, bodyStart: number, insertionPoint: number, delta: number) {
  if (delta === 0) return;
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const walk = (start: number, end: number) => {
    for (const child of readBoxes(moov, start, end)) {
      const body = child.start + child.header;
      if (child.type === "stco") {
        const count = view.getUint32(body + 4, false);
        for (let index = 0; index < count; index++) {
          const at = body + 8 + index * 4;
          const offset = view.getUint32(at, false);
          if (offset >= insertionPoint) view.setUint32(at, offset + delta, false);
        }
      } else if (child.type === "co64") {
        const count = view.getUint32(body + 4, false);
        for (let index = 0; index < count; index++) {
          const at = body + 8 + index * 8;
          const high = view.getUint32(at, false);
          const low = view.getUint32(at + 4, false);
          const offset = high * 2 ** 32 + low;
          if (offset >= insertionPoint) {
            const next = offset + delta;
            view.setUint32(at, Math.floor(next / 2 ** 32), false);
            view.setUint32(at + 4, next >>> 0, false);
          }
        }
      } else if (CONTAINERS.has(child.type)) {
        walk(body, child.start + child.size);
      }
    }
  };
  walk(bodyStart, moov.length);
}

type Mp4Box = { type: string; start: number; size: number; header: number };

function readBoxes(data: Uint8Array, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let offset = start;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  while (offset + 8 <= end) {
    let size = view.getUint32(offset, false);
    const type = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7]);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = view.getUint32(offset + 8, false) * 2 ** 32 + view.getUint32(offset + 12, false);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    boxes.push({ type, start: offset, size, header });
    offset += size;
  }
  return boxes;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isMp4(bytes: Uint8Array): boolean {
  return readBoxes(bytes, 0, Math.min(bytes.length, 64)).some((item) => item.type === "ftyp" || item.type === "moov");
}

function userDataText(type: Uint8Array, text: string): Uint8Array {
  const value = ascii(text);
  const payload = new Uint8Array(4 + value.length);
  const view = new DataView(payload.buffer);
  view.setUint16(0, value.length, false);
  view.setUint16(2, 0x15c7, false);
  payload.set(value, 4);
  return boxBytes(type, payload);
}

function box(type: string, payload: Uint8Array): Uint8Array {
  return boxBytes(ascii(type), payload);
}

function boxBytes(type: Uint8Array, payload: Uint8Array): Uint8Array {
  if (type.length !== 4) throw new Error("MP4 box type must be 4 bytes.");
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length, false);
  out.set(type, 4);
  out.set(payload, 8);
  return out;
}

function app1(payload: Uint8Array): Uint8Array {
  if (payload.length + 2 > 0xffff) throw new Error("Evidence metadata is too large.");
  const out = new Uint8Array(4 + payload.length);
  out[0] = 0xff;
  out[1] = 0xe1;
  new DataView(out.buffer).setUint16(2, payload.length + 2, false);
  out.set(payload, 4);
  return out;
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 255) throw new Error("Evidence text must be Latin-1.");
    out[i] = code;
  }
  return out;
}

function bytesOf(values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function latin1(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  return text;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let found = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        found = false;
        break;
      }
    }
    if (found) return i;
  }
  return -1;
}

class Buf {
  bytes = new Uint8Array(1024);
  length = 0;

  private grow(extra: number) {
    if (this.length + extra <= this.bytes.length) return;
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.length + extra));
    next.set(this.bytes.subarray(0, this.length));
    this.bytes = next;
  }

  reserve(size: number): number {
    this.grow(size);
    const at = this.length;
    this.length += size;
    return at;
  }

  u8(value: number) {
    this.grow(1);
    this.bytes[this.length] = value & 255;
    this.length += 1;
  }

  u16(value: number) {
    const at = this.reserve(2);
    this.setU16(at, value);
  }

  setU16(at: number, value: number) {
    new DataView(this.bytes.buffer).setUint16(at, value, true);
  }

  setU32(at: number, value: number) {
    new DataView(this.bytes.buffer).setUint32(at, value, true);
  }

  raw(data: Uint8Array) {
    this.grow(data.length);
    this.bytes.set(data, this.length);
    this.length += data.length;
  }

  finish(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }
}
