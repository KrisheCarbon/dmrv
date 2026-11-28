import assert from "node:assert/strict";
import {
  DHASH_HEIGHT,
  DHASH_WIDTH,
  collectEvidenceSlots,
  differenceHashFromLuma,
  evidenceDhash,
  findPhotoDuplicates,
  hammingDistance,
} from "../src/photoFingerprint.ts";

const width = DHASH_WIDTH;
const height = DHASH_HEIGHT;
const luma = new Uint8Array(width * height);
for (let i = 0; i < luma.length; i += 1) luma[i] = i % 2 === 0 ? 200 : 10;
const hash = differenceHashFromLuma(luma);
assert.equal(hash.length, 16);
assert.equal(evidenceDhash(hash), hash);
assert.equal(hammingDistance(hash, hash), 0);

const flipped = new Uint8Array(luma);
flipped[0] = 0;
flipped[1] = 255;
const near = differenceHashFromLuma(flipped);
assert.ok(hammingDistance(hash, near) > 0);
assert.ok(hammingDistance(hash, near) <= 4);

const flat = differenceHashFromLuma(new Uint8Array(width * height).fill(40));
assert.ok(hammingDistance(hash, flat) > 8);

const sha = "a".repeat(64);
const slots = collectEvidenceSlots({
  feedstock_photo_metadata: { sha256: sha, dhash: hash, captured_at: "2026-11-07T10:00:00.000Z" },
  moisture_photo_metadata_1: { sha256: sha, dhash: hash },
  moisture: [{ slot: 2, photo_metadata: { sha256: "b".repeat(64), dhash: near } }],
  sample_spots: [{ spot: 1, photo_metadata: { sha256: "not-a-hash" } }],
  kiln_photo_metadata: {
    captured_at: "2026-11-07T10:00:00.000Z",
    latitude: 17.46536,
    longitude: 78.12346,
  },
});
assert.deepEqual(
  slots.map((slot) => slot.photo_key),
  ["kiln", "feedstock", "moisture_2"],
);

const sameRun = findPhotoDuplicates({
  registry: "csi",
  batchId: "run-1",
  slots: [
    { photo_key: "feedstock", sha256: sha, dhash: hash, captured_at: null },
    { photo_key: "moisture_1", sha256: sha, dhash: hash, captured_at: null },
  ],
  others: [],
});
assert.equal(sameRun.length, 2);
assert.ok(sameRun.every((match) => match.match_kind === "exact"));

const captured = "2026-11-07T10:00:00.400Z";
const place = { latitude: 17.46536, longitude: 78.12346 };
const across = findPhotoDuplicates({
  registry: "rainbow",
  batchId: "run-2",
  slots: [
    {
      photo_key: "kiln",
      sha256: "c".repeat(64),
      dhash: near,
      captured_at: captured,
      ...place,
    },
  ],
  others: [
    {
      registry: "csi",
      batch_id: "run-1",
      photo_key: "kiln",
      kontikki_id: "kiln-1",
      kontikki_code: "K-1",
      sha256: "d".repeat(64),
      dhash: hash,
      captured_at: captured,
      latitude: 17.465364,
      longitude: 78.123459,
    },
    {
      registry: "rainbow",
      batch_id: "run-hub",
      photo_key: "kiln",
      kontikki_id: "kiln-hub",
      kontikki_code: "K-HUB",
      sha256: "1".repeat(64),
      dhash: null,
      captured_at: "2026-11-07T10:00:00.900Z",
      ...place,
    },
    {
      registry: "csi",
      batch_id: "run-4",
      photo_key: "feedstock",
      kontikki_id: "kiln-4",
      kontikki_code: "K-4",
      sha256: "e".repeat(64),
      dhash: hash,
      captured_at: captured,
      latitude: 17.46536,
      longitude: 78.2,
    },
    {
      registry: "rainbow",
      batch_id: "run-8",
      photo_key: "kiln",
      kontikki_id: "kiln-8",
      kontikki_code: "K-8",
      sha256: "f".repeat(64),
      dhash: near,
      captured_at: "2026-11-07T11:00:00.000Z",
      ...place,
    },
    {
      registry: "rainbow",
      batch_id: "run-9",
      photo_key: "kiln",
      kontikki_id: "kiln-9",
      kontikki_code: "K-9",
      sha256: "c".repeat(64),
      dhash: near,
      captured_at: captured,
      ...place,
    },
  ],
});
const exact = across.find((match) => match.match_kind === "exact");
const reused = across.find((match) => match.match_kind === "near");
assert.equal(exact?.other_kontikki_code, "K-9");
assert.equal(exact?.other_registry, "rainbow");
assert.equal(reused?.other_kontikki_code, "K-1");
assert.equal(reused?.other_registry, "csi");
assert.equal(reused?.distance, null);
assert.equal(across.filter((match) => match.other_kontikki_code === "K-4").length, 0);
assert.equal(across.filter((match) => match.other_kontikki_code === "K-8").length, 0);
assert.equal(across.filter((match) => match.other_kontikki_code === "K-HUB").length, 0);

const far = findPhotoDuplicates({
  registry: "csi",
  batchId: "run-3",
  slots: [
    {
      photo_key: "sample",
      sha256: "e".repeat(64),
      dhash: flat,
      captured_at: captured,
      ...place,
    },
  ],
  others: [
    {
      registry: "csi",
      batch_id: "run-1",
      photo_key: "feedstock",
      kontikki_id: null,
      kontikki_code: "K-1",
      sha256: "f".repeat(64),
      dhash: hash,
      captured_at: "2026-11-08T10:00:00.000Z",
      ...place,
    },
  ],
});
assert.equal(far.length, 0);

const reusedCapture = findPhotoDuplicates({
  registry: "rainbow",
  batchId: "run-2",
  slots: [
    {
      photo_key: "kiln",
      sha256: null,
      dhash: null,
      captured_at: "2026-11-07T10:00:00.100Z",
      latitude: 17.465361,
      longitude: 78.123461,
    },
  ],
  others: [
    {
      registry: "csi",
      batch_id: "run-1",
      photo_key: "feedstock",
      kontikki_id: null,
      kontikki_code: "K-1",
      sha256: null,
      dhash: null,
      captured_at: "2026-11-07T10:00:00.100Z",
      latitude: 17.465364,
      longitude: 78.123459,
    },
  ],
});
assert.equal(reusedCapture.length, 1);
assert.equal(reusedCapture[0].match_kind, "near");
assert.equal(reusedCapture[0].other_kontikki_code, "K-1");

console.log("photo fingerprints ok");
