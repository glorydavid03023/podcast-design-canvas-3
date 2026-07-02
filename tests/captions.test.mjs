// tests/captions.test.mjs — imported transcript captions model: WebVTT parsing
// (timestamp forms, identifiers, NOTE/STYLE blocks, inline markup, CRLF),
// [start, end) activation semantics, and persistence across preset/template
// switches.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPDC } from "./_load.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PDC = loadPDC(root);
const C = PDC.captions;
const E = PDC.episode;

const VTT = [
  "WEBVTT",
  "",
  "1",
  "00:00:00.000 --> 00:00:03.000",
  "Welcome to the show",
  "",
  "2",
  "00:00:04.000 --> 00:00:07.500",
  "Today we talk about <b>captions</b>",
  "",
].join("\n");

test("parseTimestamp accepts hh:mm:ss.mmm and mm:ss.mmm, rejects junk", () => {
  assert.equal(C.parseTimestamp("00:00:03.000"), 3);
  assert.equal(C.parseTimestamp("00:01:05.500"), 65.5);
  assert.equal(C.parseTimestamp("01:00:00.000"), 3600);
  assert.equal(C.parseTimestamp("02:30.250"), 150.25);
  assert.equal(C.parseTimestamp("00:07"), 7); // millis optional
  assert.ok(Number.isNaN(C.parseTimestamp("")));
  assert.ok(Number.isNaN(C.parseTimestamp("nope")));
  assert.ok(Number.isNaN(C.parseTimestamp("3")));
});

test("parseVTT reads cues, strips markup, and sorts by start", () => {
  const { cues, error } = C.parseVTT(VTT);
  assert.equal(error, "");
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], { start: 0, end: 3, text: "Welcome to the show" });
  assert.deepEqual(cues[1], { start: 4, end: 7.5, text: "Today we talk about captions" });
});

test("parseVTT ignores NOTE/STYLE blocks and cue identifiers, tolerates CRLF", () => {
  const src = "WEBVTT\r\n\r\nNOTE this is a comment\r\n\r\nintro\r\n00:00:01.000 --> 00:00:02.000\r\nHi there\r\n";
  const { cues } = C.parseVTT(src);
  assert.equal(cues.length, 1);
  assert.deepEqual(cues[0], { start: 1, end: 2, text: "Hi there" });
});

test("parseVTT leniently accepts headerless / SRT-like cues (no WEBVTT line)", () => {
  const { cues, error } = C.parseVTT("1\n00:00:01.000 --> 00:00:02.000\nHi\n");
  assert.equal(error, "");
  assert.deepEqual(cues, [{ start: 1, end: 2, text: "Hi" }]);
  // SRT-style comma millis, no header, blank-separated.
  const srt = C.parseVTT("1\n00:00:01,000 --> 00:00:03,000\nComma millis\n");
  assert.deepEqual(srt.cues, [{ start: 1, end: 3, text: "Comma millis" }]);
});

test("parseVTT accepts a cue in the same block as the WEBVTT header (no blank line)", () => {
  const { cues, error } = C.parseVTT("WEBVTT\n00:00:01.000 --> 00:00:04.000\nRight after header\n");
  assert.equal(error, "");
  assert.deepEqual(cues, [{ start: 1, end: 4, text: "Right after header" }]);
});

test("parseVTT ignores cue settings after the end timestamp", () => {
  const { cues } = C.parseVTT("WEBVTT\n\n00:00:01.000 --> 00:00:04.000 line:85% align:center\nPositioned\n");
  assert.deepEqual(cues, [{ start: 1, end: 4, text: "Positioned" }]);
});

test("parseVTT strips a leading UTF-8 BOM before the header", () => {
  const { cues, error } = C.parseVTT("﻿WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nBom cue\n");
  assert.equal(error, "");
  assert.equal(cues.length, 1);
});

test("parseVTT rejects text with no timed cues at all", () => {
  const { cues, error } = C.parseVTT("just some notes\nno timings here at all\n");
  assert.equal(cues.length, 0);
  assert.match(error, /no timed cues/i);
});

test("parseVTT drops cues with non-positive or unparseable ranges", () => {
  const src = [
    "WEBVTT",
    "",
    "00:00:05.000 --> 00:00:05.000", // zero length
    "empty",
    "",
    "00:00:09.000 --> 00:00:06.000", // end before start
    "backwards",
    "",
    "00:00:10.000 --> 00:00:12.000",
    "good",
    "",
  ].join("\n");
  const { cues } = C.parseVTT(src);
  assert.deepEqual(cues.map((c) => c.text), ["good"]);
});

test("importVTT attaches parsed cues to the episode", () => {
  const ep = E.createEpisode({});
  const result = C.importVTT(ep, VTT);
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.equal(C.hasCaptions(ep), true);
  assert.equal(C.listCaptions(ep).length, 2);
});

test("importVTT reports a reason for empty or non-WebVTT input", () => {
  const ep = E.createEpisode({});
  assert.equal(C.importVTT(ep, "WEBVTT\n").ok, false);
  assert.match(C.importVTT(ep, "WEBVTT\n").error, /no caption cues/i);
  assert.equal(C.importVTT(ep, "garbage").ok, false);
  assert.equal(C.hasCaptions(ep), false);
});

test("activeCaption is start-inclusive and end-exclusive", () => {
  const ep = E.createEpisode({});
  C.importVTT(ep, VTT);
  assert.equal(C.activeCaption(ep, 0), "Welcome to the show", "start boundary inclusive");
  assert.equal(C.activeCaption(ep, 1.5), "Welcome to the show");
  assert.equal(C.activeCaption(ep, 2.999), "Welcome to the show");
  assert.equal(C.activeCaption(ep, 3), "", "end boundary exclusive");
  assert.equal(C.activeCaption(ep, 3.5), "", "gap shows nothing");
  assert.equal(C.activeCaption(ep, 4), "Today we talk about captions", "second cue starts at 4");
  assert.equal(C.activeCaption(ep, 7.5), "", "gone at end");
  assert.equal(C.activeCaption(ep, -1), "");
  assert.equal(C.activeCaption(ep, NaN), "");
});

test("overlapping cues are joined while both are active", () => {
  const ep = E.createEpisode({});
  C.setCaptions(ep, [
    { start: 0, end: 5, text: "A" },
    { start: 3, end: 8, text: "B" },
  ]);
  assert.equal(C.activeCaption(ep, 2), "A");
  assert.equal(C.activeCaption(ep, 4), "A\nB");
  assert.equal(C.activeCaption(ep, 6), "B");
});

test("captions live on the episode and survive preset and template switches", () => {
  const ep = E.createEpisode({});
  C.importVTT(ep, VTT);
  const before = JSON.stringify(C.listCaptions(ep));
  for (const preset of ["stack", "spotlight", "split"]) {
    E.setPreset(ep, preset);
    assert.equal(JSON.stringify(C.listCaptions(ep)), before, `captions unchanged on ${preset}`);
    assert.equal(C.activeCaption(ep, 1.5), "Welcome to the show");
  }
  const tpl = PDC.templates.saveTemplate("Custom", { host: { x: 0, y: 0, w: 50, h: 100 } });
  E.setPreset(ep, tpl.id);
  assert.equal(JSON.stringify(C.listCaptions(ep)), before, "captions unchanged on a custom template");
});

test("clearCaptions empties the transcript; pre-feature episodes read as empty", () => {
  const ep = E.createEpisode({});
  C.importVTT(ep, VTT);
  C.clearCaptions(ep);
  assert.equal(C.hasCaptions(ep), false);
  assert.deepEqual(C.listCaptions(ep), []);
  delete ep.captions; // simulate a pre-feature episode object
  assert.deepEqual(C.listCaptions(ep), []);
  assert.equal(C.activeCaption(ep, 1), "");
});

test("resetEpisode clears imported captions", () => {
  const ep = E.createEpisode({});
  C.importVTT(ep, VTT);
  E.resetEpisode(ep, { title: "fresh" });
  assert.equal(C.hasCaptions(ep), false);
});
