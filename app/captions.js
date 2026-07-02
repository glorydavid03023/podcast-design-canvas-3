// app/captions.js — creator-supplied transcript captions imported from a WebVTT
// file and scheduled over the composed preview. Pure, DOM-free model: captions
// live ON THE EPISODE (not on a preset or the preview), so switching
// Split/Stack/Spotlight or applying a saved template keeps every cue attached
// and rendered over the new layout. The preview draws the active caption straight
// onto the stage canvas each frame, and because export records that same canvas,
// the captions are burned into the exported video at the same times. Only the
// creator's own WebVTT is parsed here — no auto-transcription, no network.
// Classic script — exposed on window.PDC.captions.
(function () {
  const PDC = (window.PDC = window.PDC || {});

  function ensureCaptions(episode) {
    if (!episode.captions) episode.captions = [];
    return episode.captions;
  }

  // Parse a single WebVTT timestamp ("hh:mm:ss.mmm" or "mm:ss.mmm"; hours and
  // milliseconds optional, comma tolerated for millis). Returns seconds or NaN.
  function parseTimestamp(raw) {
    const s = String(raw == null ? "" : raw).trim();
    const m = s.match(/^(?:(\d+):)?([0-5]?\d):([0-5]\d)(?:[.,](\d{1,3}))?$/);
    if (!m) return NaN;
    const h = m[1] ? Number(m[1]) : 0;
    const min = Number(m[2]);
    const sec = Number(m[3]);
    const ms = m[4] ? Number((m[4] + "00").slice(0, 3)) : 0;
    return h * 3600 + min * 60 + sec + ms / 1000;
  }

  // Strip WebVTT inline markup (<b>, <i>, <c.classname>, <00:00:01.000> timing
  // tags, &amp; entities) down to plain readable text for canvas rendering.
  function stripCueMarkup(text) {
    return String(text)
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .trim();
  }

  // Parse a WebVTT (or WebVTT-like / SRT-style) transcript into
  // { cues: [{start, end, text}], error }, sorted by start time. Deliberately
  // lenient so real-world files load: a leading UTF-8 BOM is stripped, a WEBVTT
  // header is optional (files that are just timed cues still parse), the header
  // may share a block with the first cue, cue settings after the end time
  // (line:85% align:center …) are ignored, and NOTE/STYLE/REGION blocks and cue
  // identifiers are skipped. `error` is a creator-readable reason ONLY when no
  // usable timed cue could be found at all.
  function parseVTT(input) {
    // Strip a leading UTF-8 BOM (﻿, common in exported .vtt files) and
    // normalize line endings before splitting into cue blocks.
    const raw = String(input == null ? "" : input).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const hadHeader = /^\s*WEBVTT\b/.test(raw);
    const blocks = raw.split(/\n[ \t]*\n/);
    const cues = [];
    for (const block of blocks) {
      let lines = block.split("\n").map((l) => l.replace(/\s+$/, ""));
      // Drop a WEBVTT header line if it leads this block (it may share the block
      // with the first cue when the file has no blank line after the header).
      if (lines.length && /^\s*WEBVTT\b/.test(lines[0])) lines = lines.slice(1);
      if (!lines.length) continue;
      const head = (lines[0] || "").trim();
      if (/^NOTE\b/.test(head) || /^STYLE\b/.test(head) || /^REGION\b/.test(head)) continue;
      // The timing line contains "-->"; a cue identifier may precede it.
      const timingIdx = lines.findIndex((l) => l.indexOf("-->") !== -1);
      if (timingIdx === -1) continue;
      const parts = lines[timingIdx].split("-->");
      if (parts.length < 2) continue;
      const start = parseTimestamp(parts[0]);
      const end = parseTimestamp((parts[1].trim().split(/[ \t]+/)[0]) || "");
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const text = stripCueMarkup(lines.slice(timingIdx + 1).join("\n"));
      if (!text) continue;
      cues.push({ start, end, text });
    }
    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    if (!cues.length) {
      return {
        cues: [],
        error: hadHeader
          ? "No caption cues were found in that WebVTT file."
          : "That text is not a valid WebVTT/caption transcript (no timed cues like 00:00:00.000 --> 00:00:03.000 were found).",
      };
    }
    return { cues, error: "" };
  }

  // Store a validated list of cues on the episode; returns the stored count.
  function setCaptions(episode, cues) {
    const list = Array.isArray(cues) ? cues : [];
    const clean = [];
    list.forEach((c) => {
      const start = Number(c && c.start);
      const end = Number(c && c.end);
      const text = String(c && c.text == null ? "" : c.text).trim();
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) {
        clean.push({ start, end, text });
      }
    });
    clean.sort((a, b) => a.start - b.start || a.end - b.end);
    episode.captions = clean;
    return clean.length;
  }

  // Parse a WebVTT document and attach its cues to the episode in one step.
  // Returns { ok, count, error } so the UI can report success or the reason.
  function importVTT(episode, text) {
    const parsed = parseVTT(text);
    if (parsed.error) return { ok: false, count: 0, error: parsed.error };
    if (!parsed.cues.length) return { ok: false, count: 0, error: "No caption cues were found in that WebVTT file." };
    const count = setCaptions(episode, parsed.cues);
    return { ok: count > 0, count, error: count ? "" : "No usable caption cues were found in that WebVTT file." };
  }

  function clearCaptions(episode) {
    episode.captions = [];
    return episode;
  }

  function hasCaptions(episode) {
    return ensureCaptions(episode).length > 0;
  }

  function listCaptions(episode) {
    return ensureCaptions(episode).slice();
  }

  // The caption text visible at time t (seconds): start inclusive, end exclusive,
  // matching the timed-moment semantics. Overlapping cues are joined by newline.
  function activeCaption(episode, tSeconds) {
    const t = Number(tSeconds);
    if (!Number.isFinite(t)) return "";
    const active = ensureCaptions(episode).filter((c) => t >= c.start && t < c.end);
    if (!active.length) return "";
    return active.map((c) => c.text).join("\n");
  }

  PDC.captions = {
    parseTimestamp,
    parseVTT,
    setCaptions,
    importVTT,
    clearCaptions,
    hasCaptions,
    listCaptions,
    activeCaption,
  };
})();
