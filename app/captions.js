// app/captions.js — import a creator-supplied transcript (WebVTT or SRT) and turn
// each timed cue into a real timed CAPTION MOMENT in the existing visual-moments
// system (app/moments.js). Captions are therefore listed in the moments list,
// rendered onto the stage canvas, persisted across preset/template switches, and
// burned into the exported video by exactly the same path as manual title/
// callout/b-roll moments — there is no separate caption pipeline. Pure, DOM-free
// parsing: no network, no automatic transcription. Classic script — exposed on
// window.PDC.captions. Loads after app/moments.js so PDC.moments is available.
(function () {
  const PDC = (window.PDC = window.PDC || {});

  // Parse one WebVTT/SRT timestamp ("hh:mm:ss.mmm" or "mm:ss.mmm"; hours and
  // milliseconds optional, comma tolerated for millis as SRT uses). -> seconds/NaN.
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

  // Strip inline caption markup (<b>, <i>, <c.classname>, <00:00:01.000> timing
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

  // Parse a WebVTT or SRT transcript into { cues: [{start, end, text}], error }.
  // Deliberately lenient so real files load: a leading UTF-8 BOM is stripped, a
  // WEBVTT header is optional (SRT and headerless cue lists parse), the header
  // may share a block with the first cue, cue settings after the end time
  // (line:85% align:center …) are ignored, and NOTE/STYLE/REGION blocks and
  // numeric/identifier lines are skipped. `error` is set only when no usable
  // timed cue can be found at all.
  function parseTranscript(input) {
    // Strip a leading UTF-8 BOM (﻿) and normalize line endings.
    const raw = String(input == null ? "" : input).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const hadHeader = /^\s*WEBVTT\b/.test(raw);
    const blocks = raw.split(/\n[ \t]*\n/);
    const cues = [];
    for (const block of blocks) {
      let lines = block.split("\n").map((l) => l.replace(/\s+$/, ""));
      if (lines.length && /^\s*WEBVTT\b/.test(lines[0])) lines = lines.slice(1);
      if (!lines.length) continue;
      const head = (lines[0] || "").trim();
      if (/^NOTE\b/.test(head) || /^STYLE\b/.test(head) || /^REGION\b/.test(head)) continue;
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
          : "That text is not a valid WebVTT/SRT caption file (no timed cues like 00:00:00.000 --> 00:00:03.000 were found).",
      };
    }
    return { cues, error: "" };
  }

  // Caption moments currently on the episode, in start order.
  function captionMoments(episode) {
    const M = PDC.moments;
    return M ? M.listMoments(episode).filter((m) => m.type === "caption") : [];
  }

  // --- Social-context spelling correction -------------------------------------
  // The social links entered during setup derive real speaker names (app/
  // episode.js). Auto-transcribed captions often mangle those names, so on
  // import we normalize close misspellings of a known speaker name back to the
  // derived spelling. Pure string work — no network, no third-party lookups.

  function levenshtein(a, b) {
    a = String(a); b = String(b);
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      prev = cur;
    }
    return prev[n];
  }

  // Is `token` a close misspelling of a known `name` (case-insensitive)? Kept
  // conservative — same first letter, similar length, and a small edit distance —
  // so ordinary caption words are never rewritten, only genuine name typos.
  function isMisspelling(token, name) {
    const t = token.toLowerCase();
    const n = name.toLowerCase();
    if (!t || n.length < 3 || t === n) return false;
    if (t.charAt(0) !== n.charAt(0)) return false;
    if (Math.abs(t.length - n.length) > 2) return false;
    const d = levenshtein(t, n);
    const maxD = n.length >= 6 ? 2 : 1;
    return d > 0 && d <= maxD;
  }

  // Preserve the leading capitalization of the token being replaced.
  function matchCase(sample, replacement) {
    if (/^[A-Z]/.test(sample)) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
    return replacement;
  }

  // Distinct speaker names derived from the episode's social links (not the
  // generic "Host"/"Guest 1" fallbacks — only names a link actually produced).
  function knownSpeakerNames(episode) {
    const E = PDC.episode;
    const P = PDC.presets;
    if (!E || !P || !P.SPEAKER_BUCKETS) return [];
    const out = [];
    P.SPEAKER_BUCKETS.forEach((b) => {
      const link = E.getSocialLink ? E.getSocialLink(episode, b) : "";
      if (!link) return;
      const name = E.speakerName(episode, b);
      if (name && !out.includes(name)) out.push(name);
    });
    return out;
  }

  // Rewrite close misspellings of any known name in one line of caption text.
  function correctNames(text, names) {
    if (!names || !names.length) return text;
    return String(text).replace(/[A-Za-z][A-Za-z'’]*/g, (token) => {
      for (const name of names) {
        if (isMisspelling(token, name)) return matchCase(token, name);
      }
      return token;
    });
  }

  // Correct caption text against the episode's social-derived speaker names.
  function correctCaptionText(episode, text) {
    return correctNames(text, knownSpeakerNames(episode));
  }

  // Import a WebVTT/SRT transcript as timed CAPTION MOMENTS on the episode.
  // Replaces any previously-imported caption moments (so re-importing is
  // idempotent) but leaves manual title/callout/image moments — and every other
  // piece of episode state (uploaded media, preset, social links) — untouched.
  // On invalid/empty input it changes NOTHING and returns a creator-readable
  // reason, so a bad file can never wipe the creator's work.
  function importCaptionMoments(episode, text) {
    const parsed = parseTranscript(text);
    if (parsed.error || !parsed.cues.length) {
      return { ok: false, count: 0, error: parsed.error || "No caption cues were found." };
    }
    const M = PDC.moments;
    if (!M) return { ok: false, count: 0, error: "Moments system unavailable." };
    // Only replace previously-imported caption moments; keep all other moments.
    captionMoments(episode).forEach((m) => M.removeMoment(episode, m.id));
    // Use social-context names (from Host/Guest links) to fix name misspellings.
    const names = knownSpeakerNames(episode);
    let count = 0;
    let corrected = 0;
    parsed.cues.forEach((c) => {
      const text = correctNames(c.text, names);
      if (text !== c.text) corrected++;
      if (M.addMoment(episode, { type: "caption", text: text, start: c.start, end: c.end })) count++;
    });
    return { ok: count > 0, count, corrected, error: count ? "" : "No usable caption cues were found." };
  }

  PDC.captions = {
    parseTimestamp,
    parseTranscript,
    captionMoments,
    importCaptionMoments,
    knownSpeakerNames,
    correctCaptionText,
    correctNames,
  };
})();
