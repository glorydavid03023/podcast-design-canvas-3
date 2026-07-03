// tests/link-import.test.mjs — parse a Riverside-style episode link into synced
// speaker track URLs (Host / Guest 1 / Guest 2). Pure string parsing; the tracks
// are meant to be self-contained data: URLs so import stays offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPDC } from "./_load.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDC = loadPDC(root);
const L = PDC.linkImport;

// Tiny self-contained data: URLs standing in for encoded WebM tracks.
const H = "data:video/webm;base64,AAAAhost";
const G1 = "data:video/webm;base64,AAAAguest1";
const G2 = "data:video/webm;base64,AAAAguest2";

test("parses a #pdc-tracks fragment JSON array of {bucket,url}", () => {
  const link = "https://riverside.fm/e/abc#pdc-tracks=" +
    encodeURIComponent(JSON.stringify([
      { bucket: "host", url: H }, { bucket: "guest1", url: G1 }, { bucket: "guest2", url: G2 },
    ]));
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.equal(r.remote, false, "data: tracks are local/offline");
  assert.deepEqual(r.tracks.map((t) => [t.bucket, t.url]), [["host", H], ["guest1", G1], ["guest2", G2]]);
  assert.ok(r.tracks.every((t) => t.local === true));
});

test("parses a tracks= JSON array of plain URL strings (in order)", () => {
  const link = "https://riverside.fm/e/x#pdc-tracks=" + encodeURIComponent(JSON.stringify([H, G1, G2]));
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => t.bucket), ["host", "guest1", "guest2"]);
  assert.deepEqual(r.tracks.map((t) => t.url), [H, G1, G2]);
});

test("parses a tracks= JSON object of role->url", () => {
  const link = "https://riverside.fm/e/x?tracks=" + encodeURIComponent(JSON.stringify({ host: H, guest1: G1 }));
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => [t.bucket, t.url]), [["host", H], ["guest1", G1]]);
});

test("parses explicit host/guest1/guest2 data: params in the query", () => {
  const link = "https://riverside.fm/e/x?host=" + encodeURIComponent(H) +
    "&guest1=" + encodeURIComponent(G1) + "&guest2=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => t.bucket), ["host", "guest1", "guest2"]);
});

test("accepts guest/g2 aliases for the guest buckets", () => {
  const link = "https://riverside.fm/e/x?host=" + encodeURIComponent(H) +
    "&guest=" + encodeURIComponent(G1) + "&g2=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => t.bucket), ["host", "guest1", "guest2"]);
});

test("accepts a comma-separated tracks list of comma-free (blob:) URLs", () => {
  const b1 = "blob:https://riverside.fm/one", b2 = "blob:https://riverside.fm/two";
  const link = "https://riverside.fm/e/x#tracks=" + encodeURIComponent([b1, b2].join(","));
  const r = L.parseRiversideLink(link);
  assert.deepEqual(r.tracks.map((t) => t.url), [b1, b2]);
});

test("falls back to loosely-embedded data: URLs, ignoring the page URL", () => {
  const link = "https://riverside.fm/e/x#a=" + encodeURIComponent(H) + "&b=" + encodeURIComponent(G1);
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.deepEqual(r.tracks.map((t) => t.url), [H, G1]);
  assert.ok(!r.tracks.some((t) => t.url.indexOf("riverside.fm/e/x") !== -1), "page URL is not a track");
});

test("remote http(s) tracks parse but are flagged remote (not offline-loadable)", () => {
  const link = "https://riverside.fm/e/x?host=https://riverside.fm/host.webm&guest1=https://riverside.fm/g1.webm";
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.equal(r.remote, true, "http(s) tracks are remote");
  assert.ok(r.tracks.every((t) => t.local === false));
});

test("unsupported link (no track URLs) fails with a readable, data:-oriented reason", () => {
  const r = L.parseRiversideLink("https://riverside.fm/somepage");
  assert.equal(r.ok, false);
  assert.equal(r.tracks.length, 0);
  assert.match(r.error, /data:/i);
});

test("empty and single-track links fail (need at least two speakers)", () => {
  assert.equal(L.parseRiversideLink("").ok, false);
  assert.equal(L.parseRiversideLink("   ").ok, false);
  const one = L.parseRiversideLink("https://riverside.fm/e/x?host=" + encodeURIComponent(H));
  assert.equal(one.ok, false);
});

test("non-URL role values are ignored, not treated as tracks", () => {
  const link = "https://riverside.fm/e/x?host=not-a-url&guest1=" + encodeURIComponent(G1) + "&guest2=" + encodeURIComponent(G2);
  const r = L.parseRiversideLink(link);
  assert.equal(r.ok, true);
  assert.ok(!r.tracks.some((t) => t.url === "not-a-url"));
  assert.ok(r.tracks.some((t) => t.url === G1) && r.tracks.some((t) => t.url === G2));
});
