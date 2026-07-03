// tests/link-import.test.mjs — parse a Riverside-style episode link into synced
// speaker track URLs (Host / Guest 1 / Guest 2). Pure string parsing.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPDC } from "./_load.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDC = loadPDC(root);
const L = PDC.linkImport;

const H = "blob:https://riverside.fm/host-uuid";
const G1 = "blob:https://riverside.fm/guest1-uuid";
const G2 = "blob:https://riverside.fm/guest2-uuid";

test("parses explicit host/guest1/guest2 params in bucket order", () => {
  const link = "https://riverside.fm/e/abc123?host=" + encodeURIComponent(H) +
    "&guest1=" + encodeURIComponent(G1) + "&guest2=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.deepEqual(r.tracks, [
    { bucket: "host", url: H },
    { bucket: "guest1", url: G1 },
    { bucket: "guest2", url: G2 },
  ]);
});

test("accepts two tracks (Host + Guest 1) as the minimum", () => {
  const link = "https://riverside.fm/e/x?host=" + encodeURIComponent(H) + "&guest1=" + encodeURIComponent(G1);
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.equal(r.tracks.length, 2);
  assert.deepEqual(r.tracks.map((t) => t.bucket), ["host", "guest1"]);
});

test("accepts common aliases (guest, g2) for the guest buckets", () => {
  const link = "https://riverside.fm/e/x?host=" + encodeURIComponent(H) +
    "&guest=" + encodeURIComponent(G1) + "&g2=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => t.bucket), ["host", "guest1", "guest2"]);
});

test("accepts a tracks= list (comma-separated) assigned in order", () => {
  const link = "https://riverside.fm/share?tracks=" + encodeURIComponent([H, G1, G2].join(","));
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.deepEqual(r.tracks.map((t) => t.url), [H, G1, G2]);
});

test("accepts a tracks= JSON array", () => {
  const link = "https://riverside.fm/share?tracks=" + encodeURIComponent(JSON.stringify([H, G1]));
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => t.url), [H, G1]);
});

test("falls back to loose embedded blob URLs, ignoring the page URL", () => {
  // No role params — just the three track URLs embedded in the query.
  const link = "https://riverside.fm/e/x?a=" + encodeURIComponent(H) + "&b=" + encodeURIComponent(G1) + "&c=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.deepEqual(r.tracks.map((t) => t.url), [H, G1, G2]);
  // The riverside.fm page URL itself must not be treated as a track.
  assert.ok(!r.tracks.some((t) => t.url.indexOf("riverside.fm/e/x") !== -1));
});

test("unsupported link (no track URLs) fails with a readable reason", () => {
  const r = L.parseRiversideLink("https://riverside.fm/somepage");
  assert.equal(r.ok, false);
  assert.equal(r.tracks.length, 0);
  assert.match(r.error, /track/i);
});

test("empty / single-track links fail (need at least two speakers)", () => {
  assert.equal(L.parseRiversideLink("").ok, false);
  assert.equal(L.parseRiversideLink("   ").ok, false);
  const one = L.parseRiversideLink("https://riverside.fm/e/x?host=" + encodeURIComponent(H));
  assert.equal(one.ok, false, "a single track is below the two-speaker minimum");
});

test("non-URL role values are ignored (not treated as tracks)", () => {
  const link = "https://riverside.fm/e/x?host=not-a-url&guest1=" + encodeURIComponent(G1) + "&guest2=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  // host value is junk, so only guest1+guest2 are real tracks -> still >= 2.
  assert.equal(r.ok, true);
  assert.ok(!r.tracks.some((t) => t.url === "not-a-url"));
  assert.ok(r.tracks.some((t) => t.url === G1) && r.tracks.some((t) => t.url === G2));
});
