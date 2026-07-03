// app/link-import.js — parse a "Riverside-style" episode share link into synced
// speaker track URLs (Host / Guest 1 / Guest 2). Pure, DOM-free string parsing:
// no network and no third-party API here, so it is unit-testable and reused by
// the UI, which fetches each returned track URL into the normal upload flow.
// Accepts explicit role params (?host=…&guest1=…&guest2=…, with common aliases),
// a tracks= list (JSON array or comma-separated), or — as a fallback — any track
// URLs (blob:/data:, or http(s) in the query) embedded in the link, assigned to
// Host/Guest 1/Guest 2 in order. Classic script — exposed on window.PDC.linkImport.
(function () {
  const PDC = (window.PDC = window.PDC || {});

  function speakerBuckets() {
    return (PDC.presets && PDC.presets.SPEAKER_BUCKETS) || ["host", "guest1", "guest2"];
  }

  const ALIASES = {
    host: ["host", "speaker1", "s1", "track1", "t1"],
    guest1: ["guest1", "guest", "g1", "speaker2", "s2", "track2", "t2"],
    guest2: ["guest2", "g2", "speaker3", "s3", "track3", "t3"],
  };
  const URL_RE = /^(blob:|data:|https?:\/\/)/i;

  function getParams(raw) {
    try { return new URL(raw).searchParams; } catch (e) { /* not a full URL */ }
    const q = raw.indexOf("?");
    if (q !== -1) {
      try { return new URLSearchParams(raw.slice(q + 1)); } catch (e) { /* ignore */ }
    }
    return null;
  }

  // Track URLs embedded anywhere in the link: blob:/data: are unambiguous tracks;
  // http(s) are only taken from the query/fragment so the page URL itself is never
  // mistaken for a track.
  function looseUrls(raw) {
    const out = [];
    const push = (u) => { if (u && URL_RE.test(u) && out.indexOf(u) === -1) out.push(u); };
    (raw.match(/blob:[^\s"'<>|]+/gi) || []).forEach(push);
    (raw.match(/data:[^\s"'<>|,]+,[^\s"'<>|]+/gi) || []).forEach(push);
    const qi = raw.indexOf("?");
    if (qi !== -1) {
      (raw.slice(qi).match(/https?:\/\/[^\s"'<>|&]+/gi) || []).forEach((u) => {
        try { push(decodeURIComponent(u)); } catch (e) { push(u); }
      });
    }
    return out;
  }

  // Parse a Riverside-style link. Returns { ok, tracks: [{bucket, url}], error }.
  function parseRiversideLink(link) {
    const raw = String(link == null ? "" : link).trim();
    if (!raw) return { ok: false, tracks: [], error: "Paste a Riverside-style episode link first." };

    const buckets = speakerBuckets();
    const found = {};
    const params = getParams(raw);
    if (params) {
      buckets.forEach((b) => {
        for (const key of (ALIASES[b] || [b])) {
          const val = (params.get(key) || "").trim();
          if (URL_RE.test(val)) { found[b] = val; break; }
        }
      });
      const tracksParam = params.get("tracks");
      if (tracksParam) {
        let list = [];
        try { const j = JSON.parse(tracksParam); if (Array.isArray(j)) list = j; }
        catch (e) { list = tracksParam.split(","); }
        list.map((s) => String(s).trim()).filter((u) => URL_RE.test(u)).forEach((u, i) => {
          const b = buckets[i];
          if (b && !found[b]) found[b] = u;
        });
      }
    }

    // Fallback: fill any still-empty buckets from loose track URLs — decoded
    // param values first (any key), then blob:/data:/query-http URLs in the raw
    // link. This catches URL-encoded track URLs under non-standard param names.
    if (buckets.filter((b) => found[b]).length < 2) {
      const usedUrls = buckets.map((b) => found[b]).filter(Boolean);
      const loose = [];
      const push = (u) => {
        u = String(u == null ? "" : u).trim();
        if (URL_RE.test(u) && loose.indexOf(u) === -1 && usedUrls.indexOf(u) === -1) loose.push(u);
      };
      if (params) {
        for (const entry of params.entries()) {
          if (entry[0] === "tracks") continue;
          push(entry[1]);
        }
      }
      looseUrls(raw).forEach(push);
      let li = 0;
      buckets.forEach((b) => { if (!found[b] && li < loose.length) found[b] = loose[li++]; });
    }

    const tracks = buckets.filter((b) => found[b]).map((b) => ({ bucket: b, url: found[b] }));
    if (tracks.length < 2) {
      return {
        ok: false,
        tracks: [],
        error: "That link doesn't reference synced speaker tracks (it needs at least a Host and Guest 1 track URL).",
      };
    }
    return { ok: true, tracks, error: "" };
  }

  PDC.linkImport = { parseRiversideLink };
})();
