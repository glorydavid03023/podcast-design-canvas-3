// app/link-import.js — parse a "Riverside-style" episode share link into synced
// speaker track URLs (Host / Guest 1 / Guest 2). Pure, DOM-free string parsing:
// NO network and no third-party API here.
//
// Per active step #178 the tracks must be "locally parseable encoded track URLs"
// (private/cloud fetching is explicitly deferred), so the intended, offline-safe
// form is a link that embeds each speaker track as a self-contained data: URL.
// blob: URLs also load offline. Remote http(s)/file: URLs are accepted by the
// parser but flagged remote — the UI reports a clear error instead of hanging
// when such a link cannot be loaded without network access.
//
// Accepts, in the query OR the #fragment: explicit role params
// (host / guest1 / guest2, with aliases), a tracks= / pdc-tracks= list (a JSON
// array of URL strings, a JSON array of {bucket,url}, a JSON {host,guest1,guest2}
// object, or a comma-separated list), or — as a fallback — any embedded data:/
// blob: track URLs, assigned to the buckets in order. Classic script — exposed on
// window.PDC.linkImport.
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
  const URL_RE = /^(data:|blob:|https?:\/\/|file:\/\/)/i;
  const LOCAL_RE = /^(data:|blob:)/i; // loadable with no network

  function isUrl(v) { return typeof v === "string" && URL_RE.test(v.trim()); }

  // URLSearchParams for the query part and, separately, the #fragment part.
  function paramSets(raw) {
    const sets = [];
    try { sets.push(new URL(raw).searchParams); } catch (e) { /* not a full URL */ }
    const q = raw.indexOf("?");
    const h = raw.indexOf("#");
    if (!sets.length && q !== -1) {
      const end = h > q ? h : raw.length;
      try { sets.push(new URLSearchParams(raw.slice(q + 1, end))); } catch (e) { /* ignore */ }
    }
    if (h !== -1) {
      try { sets.push(new URLSearchParams(raw.slice(h + 1))); } catch (e) { /* ignore */ }
    }
    return sets;
  }

  function assignInOrder(urls, found, buckets) {
    urls.filter(isUrl).map((u) => u.trim()).forEach((u) => {
      const b = buckets.find((x) => !found[x]);
      if (b) found[b] = u;
    });
  }

  // Interpret a tracks= / pdc-tracks= value (JSON array of strings, JSON array of
  // {bucket,url}, JSON object of role->url, or comma-separated URLs).
  function readTracksValue(val, found, buckets) {
    let parsed = null;
    try { parsed = JSON.parse(val); } catch (e) { /* not JSON */ }
    if (parsed && !Array.isArray(parsed) && typeof parsed === "object") {
      buckets.forEach((b) => {
        for (const key of (ALIASES[b] || [b])) {
          if (isUrl(parsed[key]) && !found[b]) { found[b] = parsed[key].trim(); break; }
        }
      });
      return;
    }
    const list = Array.isArray(parsed) ? parsed : String(val).split(",");
    const loose = [];
    list.forEach((item) => {
      if (isUrl(item)) loose.push(item.trim());
      else if (item && typeof item === "object") {
        const u = (item.url || item.src || "").trim();
        if (!isUrl(u)) return;
        if (item.bucket && buckets.indexOf(item.bucket) !== -1 && !found[item.bucket]) found[item.bucket] = u;
        else loose.push(u);
      }
    });
    assignInOrder(loose, found, buckets);
  }

  function collectFromParams(params, found, buckets) {
    if (!params) return;
    buckets.forEach((b) => {
      if (found[b]) return;
      for (const key of (ALIASES[b] || [b])) {
        const val = (params.get(key) || "").trim();
        if (isUrl(val)) { found[b] = val; break; }
      }
    });
    const tracksVal = params.get("tracks") || params.get("pdc-tracks") || params.get("pdcTracks");
    if (tracksVal) readTracksValue(tracksVal, found, buckets);
  }

  // Loose fallback: decoded param values (any key), then embedded data:/blob: URLs.
  function looseFill(raw, params, found, buckets) {
    const used = buckets.map((b) => found[b]).filter(Boolean);
    const loose = [];
    const push = (u) => {
      u = String(u == null ? "" : u).trim();
      if (isUrl(u) && loose.indexOf(u) === -1 && used.indexOf(u) === -1) loose.push(u);
    };
    params.forEach((set) => { if (set) for (const e of set.entries()) { if (e[0] !== "tracks" && e[0] !== "pdc-tracks") push(e[1]); } });
    (raw.match(/data:[^\s"'<>|,]+,[A-Za-z0-9+/=_-]+/gi) || []).forEach(push);
    (raw.match(/blob:[^\s"'<>|]+/gi) || []).forEach(push);
    assignInOrder(loose, found, buckets);
  }

  // -> { ok, tracks: [{bucket, url, local}], remote, error }
  function parseRiversideLink(link) {
    const raw = String(link == null ? "" : link).trim();
    if (!raw) return { ok: false, tracks: [], remote: false, error: "Paste a Riverside-style episode link first." };

    const buckets = speakerBuckets();
    const found = {};
    const params = paramSets(raw);
    params.forEach((set) => collectFromParams(set, found, buckets));
    if (buckets.filter((b) => found[b]).length < 2) looseFill(raw, params, found, buckets);

    const tracks = buckets.filter((b) => found[b]).map((b) => ({ bucket: b, url: found[b], local: LOCAL_RE.test(found[b]) }));
    if (tracks.length < 2) {
      return {
        ok: false,
        tracks: [],
        remote: false,
        error: "That link doesn't contain synced speaker tracks. Paste a Riverside-style link whose Host and Guest tracks are embedded as data: URLs.",
      };
    }
    const remote = tracks.some((t) => !t.local);
    return { ok: true, tracks, remote, error: "" };
  }

  PDC.linkImport = { parseRiversideLink };
})();
