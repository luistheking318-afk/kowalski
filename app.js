// Kowalski-Web-App: spricht über ntfy.sh mit Kowalski auf deinem PC. Enthält KEINE Geheimnisse:
// der geheime Name (#k=…) kommt aus deinem Einrichtungs-Link und bleibt nur auf diesem Gerät (localStorage).
"use strict";
const NTFY = "https://ntfy.sh";
const $ = (id) => document.getElementById(id);
const BASE_RE = /^kowalski-[a-z0-9]{16,64}$/;
const VAPID_RE = /^[A-Za-z0-9_-]{60,120}$/;

let base = localStorage.getItem("k_base") || "";
let vapid = localStorage.getItem("k_vapid") || "";
let inCall = false;
let typeResolve = null;
let recog = null;

// ---------- kleine Helfer ----------
function toast(t, ms = 3500) {
  const el = $("toast"); el.textContent = t; el.classList.remove("hidden");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add("hidden"), ms);
}
function addMsg(who, text) {
  const d = document.createElement("div");
  d.className = "msg " + who; d.textContent = text;
  $("log").appendChild(d);
  while ($("log").children.length > 60) $("log").firstChild.remove();
  d.scrollIntoView({ behavior: "smooth", block: "end" });
}
function setState(t) { $("state").textContent = t || ""; }
function rid() {
  const a = new Uint32Array(1); crypto.getRandomValues(a);
  return String(100000000 + (a[0] % 899999999));
}
function setStatus(ok, text) {
  const s = $("status"); s.className = "status " + (ok === true ? "ok" : ok === false ? "bad" : "");
  s.querySelector("span").textContent = text;
}

// ---------- Einrichtung aus dem Link (#k=…&v=…) ----------
function takeSetup(str) {
  let k = "", v = "";
  const s = (str || "").trim();
  const i = s.indexOf("#");
  const h = new URLSearchParams(i >= 0 ? s.slice(i + 1) : (s.startsWith("k=") ? s : ""));
  k = h.get("k") || (BASE_RE.test(s) ? s : "");
  v = h.get("v") || "";
  if (k && BASE_RE.test(k)) { base = k; localStorage.setItem("k_base", k); }
  if (v && VAPID_RE.test(v)) { vapid = v; localStorage.setItem("k_vapid", v); }
  return !!(k && BASE_RE.test(k));
}
if (location.hash) {
  takeSetup(location.hash);
  history.replaceState(null, "", location.pathname + location.search);   // geheimen Teil aus der Adresse entfernen
}

// ---------- ntfy ----------
async function publish(text) {
  const r = await fetch(NTFY + "/" + base + "-ask", { method: "POST", body: text, cache: "no-store", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(r.status === 429 ? "Zu viele Anfragen – kurz warten." : "ntfy antwortet nicht (" + r.status + ")");
}

// Schickt „<zahl>-<text>“ und wartet auf die Antwort auf <basis>-r<zahl> (mehrteilige Antworten werden zusammengefügt).
function ask(text, timeoutMs = 90000) {
  const id = rid();
  const since = Math.floor(Date.now() / 1000) - 60;
  return new Promise((resolve, reject) => {
    const parts = [];
    let done = false, idle = null;
    const es = new EventSource(`${NTFY}/${base}-r${id}/sse?since=${since}`);
    const finish = (err) => {
      if (done) return; done = true;
      clearTimeout(timer); clearTimeout(idle); es.close();
      err ? reject(err) : resolve(parts.join(" ").trim());
    };
    const timer = setTimeout(() => finish(parts.length ? null : new Error("Keine Antwort von deinem PC. Läuft Kowalski?")), timeoutMs);
    es.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.event && m.event !== "message") return;
        parts.push(m.message || "");
        clearTimeout(idle); idle = setTimeout(() => finish(null), 1500);
      } catch (_) { /* Keepalive o. Ä. */ }
    };
    let opened = false;
    es.onopen = () => {
      if (opened) return; opened = true;
      publish(id + "-" + text).catch(finish);
    };
    es.onerror = () => { if (!opened) finish(new Error("Keine Verbindung zu ntfy.sh. Internet an?")); };
  });
}

async function ping() {
  if (!base) return false;
  setStatus(null, "prüfe …");
  try {
    const a = await ask("__ping__", 15000);
    const ok = a === "ok";
    setStatus(ok, ok ? "PC erreichbar" : "PC antwortet komisch");
    return ok;
  } catch (e) {
    setStatus(false, "PC nicht erreichbar");
    return false;
  }
}

// letzte Ansage von <basis>-say (z. B. das Briefing), nur die der letzten 10 Minuten
async function fetchAnnouncement() {
  const r = await fetch(`${NTFY}/${base}-say/json?poll=1&since=10m`, { cache: "no-store" });
  if (!r.ok) return "";
  const msgs = (await r.text()).split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
    .filter((m) => m && m.event === "message");
  if (!msgs.length) return "";
  const last = msgs[msgs.length - 1].time;
  return msgs.filter((m) => m.time >= last - 20).map((m) => m.message).join(" ");
}

// ---------- Sprache ----------
function germanVoice() {
  const vs = speechSynthesis.getVoices();
  return vs.find((v) => v.lang === "de-AT") || vs.find((v) => v.lang === "de-DE") || vs.find((v) => (v.lang || "").startsWith("de"));
}
function unlockSpeech() {   // iOS: Sprachausgabe muss einmal direkt durch einen Tipp gestartet werden
  if (!("speechSynthesis" in window) || unlockSpeech.done) return;
  const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); unlockSpeech.done = true;
}
function speak(text) {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window) || !text) return resolve();
    speechSynthesis.cancel();
    const parts = text.match(/[^.!?]+[.!?]*/g) || [text];
    let i = 0;
    const next = () => {
      if (i >= parts.length || !inCallOrSpeaking()) return resolve();
      const u = new SpeechSynthesisUtterance(parts[i++].trim());
      u.lang = "de-DE"; const v = germanVoice(); if (v) u.voice = v;
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}
let speakingOutsideCall = false;
function inCallOrSpeaking() { return inCall || speakingOutsideCall; }

function hasRecognition() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition) && !localStorage.getItem("k_no_sr"); }
function listenSpeech() {
  return new Promise((resolve, reject) => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    recog = new SR(); recog.lang = "de-DE"; recog.interimResults = false; recog.continuous = false; recog.maxAlternatives = 1;
    let got = "";
    recog.onresult = (e) => { got = Array.from(e.results).map((r) => r[0].transcript).join(" "); };
    recog.onerror = (e) => { recog = null; (e.error === "no-speech" || e.error === "aborted") ? resolve("") : reject(new Error(e.error)); };
    recog.onend = () => { recog = null; resolve(got.trim()); };
    recog.start();
  });
}
// Rückfall ohne Spracherkennung: Textfeld + Diktier-🎤 der iPhone-Tastatur
function listenTyped() {
  $("typebox").classList.remove("hidden");
  $("text").focus();
  return new Promise((resolve) => { typeResolve = resolve; });
}
async function listen() {
  if (hasRecognition()) {
    try { return await listenSpeech(); }
    catch (e) {
      // z. B. „not-allowed“ oder „service-not-allowed“ (häufig in Home-Bildschirm-Apps) → ab jetzt tippen/diktieren
      localStorage.setItem("k_no_sr", "1");
      toast("Zuhören geht hier nicht. Nutze das 🎤 deiner Tastatur.", 5000);
      setState("✍ Tippe oder diktiere deine Frage");
    }
  }
  return listenTyped();
}

// ---------- Audio OHNE iOS-Sprachfunktion: selbst aufnehmen, Sprachdatei vom PC abspielen ----------
// (Die eingebaute Spracherkennung/-ausgabe von iOS ist in Home-Bildschirm-Apps oft stumm bzw. taub.)
let player = null, actx = null, cancelRec = null, finishRec = null;
function setAudioSession(t) { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (_) { } }
function canRecord() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.AudioContext || window.webkitAudioContext))
    && !sessionStorage.getItem("k_no_rec");
}
// MUSS direkt im Tipp-Ereignis laufen: iOS gibt Ton und Mikrofon nur nach einem Tipp frei
function prepareAudio() {
  unlockSpeech();
  setAudioSession("playback");
  if (!player) { player = new Audio(); player.setAttribute("playsinline", ""); player.preload = "auto"; }
  try {
    player.src = URL.createObjectURL(encodeWav([new Float32Array(800)], 8000));
    const p = player.play(); if (p && p.catch) p.catch(() => {});
  } catch (_) { }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) {
    if (!actx) { try { actx = new AC(); } catch (_) { actx = null; } }
    if (actx && actx.state === "suspended") actx.resume().catch(() => {});
  }
}
function encodeWav(chunks, rate, outRate = 16000) {
  let len = 0; for (const c of chunks) len += c.length;
  const all = new Float32Array(len); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = rate / outRate, n = Math.max(1, Math.floor(all.length / ratio));
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, outRate, true); v.setUint32(28, outRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.min(all.length - 1, Math.floor((i + 1) * ratio));
    let s = 0, k = 0; for (let j = a; j <= b; j++) { s += all[j]; k++; }
    const x = Math.max(-1, Math.min(1, s / k));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf]);   // ohne Typ → einfache Anfrage an ntfy (kein CORS-Vorab-Check)
}
// Nimmt einen Satz auf: startet bei Sprache, endet nach ~1,3 s Pause (oder Knopf „Fertig“). null = nichts gesagt.
async function recordUtterance() {
  setAudioSession("play-and-record");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  if (actx.state === "suspended") await actx.resume();
  return new Promise((resolve) => {
    const src = actx.createMediaStreamSource(stream);
    const proc = actx.createScriptProcessor(4096, 1, 1);
    const pre = [], chunks = [], all = [], t0 = performance.now();
    let started = false, lastVoice = 0, floor = null, sum = 0, cnt = 0, done = false;
    const finish = (ok) => {
      if (done) return; done = true; cancelRec = finishRec = null;
      proc.onaudioprocess = null;
      try { src.disconnect(); proc.disconnect(); } catch (_) { }
      stream.getTracks().forEach((t) => t.stop());     // Mikro ganz aus → Ton kommt wieder laut aus dem Lautsprecher
      setAudioSession("playback");
      $("done").classList.add("hidden");
      resolve(ok && chunks.length ? encodeWav(pre.concat(chunks), actx.sampleRate) : null);
    };
    cancelRec = () => finish(false);
    // „Fertig gesprochen“: Hat die App deinen Satzanfang nicht bemerkt (zu leise), wird ALLES Aufgenommene geschickt
    finishRec = () => { if (!started) { pre.length = 0; chunks.push(...all); started = true; } finish(true); };
    $("done").classList.remove("hidden");
    proc.onaudioprocess = (e) => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
      const rms = Math.sqrt(s / d.length), now = performance.now();
      if (!started) { all.push(d); if (all.length > 400) all.shift(); }
      if (floor === null) { sum += rms; cnt++; pre.push(d); if (now - t0 > 350) floor = sum / cnt; return; }
      const thr = Math.max(0.01, floor * 2.5);
      if (rms > thr) { started = true; lastVoice = now; }
      if (!started) { pre.push(d); while (pre.length > 6) pre.shift(); if (now - t0 > 12000) finish(false); return; }
      chunks.push(d);
      if (now - lastVoice > 1300 || now - t0 > 30000) finish(true);
    };
    src.connect(proc); proc.connect(actx.destination);   // gibt nichts aus (Ausgabe bleibt still)
  });
}
async function uploadAudio(blob) {
  const r = await fetch(`${NTFY}/${base}-up?filename=frage.wav`, { method: "POST", body: blob, cache: "no-store" });
  if (!r.ok) throw new Error("Aufnahme konnte nicht verschickt werden (" + r.status + ")");
  const j = await r.json();
  if (!j.attachment || !j.attachment.url) throw new Error("ntfy hat die Aufnahme nicht angenommen");
  return j.attachment.url;
}
async function askVoice(cmd) {
  const raw = await ask(cmd, 120000);
  try { const j = JSON.parse(raw); if (j && typeof j.a === "string") return j; } catch (_) { }
  return { q: "", a: raw, audio: "" };
}
async function playAnswer(r) {
  if (r.audio && player) {
    try {
      const b = await (await fetch(r.audio, { cache: "no-store" })).blob();   // als Datei holen: Safari spielt das zuverlässig
      const url = URL.createObjectURL(b);
      setAudioSession("playback");
      player.src = url;
      await new Promise((res, rej) => { player.onended = res; player.onerror = () => rej(new Error("Abspielen")); player.play().catch(rej); });
      URL.revokeObjectURL(url);
      return;
    } catch (e) { if (!inCall && !speakingOutsideCall) return; }
  }
  await speak(r.a);   // Rückfall: iPhone-eigene Stimme
}

// ---------- Gespräch ----------
const BYE = /\b(tschüss|tschüs|tschuess|ciao|auflegen|leg auf|bye|baba|servus und tschüss)\b/i;
// Wartet auf deine nächste Frage: Aufnahme ODER Text im Feld unten (was zuerst kommt)
function nextInput() {
  return new Promise((resolve) => {
    typeResolve = (t) => { typeResolve = null; if (cancelRec) cancelRec(); resolve({ text: t }); };
    if (canRecord() && actx) {
      setState("🎙 Sprich jetzt … (oder unten tippen)");
      recordUtterance().then((wav) => { if (typeResolve) { typeResolve = null; resolve({ wav }); } })
        .catch((e) => {
          sessionStorage.setItem("k_no_rec", "1");
          toast("Mikrofon geht nicht (" + (e.name || e.message) + "). Erlaube es: Einstellungen → Safari → Mikrofon. Bis dahin: tippen.", 8000);
          $("typebox").classList.remove("hidden"); setState("✍ Tippe oder diktiere deine Frage");
        });
    } else {
      $("typebox").classList.remove("hidden"); setState("✍ Tippe oder diktiere deine Frage");
    }
  });
}
async function conversation(pickedUp) {
  if (inCall) return;
  inCall = true;
  $("call").classList.add("active"); $("call").querySelector(".lbl").textContent = "📞 Gespräch läuft";
  $("hangup").classList.remove("hidden");
  let misses = 0;
  try {
    if (pickedUp) {
      setState("Verbinde …");
      try {
        const r = await askVoice("__say__");
        if (!inCall) return;
        addMsg("k", r.a); setState("🔊 Kowalski spricht …"); await playAnswer(r);
      } catch (e) { addMsg("err", e.message); }
    }
    while (inCall) {
      const inp = await nextInput();
      if (!inCall) break;
      $("typebox").classList.add("hidden");
      let r;
      try {
        if (inp.text) {
          addMsg("me", inp.text);
          setState("💭 Kowalski denkt nach …");
          try { r = await askVoice("__v__" + inp.text); }      // PC erkennt „Tschüss“ selbst (bye) und antwortet mit Stimme
          catch (e) { if (BYE.test(inp.text)) r = { a: "Tschüss!", bye: true }; else throw e; }
        } else if (inp.wav) {
          setState("📤 Schicke …");
          const url = await uploadAudio(inp.wav);
          setState("💭 Kowalski denkt nach …");
          r = await askVoice("__a__" + url);
          if (r.q) addMsg("me", r.q);
        } else {
          if (++misses >= 3) { setState("Ich habe nichts gehört – aufgelegt."); break; }
          continue;
        }
      } catch (e) {
        addMsg("err", e.message); r = { a: "Ich erreiche deinen PC gerade nicht.", audio: "" };
      }
      if (!inCall) break;
      misses = r.empty ? misses + 1 : 0;
      addMsg("k", r.a || "…");
      setState("🔊 Kowalski spricht …");
      await playAnswer(r);
      if (r.bye || misses >= 3) break;
    }
  } finally { endCall(); }
}
function endCall() {
  inCall = false;
  if (cancelRec) cancelRec();
  if (recog) { try { recog.abort(); } catch (_) { } recog = null; }
  if (typeResolve) { const t = typeResolve; typeResolve = null; t(""); }
  if (player) { try { player.pause(); } catch (_) { } }
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  $("call").classList.remove("active"); $("call").querySelector(".lbl").textContent = "📞 Kowalski anrufen";
  $("hangup").classList.add("hidden"); $("typebox").classList.add("hidden"); $("done").classList.add("hidden");
  setTimeout(() => { if (!inCall) setState(""); }, 2500);
}

// Eingehender Anruf: App wurde über die Mitteilung mit ?call=1 geöffnet
function showIncoming() {
  $("incoming").classList.remove("hidden");
  history.replaceState(null, "", location.pathname);
}
function pickup() {
  prepareAudio();                             // im Tipp: Ton + Mikrofon freischalten
  $("incoming").classList.add("hidden");
  publish("0-start").catch(() => {});        // „abgehoben“ → PC hört auf zu klingeln
  conversation(true);
}

// ---------- Web Push („Kowalski ruft an“) ----------
function b64ToU8(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function enablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    toast("Mitteilungen gehen nur in der App vom Home-Bildschirm (iPhone ab iOS 16.4). Öffne Kowalski über das Symbol.", 7000);
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast("Nicht erlaubt. Einstellungen → Mitteilungen → Kowalski → Erlauben.", 6000); return; }
  $("push").disabled = true; $("push").textContent = "Einen Moment …";
  try {
    if (!vapid) {
      const k = await ask("__vapid__", 20000);
      if (!VAPID_RE.test(k)) throw new Error("PC hat keinen Push-Schlüssel geschickt.");
      vapid = k; localStorage.setItem("k_vapid", k);
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && localStorage.getItem("k_push_key") !== vapid) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(vapid) });
    await publish("sub-" + JSON.stringify(sub));
    localStorage.setItem("k_push_key", vapid);
    const ok = await ping();
    toast(ok ? "✓ Fertig. Kowalski kann dich jetzt anrufen." : "An Kowalski geschickt. Dein PC ist gerade aber nicht erreichbar – später nochmal tippen.", 6000);
  } catch (e) {
    toast("Hat nicht geklappt: " + e.message, 7000);
  } finally {
    $("push").disabled = false; updatePushButton();
  }
}
async function updatePushButton() {
  const b = $("push");
  if (!("Notification" in window) || !("PushManager" in window)) { b.textContent = "Mitteilungen erlauben"; return; }
  if (Notification.permission === "granted" && localStorage.getItem("k_push_key")) b.textContent = "✓ Erlaubt – nochmal an Kowalski melden";
  else b.textContent = "Mitteilungen erlauben";
}

// ---------- Oberfläche ----------
function show() {
  $("setup").classList.toggle("hidden", !!base);
  $("main").classList.toggle("hidden", !base);
}
$("setup-go").onclick = () => {
  if (takeSetup($("setup-in").value)) { $("setup-in").value = ""; show(); ping(); }
  else toast("Das passt nicht. Nimm den Link aus der Einrichtungs-Mail.");
};
$("call").onclick = () => { prepareAudio(); if (!inCall) conversation(false); };
$("hangup").onclick = () => endCall();
$("done").onclick = () => { if (finishRec) finishRec(); };
$("form").onsubmit = async (e) => {
  e.preventDefault();
  const t = $("text").value.trim();
  if (!t) return;
  $("text").value = "";
  if (typeResolve) { const r = typeResolve; typeResolve = null; $("typebox").classList.add("hidden"); r(t); return; }  // im Gespräch
  const loud = $("speak-chat").checked;
  if (loud) prepareAudio();
  addMsg("me", t);
  $("send").disabled = true; setState("💭 Kowalski denkt nach …");
  try {
    if (loud) {
      const r = await askVoice("__v__" + t);
      addMsg("k", r.a || "…");
      speakingOutsideCall = true; await playAnswer(r); speakingOutsideCall = false;
    } else {
      const a = await ask(t);
      addMsg("k", a || "…");
    }
  } catch (err) { addMsg("err", err.message); }
  finally { $("send").disabled = false; setState(""); speakingOutsideCall = false; }
};
$("push").onclick = enablePush;
$("ping").onclick = async () => { toast((await ping()) ? "✓ Dein PC ist erreichbar." : "✗ Dein PC antwortet nicht. Ist er an und läuft Kowalski?"); };
$("test-voice").onclick = async () => {   // ganze Kette: PC macht die Sprachdatei, iPhone spielt sie ab
  prepareAudio(); speakingOutsideCall = true; toast("Einen Moment …");
  try { await playAnswer(await askVoice("__v__Sag nur: Hallo, hier ist Kowalski. So klinge ich.")); }
  catch (e) { toast(e.message); }
  speakingOutsideCall = false;
};
$("speak-chat").checked = localStorage.getItem("k_speak_chat") === "1";
$("speak-chat").onchange = () => localStorage.setItem("k_speak_chat", $("speak-chat").checked ? "1" : "0");
$("forget").onclick = () => {
  if (!confirm("Wirklich zurücksetzen? Danach brauchst du wieder den Link aus der Einrichtungs-Mail.")) return;
  ["k_base", "k_vapid", "k_push_key", "k_no_sr", "k_no_rec"].forEach((k) => localStorage.removeItem(k));
  base = ""; vapid = ""; show();
};
$("pickup").onclick = pickup;
$("decline").onclick = () => { $("incoming").classList.add("hidden"); publish("0-start").catch(() => {}); };

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.call && base) showIncoming(); });
}
if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => {};

show();
updatePushButton();
if (base) {
  if (new URLSearchParams(location.search).get("call") === "1") showIncoming();
  ping();
  let lastPing = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastPing > 60000 && !inCall) { lastPing = Date.now(); ping(); }
  });
}
