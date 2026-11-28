import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  embedEvidence,
  readEmbeddedEvidence,
  readJpegGpsDecimal,
} from "../src/evidenceBytes.ts";

const stamp = {
  capturedAt: "2026-11-07T10:12:09.000Z",
  latitude: 17.4653584,
  longitude: 78.1234567,
};

const jpeg = embedEvidence(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), stamp);
const embedded = readEmbeddedEvidence(jpeg);
assert.equal(embedded.latitude, "17.465358");
assert.equal(embedded.longitude, "78.123457");
assert.equal(embedded.capturedAt, stamp.capturedAt);
assert.equal(embedded.dateTime, "2026:11:07 10:12:09");

const gps = readJpegGpsDecimal(jpeg);
assert.ok(gps);
assert.equal(gps.latitude.toFixed(6), "17.465358");
assert.equal(gps.longitude.toFixed(6), "78.123457");

const south = embedEvidence(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), {
  capturedAt: stamp.capturedAt,
  latitude: -33.868812,
  longitude: -151.209312,
});
const southGps = readJpegGpsDecimal(south);
assert.ok(southGps);
assert.equal(southGps.latitude.toFixed(6), "-33.868812");
assert.equal(southGps.longitude.toFixed(6), "-151.209312");
assert.equal(readEmbeddedEvidence(south).iso6709, "-33.868812-151.209312/");

function box(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(payload, 8);
  return out;
}

const ftyp = box("ftyp", Uint8Array.from([
  ...new TextEncoder().encode("isom"),
  0, 0, 0, 0,
  ...new TextEncoder().encode("isom"),
]));
const stcoBody = new Uint8Array(12);
const stcoView = new DataView(stcoBody.buffer);
stcoView.setUint32(4, 1);
const stco = box("stco", stcoBody);
const moov = box("moov", stco);
const payload = new TextEncoder().encode("HELLO");
const mdat = box("mdat", payload);
const video = new Uint8Array(ftyp.length + moov.length + mdat.length);
video.set(ftyp, 0);
video.set(moov, ftyp.length);
video.set(mdat, ftyp.length + moov.length);
const payloadAt = ftyp.length + moov.length + 8;
new DataView(video.buffer).setUint32(ftyp.length + 8 + 8 + 8, payloadAt);

const stamped = embedEvidence(video, stamp);
const hello = stamped.indexOf(0x48);
assert.equal(new TextDecoder().decode(stamped.subarray(hello, hello + 5)), "HELLO");
const videoMeta = readEmbeddedEvidence(stamped);
assert.equal(videoMeta.latitude, "17.465358");
assert.equal(videoMeta.longitude, "78.123457");
assert.equal(videoMeta.iso6709, "+17.465358+078.123457/");
assert.equal(videoMeta.dateTime, "2026:11:07 10:12:09");

const stcoAt = indexOfType(stamped, "stco");
const chunkOffset = new DataView(stamped.buffer, stamped.byteOffset).getUint32(stcoAt + 16);
assert.equal(chunkOffset, hello);
assert.equal(createHash("sha256").update(stamped).digest("hex").length, 64);

assert.throws(() => embedEvidence(jpeg, { ...stamp, latitude: 0, longitude: 0 }));

function indexOfType(bytes, type) {
  const code = new TextEncoder().encode(type);
  for (let i = 0; i + 4 <= bytes.length; i++) {
    if (bytes[i] === code[0] && bytes[i + 1] === code[1] && bytes[i + 2] === code[2] && bytes[i + 3] === code[3]) {
      return i - 4;
    }
  }
  throw new Error(`missing ${type}`);
}

console.log("evidence bytes ok");
