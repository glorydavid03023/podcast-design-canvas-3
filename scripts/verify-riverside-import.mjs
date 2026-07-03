// scripts/verify-riverside-import.mjs
// Drives the shipped app in headless Chrome and proves Riverside-style link
// import into speaker setup, using LOCALLY PARSEABLE ENCODED track URLs (the form
// active step #178 requires; private/cloud fetching is deferred):
//  * generate three speaker WebM tracks (solid red/green/blue, ~4s, with audio)
//    in-browser and encode each as a self-contained data: URL,
//  * build a Riverside-style link with a #pdc-tracks=<JSON> fragment referencing
//    those three data: track URLs, paste it into the real import field, Import,
//  * confirm Host, Guest 1, and Guest 2 buckets populate with playable decoded
//    media and the composed preview renders all three tracks,
//  * switch Split / Stack / Spotlight and confirm the imported tracks stay
//    visible, then Export and load the produced file back into a <video> with
//    real dimensions and non-trivial bytes,
//  * paste an unsupported link and confirm a visible error appears while the
//    imported speaker setup and export readiness remain intact.
// All media/links are generated in-browser and imported through the product's
// own controls — no network, no committed fixtures, no verifier-only paths.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function findChrome() {
  const candidates = [process.env.CHROME_BIN, "google-chrome", "chromium", "chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].filter(Boolean);
  for (const c of candidates) if (spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0) return c;
  throw new Error("Chrome/Chromium was not found. Set CHROME_BIN to run Riverside-import verification.");
}
function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (done) return; done = true; clearTimeout(t); child.off("exit", onExit); resolve(ok); };
    const onExit = () => finish(true);
    const t = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onExit);
  });
}
async function stopChrome(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  if (await waitForExit(child, 2000)) return;
  child.kill("SIGKILL");
  await waitForExit(child, 2000);
}
async function removeDirEventually(dir) {
  for (let i = 0; i < 8; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; }
    catch (e) { if (i === 7) return; await sleep(100 * (i + 1)); }
  }
}
async function fetchJson(url, attempts = 60) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); last = new Error("HTTP " + r.status); }
    catch (e) { last = e; }
    await sleep(250);
  }
  throw last;
}
function connectWebSocket(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let id = 0;
  ws.addEventListener("message", (event) => {
    const m = JSON.parse(event.data);
    if (!m.id || !pending.has(m.id)) return;
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(JSON.stringify(m.error)));
    else resolve(m.result);
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  const send = (method, params = {}) => {
    const callId = ++id;
    ws.send(JSON.stringify({ id: callId, method, params }));
    return new Promise((resolve, reject) => pending.set(callId, { resolve, reject }));
  };
  return { ws, ready, send };
}

const browserExpression = `
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const waitFor = async (fn, label, tries) => {
    for (let i = 0; i < (tries || 300); i++) { if (fn()) return; await sleep(50); }
    throw new Error(label);
  };

  async function makeVideo(name, color, freq) {
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext("2d");
    const stream = canvas.captureStream(12);
    const ac = new AudioContext();
    const osc = ac.createOscillator(); osc.frequency.value = freq || 440;
    const d = ac.createMediaStreamDestination(); osc.connect(d); osc.start();
    const mix = new MediaStream([...stream.getVideoTracks(), ...d.stream.getAudioTracks()]);
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus") ? "video/webm;codecs=vp8,opus" : "video/webm";
    const rec = new MediaRecorder(mix, { mimeType });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start(200);
    for (let i = 0; i < 40; i++) { ctx.fillStyle = color; ctx.fillRect(0, 0, 320, 180); await sleep(100); }
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    osc.stop(); ac.close(); stream.getTracks().forEach((t) => t.stop());
    return new Blob(chunks, { type: "video/webm" });
  }
  const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  const typeInto = (input, v) => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); };

  const stage = () => document.querySelector("#stage-canvas");
  function canvasLitPct() {
    const c = stage(), ctx = c.getContext("2d");
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) { if (data[i] > 14 || data[i + 1] > 14 || data[i + 2] > 14) lit++; }
    return Math.round((lit / (data.length / 4)) * 100);
  }
  const filledBuckets = () => [...document.querySelectorAll(".bucket.filled")].map((b) => b.dataset.bucket);

  await waitFor(() => window.PDC && window.PDC.linkImport && document.querySelector("#riverside-link")
    && document.querySelector("#riverside-import") && document.querySelector("#stage-canvas") && document.querySelector("#export"),
    "shipped Riverside import + preview + export controls should exist");

  // Model check: a #pdc-tracks fragment with three data: tracks parses to three
  // buckets and is flagged offline (not remote).
  {
    const p = window.PDC.linkImport.parseRiversideLink(
      "https://riverside.fm/e/x#pdc-tracks=" + encodeURIComponent(JSON.stringify([
        { bucket: "host", url: "data:video/webm;base64,AA" },
        { bucket: "guest1", url: "data:video/webm;base64,BB" },
        { bucket: "guest2", url: "data:video/webm;base64,CC" },
      ])));
    assert(p.ok && p.tracks.length === 3 && p.remote === false, "model: three data: tracks should parse offline");
  }

  // Generate three synced speaker tracks and encode them as data: URLs.
  const blobs = await Promise.all([
    makeVideo("host.webm", "#b91c1c", 300),
    makeVideo("guest1.webm", "#10b981", 440),
    makeVideo("guest2.webm", "#2563eb", 560),
  ]);
  const dataUrls = await Promise.all(blobs.map(toDataUrl));
  assert(dataUrls.every((u) => u.indexOf("data:video/webm") === 0 && u.length > 500), "each track should encode to a real data: URL");

  // Build a Riverside-style link with the encoded tracks in a #pdc-tracks fragment.
  const link = "https://riverside.fm/e/testEpisode#pdc-tracks=" + encodeURIComponent(JSON.stringify([
    { bucket: "host", url: dataUrls[0] },
    { bucket: "guest1", url: dataUrls[1] },
    { bucket: "guest2", url: dataUrls[2] },
  ]));

  // Paste + Import through the real controls.
  typeInto(document.querySelector("#riverside-link"), link);
  document.querySelector("#riverside-import").click();

  await waitFor(() => document.querySelectorAll("video[data-speaker]").length === 3, "three speaker tracks should load from the link", 500);
  await waitFor(() => filledBuckets().length === 3, "Host, Guest 1, and Guest 2 buckets should populate", 300);
  assert(/imported/i.test(document.querySelector("#riverside-status").textContent || ""), "import status should confirm the import");
  assert(document.querySelector("#riverside-error").hidden, "no error should be shown for a valid encoded link");
  assert(filledBuckets().sort().join(",") === "guest1,guest2,host", "all three speaker buckets should be filled");

  const vids = [...document.querySelectorAll("video[data-speaker]")];
  document.querySelector("#play") && document.querySelector("#play").click();
  await sleep(150);
  document.querySelector("#play") && document.querySelector("#play").click();
  let decodeState = "";
  try {
    await waitFor(() => vids.every((v) => v.videoWidth > 0 && v.readyState >= 2), "decode", 500);
  } catch (e) {
    decodeState = vids.map((v) => v.dataset.speaker + ":rs=" + v.readyState + ",w=" + v.videoWidth).join(" | ");
    throw new Error("imported tracks should decode as playable media — " + decodeState);
  }

  // The composed preview should render the three imported tracks.
  document.querySelector('[data-preset="stack"]').click();
  await waitFor(() => stage().dataset.preset === "stack" && stage().dataset.speakers === "3", "preview should compose three imported tracks");
  await waitFor(() => canvasLitPct() >= 10, "composed preview should show nonblank pixels from the imported tracks");

  // Imported tracks stay visible across preset switches.
  for (const presetId of ["split", "spotlight", "stack"]) {
    document.querySelector('[data-preset="' + presetId + '"]').click();
    await waitFor(() => stage().dataset.preset === presetId, presetId + " preset should apply");
    assert(document.querySelectorAll("video[data-speaker]").length === 3, presetId + ": three imported tracks should remain loaded");
    await waitFor(() => canvasLitPct() >= 10, presetId + ": imported tracks should still render");
  }

  // Export the imported episode -> playable file with real dimensions + bytes.
  await waitFor(() => !document.querySelector("#export").disabled, "export should be enabled after import");
  document.querySelector("#export").click();
  await waitFor(() => document.querySelector("#export-download") && document.querySelector("#export-playback"), "export should produce a downloadable result", 800);
  assert(!/failed/i.test(document.querySelector("#export-result").textContent || ""), "export must not report failure");
  const href = document.querySelector("#export-download").getAttribute("href");
  assert(href && href.indexOf("blob:") === 0, "export download should be a real blob URL");
  const blob = await (await fetch(href)).blob();
  assert(blob.size > 4096, "exported file should carry real bytes, got " + blob.size);
  const ev = document.createElement("video");
  ev.muted = true; ev.src = URL.createObjectURL(blob);
  await new Promise((r) => { ev.onloadedmetadata = r; ev.onerror = r; setTimeout(r, 5000); });
  assert(ev.videoWidth > 0 && ev.videoHeight > 0, "exported file should be a playable video with real dimensions");

  // Unsupported link: a visible error, and the imported setup must remain intact.
  const presetBefore = stage().dataset.preset;
  typeInto(document.querySelector("#riverside-link"), "https://riverside.fm/private/no-tracks-here");
  document.querySelector("#riverside-import").click();
  await waitFor(() => !document.querySelector("#riverside-error").hidden && document.querySelector("#riverside-error").textContent.trim(), "an unsupported link should show a visible error", 100);
  assert(document.querySelectorAll("video[data-speaker]").length === 3, "unsupported link must not drop the imported tracks");
  assert(filledBuckets().length === 3, "unsupported link must not clear the populated buckets");
  assert(stage().dataset.preset === presetBefore, "unsupported link must not change the selected preset");
  assert(!document.querySelector("#export").disabled, "export readiness must remain after an unsupported link");

  return {
    importedBuckets: filledBuckets().sort(),
    importStatus: document.querySelector("#riverside-status").textContent,
    trackDataUrlBytes: dataUrls.map((u) => u.length),
    exportBytes: blob.size,
    exportDimensions: ev.videoWidth + "x" + ev.videoHeight,
    errorAfterBadLink: document.querySelector("#riverside-error").textContent,
  };
})()
`;

async function main() {
  const chrome = findChrome();
  const port = await getFreePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "pdc-riverside-"));
  const entryUrl = pathToFileURL(path.join(root, "index.html")).href;
  const child = spawn(chrome, [
    "--headless=new", "--no-sandbox", "--disable-gpu",
    "--autoplay-policy=no-user-gesture-required", "--allow-file-access-from-files",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, entryUrl,
  ]);
  try {
    const targets = await fetchJson(`http://127.0.0.1:${port}/json`);
    const page = targets.find((t) => t.type === "page");
    if (!page) throw new Error("Chrome did not expose a page target");
    const { ws, ready, send } = connectWebSocket(page.webSocketDebuggerUrl);
    await ready;
    await send("Runtime.enable");
    const result = await send("Runtime.evaluate", { expression: browserExpression, awaitPromise: true, returnByValue: true, timeout: 90000 });
    ws.close();
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    console.log("verify-riverside-import: OK — a Riverside-style link with data:-encoded tracks populates Host/Guest1/Guest2 with playable media that previews across presets and exports; unsupported links error without wiping setup");
    console.log(JSON.stringify(result.result.value, null, 2));
  } finally {
    await stopChrome(child);
    await removeDirEventually(profileDir);
  }
}

main().catch((e) => { console.error(`verify-riverside-import: ${e.message}`); process.exit(1); });
