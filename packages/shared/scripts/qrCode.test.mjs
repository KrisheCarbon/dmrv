import assert from "node:assert/strict";
import {
  escapeIlikeExact,
  normalizeSampleQrCode,
  qrLookupValues,
  sampleQrCodesMatch,
} from "../src/qrCode.ts";

assert.equal(normalizeSampleQrCode("  KS-SAMPLE-001  "), "KS-SAMPLE-001");
assert.equal(normalizeSampleQrCode("BAG_001"), "BAG_001");
assert.equal(
  normalizeSampleQrCode("https://example.com/bags/KS-SAMPLE-001"),
  "KS-SAMPLE-001",
);
assert.equal(
  normalizeSampleQrCode("https://example.com/scan?id=KS-SAMPLE-001&x=1"),
  "KS-SAMPLE-001",
);
assert.equal(normalizeSampleQrCode('{"id":"KS-SAMPLE-001"}'), "KS-SAMPLE-001");
assert.equal(normalizeSampleQrCode("ID: KS-SAMPLE-001"), "KS-SAMPLE-001");
assert.equal(normalizeSampleQrCode(`https://example.com/${"B".repeat(220)}`), null);

assert.equal(sampleQrCodesMatch("KS-SAMPLE-001", "https://labels.example/KS-SAMPLE-001"), true);
assert.equal(sampleQrCodesMatch("BAG_001", "bag_001"), true);
assert.equal(sampleQrCodesMatch("BAG_001", "BAG_002"), false);

assert.equal(escapeIlikeExact("BAG_001"), "BAG\\_001");
assert.deepEqual(qrLookupValues("https://example.com/bags/KS-SAMPLE-001"), [
  "KS-SAMPLE-001",
  "https://example.com/bags/KS-SAMPLE-001",
]);

console.log("qrCode tests passed");
