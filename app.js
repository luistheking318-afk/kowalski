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
// Schickt Text (oder eine Aufnahme MIT dem Text in derselben Nachricht – spart das Gratis-Limit) an <basis>-ask.
async function publish(text, blob) {
  const url = NTFY + "/" + base + "-ask" + (blob ? "?filename=frage.wav&message=" + encodeURIComponent(text) : "");
  const r = await fetch(url, { method: "POST", body: blob || text, cache: "no-store", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(r.status === 429 ? "Gratis-Tageslimit von ntfy erreicht. Später nochmal." : "ntfy antwortet nicht (" + r.status + ")");
}

// Schickt „<zahl>-<text>“ und wartet auf die Antwort auf <basis>-r<zahl>.
// Ergebnis: { text, att } – att = Adresse eines Anhangs (Sprachdatei/Überblick), der in derselben Nachricht kam.
function askFull(text, timeoutMs = 90000, blob = null) {
  const id = rid();
  const since = Math.floor(Date.now() / 1000) - 60;
  return new Promise((resolve, reject) => {
    const parts = [];
    let att = "", done = false, idle = null;
    const es = new EventSource(`${NTFY}/${base}-r${id}/sse?since=${since}`);
    const finish = (err) => {
      if (done) return; done = true;
      clearTimeout(timer); clearTimeout(idle); es.close();
      err ? reject(err) : resolve({ text: parts.join(" ").trim(), att });
    };
    const timer = setTimeout(() => finish(parts.length ? null : new Error("Keine Antwort von deinem PC. Läuft Kowalski?")), timeoutMs);
    es.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.event && m.event !== "message") return;
        parts.push(m.message || "");
        if (m.attachment && m.attachment.url) att = m.attachment.url;
        // einteilige Antworten (JSON, „ok“) sofort fertig; lange Texte kommen in Teilen → kurz auf weitere warten
        const whole = parts.length === 1 && (/^\{[\s\S]*\}$/.test(parts[0]) || parts[0] === "ok" || att);
        clearTimeout(idle); idle = setTimeout(() => finish(null), whole ? 0 : 1500);
      } catch (_) { /* Keepalive o. Ä. */ }
    };
    let opened = false;
    es.onopen = () => {
      if (opened) return; opened = true;
      publish(id + "-" + text, blob).catch(finish);
    };
    es.onerror = () => { if (!opened) finish(new Error("Keine Verbindung zu ntfy.sh. Internet an?")); };
  });
}
async function ask(text, timeoutMs = 90000) { return (await askFull(text, timeoutMs)).text; }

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
function encodeWav(chunks, rate, outRate = 12000) {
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
      if (now - lastVoice > 1000 || now - t0 > 30000) finish(true);
    };
    src.connect(proc); proc.connect(actx.destination);   // gibt nichts aus (Ausgabe bleibt still)
  });
}
// Antwort im Sprach-Modus. Der PC schickt die Stimme in Stücken: 1. Nachricht = Text + erstes Stück,
// danach („more“) weitere Stücke {part, audio:"att"}. Ergebnis: {q, a, audios:[...], next()}.
function askVoice(cmd, blob = null, timeoutMs = 120000) {
  const id = rid();
  const since = Math.floor(Date.now() / 1000) - 60;
  return new Promise((resolve, reject) => {
    const audios = []; let waiters = [], first = null, ended = false, gotFirst = false;
    const es = new EventSource(`${NTFY}/${base}-r${id}/sse?since=${since}`);
    const wake = () => { const w = waiters; waiters = []; w.forEach((f) => f()); };
    const close = () => { if (!ended) { ended = true; es.close(); clearTimeout(timer); wake(); } };
    const timer = setTimeout(() => { if (!gotFirst) reject(new Error("Keine Antwort von deinem PC. Läuft Kowalski?")); close(); }, timeoutMs);
    const res = {
      q: "", a: "", audios,
      // nächstes Sprach-Stück i (wartet, bis es da ist); null = keins mehr
      async at(i) {
        while (audios.length <= i && !ended) await new Promise((w) => { waiters.push(w); setTimeout(w, 30000); });
        return audios[i] || null;
      },
    };
    es.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.event && m.event !== "message") return;
      const att = m.attachment && m.attachment.url;
      let j = null; try { j = JSON.parse(m.message || ""); } catch (_) { }
      if (!gotFirst) {
        gotFirst = true;
        if (j && typeof j.a === "string") Object.assign(res, j, { audios });
        else res.a = m.message || "";
        if (att && (!j || j.audio === "att")) audios.push(att);
        if (!j || !j.more) close();
        resolve(res); wake();
        return;
      }
      if (j && att) audios.push(att);
      if (!j || !j.more) close();
      wake();
    };
    let opened = false;
    es.onopen = () => { if (opened) return; opened = true; publish(id + "-" + cmd, blob).catch((e) => { if (!gotFirst) reject(e); close(); }); };
    es.onerror = () => { if (!opened) { reject(new Error("Keine Verbindung zu ntfy.sh. Internet an?")); close(); } };
  });
}
// Spielt alle Sprach-Stücke nacheinander; das nächste wird schon geladen, während das aktuelle läuft.
async function playAnswer(r) {
  const getUrl = (i) => (r.at ? r.at(i) : Promise.resolve(i === 0 ? r.audio : null));
  const load = (u) => (u ? fetch(u, { cache: "no-store" }).then((x) => x.blob()) : Promise.resolve(null));  // als Datei: Safari spielt das zuverlässig
  let played = 0;
  if (player) {
    try {
      let next = getUrl(0).then(load);
      for (let i = 0; ; i++) {
        const b = await next;
        if (!b) break;
        next = getUrl(i + 1).then(load);
        if (!inCall && !speakingOutsideCall) return;
        const url = URL.createObjectURL(b);
        setAudioSession("playback");
        player.src = url;
        await new Promise((res, rej) => { player.onended = res; player.onerror = () => rej(new Error("Abspielen")); player.play().catch(rej); });
        URL.revokeObjectURL(url);
        played++;
      }
      if (played) return;
    } catch (e) { if (played || (!inCall && !speakingOutsideCall)) return; }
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
  $("call").classList.add("active"); document.querySelector(".call-label .lbl").textContent = "Gespräch läuft";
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
          setState("💭 Kowalski hört zu und denkt nach …");
          r = await askVoice("__a__", inp.wav);          // Aufnahme + Frage in EINER Nachricht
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
  $("call").classList.remove("active"); document.querySelector(".call-label .lbl").textContent = "Kowalski anrufen";
  $("hangup").classList.add("hidden"); $("typebox").classList.add("hidden"); $("done").classList.add("hidden");
  setTimeout(() => { if (!inCall) setState(""); }, 2500);
}

// Eingehender Anruf: App wurde über die Mitteilung mit ?call=1 geöffnet
function showIncoming() {
  if (typeof goView === "function") goView("call");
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

// ---------- Überblick vom PC (Stundenplan, Termine, Wetter, Aufgaben, Mails, News, Sport) ----------
let dash = null, dashAt = 0, dashLoading = null, ttDay = 0, view = "call";
function mk(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function fill(id, nodes, emptyText) { $(id).replaceChildren(...(nodes.length ? nodes : [mk("div", "empty", emptyText)])); }
function item(main, sub, time, extra) {
  const r = mk("div", "item");
  if (time != null) r.append(mk("div", "tm", time));
  const g = mk("div", "grow"); g.append(mk("div", "t", main)); if (sub) g.append(mk("div", "s", sub));
  r.append(g); if (extra) r.append(extra);
  return r;
}
async function loadDash(force) {
  if (!base) return;
  if (!force && dash && Date.now() - dashAt < 120000) return render();
  if (dashLoading) return dashLoading;
  dashLoading = (async () => {
    document.querySelectorAll("[data-refresh]").forEach((b) => { b.disabled = true; b.textContent = "…"; });
    try {
      const r = await askFull("__dash__", 40000);
      const j = JSON.parse(r.text);
      if (j.error) throw new Error(j.error);
      const url = j.dash === "att" ? r.att : j.dash;
      if (!url) throw new Error("Überblick kam nicht an");
      dash = await (await fetch(url, { cache: "no-store" })).json();
      dashAt = Date.now();
      localStorage.setItem("k_dash", JSON.stringify(dash));   // zum Anzeigen, wenn der PC gerade aus ist
    } catch (e) {
      if (!dash) { try { dash = JSON.parse(localStorage.getItem("k_dash") || "null"); } catch (_) { } }
      toast((e.message || "Fehler") + (dash ? " – zeige den letzten Stand." : ""), 5000);
    } finally {
      dashLoading = null;
      document.querySelectorAll("[data-refresh]").forEach((b) => { b.disabled = false; b.textContent = "↻"; });
      render();
    }
  })();
  return dashLoading;
}
function render() {
  const d = dash; if (!d) return;
  const nowHM = new Date().toTimeString().slice(0, 5);
  // Heute: Änderungen + Stundenplan
  const ch = d.aenderungen || [];
  $("d-changes").replaceChildren(...ch.length ? [mk("div", "warnbox", "⚠ Stundenplan-Änderungen\n" + ch.slice(0, 4).map((c) => "• " + c).join("\n")
    + (ch.length > 4 ? "\n… und " + (ch.length - 4) + " weitere" : ""))] : []);
  const day = (d.stunden || [])[ttDay];
  if (!d.stunden) fill("d-lessons", [], "Stundenplan gerade nicht verfügbar.");
  else fill("d-lessons", (day ? day.liste : []).map((l) => {
    const r = mk("div", "lesson" + (l.entfall ? " off" : "") + (ttDay === 0 && l.ende && l.ende < nowHM ? " past" : "")
      + (ttDay === 0 && l.start <= nowHM && (!l.ende || nowHM < l.ende) ? " now" : ""));
    const g = mk("div", "grow"); g.append(mk("div", "t", l.fach + (l.entfall ? " – entfällt" : "")), mk("div", "s", [l.raum, l.info].filter(Boolean).join(" · ")));
    r.append(mk("div", "tm", l.start), mk("div", "dot"), g); return r;
  }), "Keine Stunden. 🎉");
  const today = new Date().toISOString().slice(0, 10);
  fill("d-events", (d.termine || []).map((e) => item(e.titel, [e.tag === today ? "heute" : new Date(e.tag).toLocaleDateString("de-AT", { weekday: "short", day: "2-digit", month: "2-digit" }), e.ort].filter(Boolean).join(" · "), e.zeit)),
    d.termine ? "Keine Termine in den nächsten Tagen." : "Termine gerade nicht verfügbar.");
  fill("d-rem", (d.erinnerungen || []).map((r) => item(r.text, "", r.zeit.slice(6) || r.zeit)), "Keine Erinnerungen.");
  fill("d-tests", (d.tests || []).map((t) => item(`${t.art} ${t.fach}`, new Date(t.datum).toLocaleDateString("de-AT", { weekday: "long", day: "numeric", month: "long" }))),
    "Nichts eingetragen. Sag z. B. „Mathe-Test am Freitag“.");
  fill("d-research", (d.recherchen || []).map((r) => item(r.thema, r.status === "fertig" ? "fertig ✓ – Bericht im OneDrive" : `${r.status} · ${r.fertig}/${r.gesamt} Teilfragen`)),
    "Keine Recherchen. Sag z. B. „Finde alles über … heraus“.");
  // Wetter
  const w = d.wetter;
  if (w) {
    const now = mk("div", "card wx-now"); const t = mk("div");
    t.append(mk("div", "temp", Math.round(w.temp) + "°"), mk("div", "txt", w.text), mk("div", "s mut small", w.ort + (w.wind != null ? " · Wind " + Math.round(w.wind) + " km/h" : "")));
    $("d-wx-now").replaceChildren(mk("div", "ic", w.icon), t);
    $("d-wx-days").replaceChildren(...w.tage.map((x, i) => {
      const c = mk("div", "wx-day"); const mm = mk("div", "mm");
      mm.append(mk("b", null, Math.round(x.max) + "°"), document.createTextNode(" / " + Math.round(x.min) + "°"));
      c.append(mk("div", "d", i === 0 ? "Heute" : i === 1 ? "Morgen" : new Date(x.datum).toLocaleDateString("de-AT", { weekday: "short" })),
        mk("div", "i", x.icon), mm, mk("div", "r", x.text + (x.regen != null ? " · ☂ " + x.regen + " %" : "")));
      return c;
    }));
  } else $("d-wx-now").replaceChildren(mk("div", "empty", "Wetter gerade nicht verfügbar."));
  // Aufgaben
  fill("d-tasks", (d.aufgaben || []).map((a) => {
    const b = mk("button", "ghost", "✓"); b.setAttribute("aria-label", "Erledigt");
    b.onclick = async () => {
      b.disabled = true;
      try { if ((await ask("__task_done__" + a.id, 20000)) !== "ok") throw new Error("Nicht gefunden"); d.aufgaben = d.aufgaben.filter((x) => x.id !== a.id); render(); toast("Erledigt ✓"); }
      catch (e) { b.disabled = false; toast(e.message); }
    };
    const r = item(a.titel, a.faellig ? "fällig " + new Date(a.faellig).toLocaleDateString("de-AT") : "", null, b);
    if (a.prio === 1) r.classList.add("prio1");
    return r;
  }), "Nichts offen. 🎉");
  // Mehr
  fill("d-mails", (d.mails || []).map((m) => item((m.neu ? "● " : "") + m.betreff, m.von.replace(/<.*>/, "").trim() + " · " + m.quelle)), d.mails ? "Keine neuen Mails." : "Mails gerade nicht verfügbar.");
  fill("d-news", (d.news || []).map((n, i) => {
    // Nachrichten-Karte: erste groß mit Bild, danach kompakt mit Vorschaubild
    const a = mk("a", "ncard" + (i === 0 ? " lead" : ""));
    if (n.link && /^https:\/\//.test(n.link)) { a.href = n.link; a.target = "_blank"; a.rel = "noopener noreferrer"; }
    const pic = mk("div", "npic");
    if (n.bild && /^https:\/\//.test(n.bild)) {
      const im = mk("img"); im.src = n.bild; im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer";
      im.onerror = () => { pic.classList.add("none"); im.remove(); }; pic.append(im);
    } else pic.classList.add("none");
    const g = mk("div", "ntext");
    g.append(mk("div", "nkat", n.kat), mk("div", "t", n.titel));
    if (i === 0 && n.kurz) g.append(mk("div", "s", n.kurz));
    g.append(mk("div", "s", n.quelle));
    a.append(pic, g); return a;
  }), "Noch keine Nachrichten von heute.");
  fill("d-sport", (d.sport || []).map((s) => item(s)), "Keine Sportergebnisse.");
  $("d-meta").textContent = "Stand " + d.stand + " Uhr" + ((d.fehler || []).length ? " · nicht erreichbar: " + d.fehler.join("; ") : "");
}
function goView(v) {
  view = v;
  document.querySelectorAll(".view").forEach((x) => x.classList.toggle("hidden", x.id !== "v-" + v));
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  window.scrollTo(0, 0);
  if (v !== "call") loadDash(false);
}
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => goView(b.dataset.v)));
document.querySelectorAll("[data-refresh]").forEach((b) => (b.onclick = () => loadDash(true)));
document.querySelectorAll("#tt-seg button").forEach((b) => (b.onclick = () => {
  ttDay = +b.dataset.day; document.querySelectorAll("#tt-seg button").forEach((x) => x.classList.toggle("on", x === b)); render();
}));
$("f-task").onsubmit = async (e) => {
  e.preventDefault();
  const t = $("task-in").value.trim(); if (!t) return;
  $("task-in").value = "";
  try {
    if ((await ask("__task_add__" + t, 20000)) !== "ok") throw new Error("Hat nicht geklappt");
    toast("Aufgabe gespeichert ✓"); loadDash(true);
  } catch (err) { toast(err.message); $("task-in").value = t; }
};
function clockTick() { const c = $("clock"); if (c) c.textContent = new Date().toLocaleString("de-AT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
setInterval(clockTick, 15000); clockTick();

// ---------- Test-Knopf „Alles prüfen“ ----------
let pushTestSeen = null;
async function runSelfTest() {
  prepareAudio();                                    // im Tipp: Ton freischalten
  const box = $("selftest"), btn = $("selftest-go");
  btn.disabled = true; btn.textContent = "Prüfe …"; box.replaceChildren();
  const row = (name) => { const r = item(name, "prüfe …", null, mk("span", "tm", "…")); box.append(r); return r; };
  const set = (r, ok, detail, fix) => {
    r.querySelector(".tm").textContent = ok === true ? "✅" : ok === false ? "❌" : "⚠️";
    r.querySelector(".s").textContent = detail + (fix ? " → " + fix : "");
  };
  // 1. Als App vom Home-Bildschirm?
  let r = row("Als App installiert");
  const standalone = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  set(r, standalone ? true : null, standalone ? "ja" : "läuft im Browser", standalone ? "" : "Teilen → „Zum Home-Bildschirm“, dann über das Symbol öffnen (nur so gehen Mitteilungen).");
  // 2. PC erreichbar
  r = row("PC erreichbar");
  let t0 = performance.now(), pcOk = false;
  try { pcOk = (await ask("__ping__", 20000)) === "ok"; } catch (_) { }
  set(r, pcOk, pcOk ? "Antwort in " + ((performance.now() - t0) / 1000).toFixed(1) + " s" : "keine Antwort", pcOk ? "" : "PC an? Kowalski läuft? Internet am Handy?");
  // 3. Zustand am PC
  if (pcOk) {
    r = row("Kowalski am PC");
    try {
      const s = JSON.parse(await ask("__selftest__", 20000));
      const bad = [];
      if (!s.ki) bad.push("keine KI eingerichtet");
      if (!s.stimme) bad.push("Stimme fehlt");
      if (s.sicherung_h == null || s.sicherung_h > 36) bad.push("Sicherung alt");
      if (s.ntfy_rest != null && s.ntfy_rest < 40) bad.push("ntfy-Tageslimit fast leer (" + s.ntfy_rest + ")");
      set(r, bad.length ? false : true, bad.length ? bad.join(", ") : "KI, Stimme und Sicherung ok" + (s.ntfy_rest != null ? " · ntfy heute noch " + s.ntfy_rest : ""),
        bad.length ? "Am PC unter Einstellungen → Gesundheit nachsehen." : "");
    } catch (e) { set(r, false, e.message); }
  }
  // 4. Mikrofon
  r = row("Mikrofon");
  try {
    const st = await navigator.mediaDevices.getUserMedia({ audio: true });
    st.getTracks().forEach((x) => x.stop()); sessionStorage.removeItem("k_no_rec");
    set(r, true, "erlaubt");
  } catch (e) { set(r, false, "gesperrt (" + (e.name || e.message) + ")", "iPhone-Einstellungen → Safari → Mikrofon → Erlauben; beim Anruf auf „Erlauben“ tippen."); }
  // 5. Stimme abspielen
  if (pcOk) {
    r = row("Stimme / Lautsprecher");
    try {
      speakingOutsideCall = true;
      const v = await askVoice("__v__Sag nur: Test erfolgreich, ich bin startklar.");
      await playAnswer(v); speakingOutsideCall = false;
      set(r, v.audio || (v.audios && v.audios.length) ? true : null, v.audio || (v.audios && v.audios.length) ? "abgespielt – hast du „Test erfolgreich“ gehört?" : "ohne Sprachdatei (iPhone-Stimme)",
        "Nichts gehört? Lautstärke hoch, Lautlos-Schalter aus.");
    } catch (e) { speakingOutsideCall = false; set(r, false, e.message); }
  }
  // 6. Mitteilungen
  r = row("Mitteilungen („Kowalski ruft an“)");
  if (!("Notification" in window) || !("PushManager" in window)) set(r, false, "nicht möglich in diesem Fenster", "App über das Home-Bildschirm-Symbol öffnen (iOS 16.4+).");
  else if (Notification.permission !== "granted") set(r, false, "nicht erlaubt", "Unten auf „Mitteilungen erlauben“ tippen.");
  else if (pcOk) {
    pushTestSeen = false;
    try {
      const p = JSON.parse(await ask("__pushtest__", 20000));
      if (!p.devices) set(r, false, "PC kennt dieses Handy nicht", "Unten auf „Mitteilungen erlauben“ tippen.");
      else {
        for (let i = 0; i < 20 && !pushTestSeen; i++) await new Promise((x) => setTimeout(x, 500));
        set(r, pushTestSeen ? true : null, pushTestSeen ? "Test-Mitteilung angekommen" : "gesendet – ist oben eine Mitteilung „✓ Kowalski-Test“ erschienen?",
          pushTestSeen ? "" : "Keine? Einstellungen → Mitteilungen → Kowalski → Erlauben, Fokus aus.");
      }
    } catch (e) { set(r, false, e.message); }
    pushTestSeen = null;
  }
  btn.disabled = false; btn.textContent = "Nochmal prüfen";
}
$("selftest-go").onclick = runSelfTest;
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.pushTest && pushTestSeen === false) pushTestSeen = true; });

// ---------- Oberfläche ----------
function show() {
  $("setup").classList.toggle("hidden", !!base);
  $("main").classList.toggle("hidden", !base);
  $("tabs").classList.toggle("hidden", !base);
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
/* ---------- Diktieren wie bei Claude: sprechen statt tippen, Kowalski antwortet NICHT ----------
   Mikro antippen → Leiste mit Live-Welle + Zeit → ✓ → dein PC schreibt die Aufnahme ab → Text steht im Feld. ✕ = verwerfen. */
const dict = { on: false, stream: null, src: null, proc: null, an: null, chunks: [], t0: 0, raf: 0, tick: 0, levels: [], sr: null, live: "" };
const DICT_BARS = 36;
function dictBar(state) {
  $("dict-bar").classList.toggle("hidden", state === "idle");
  $("form").classList.toggle("hidden", state !== "idle");
  $("dict-bar").classList.toggle("busy", state === "busy");
  $("dict-ok").disabled = state === "busy";
  $("dict-state").textContent = state === "busy" ? "Schreibe auf …" : "";
  if (state === "idle") { $("dict-live").textContent = ""; $("dict-live").classList.add("hidden"); }
}
function dictWave() {
  const wave = $("dict-wave");
  if (wave.children.length !== DICT_BARS) { wave.textContent = ""; for (let i = 0; i < DICT_BARS; i++) wave.append(document.createElement("i")); }
  const buf = new Float32Array(dict.an.fftSize);
  const step = () => {
    if (!dict.on) return;
    dict.an.getFloatTimeDomainData(buf);
    let s = 0; for (const v of buf) s += v * v;
    if (++dict.tick % 3 === 0) { dict.levels.push(Math.min(1, Math.sqrt(s / buf.length) * 9)); if (dict.levels.length > DICT_BARS) dict.levels.shift(); }
    const L = dict.levels, off = DICT_BARS - L.length;
    [...wave.children].forEach((b, i) => b.style.setProperty("--h", (i < off ? 0.06 : Math.max(0.06, L[i - off])).toFixed(2)));
    const sec = Math.floor((Date.now() - dict.t0) / 1000);
    $("dict-time").textContent = Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
    dict.raf = requestAnimationFrame(step);
  };
  dict.raf = requestAnimationFrame(step);
}
function dictLive() {        // Vorschau beim Sprechen, falls das Gerät es kann (in Home-Bildschirm-Apps oft nicht – dann nur Welle)
  const SRc = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SRc || localStorage.getItem("k_no_sr")) return;
  try {
    const r = new SRc(); r.lang = "de-DE"; r.continuous = true; r.interimResults = true;
    r.onresult = (e) => { dict.live = Array.from(e.results).map((x) => x[0].transcript).join(" ").trim();
      $("dict-live").textContent = dict.live; $("dict-live").classList.toggle("hidden", !dict.live); };
    r.onerror = () => {};
    r.start(); dict.sr = r;
  } catch (_) { dict.sr = null; }
}
async function dictStart() {
  if (inCall) return toast("Erst auflegen, dann diktieren.");
  if (!base) return toast("Erst einrichten (Link aus der Mail).");
  prepareAudio();                                   // muss direkt im Tipp passieren (iPhone)
  if (!canRecord() || !actx) return toast("Mikrofon geht hier nicht. Nutze das 🎤 deiner Tastatur.", 5000);
  try {
    setAudioSession("play-and-record");
    dict.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (actx.state === "suspended") await actx.resume();
  } catch (e) {
    dictCleanup();
    return toast("Mikrofon nicht erlaubt: iPhone-Einstellungen → Safari → Mikrofon → Erlauben. Bis dahin: 🎤 der Tastatur.", 8000);
  }
  Object.assign(dict, { on: true, chunks: [], t0: Date.now(), levels: [], tick: 0, live: "" });
  dict.src = actx.createMediaStreamSource(dict.stream);
  dict.an = actx.createAnalyser(); dict.an.fftSize = 1024;
  dict.proc = actx.createScriptProcessor(4096, 1, 1);
  dict.proc.onaudioprocess = (e) => { if (dict.on) dict.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  dict.src.connect(dict.an); dict.src.connect(dict.proc); dict.proc.connect(actx.destination);
  dictBar("rec"); dictWave(); dictLive();
}
function dictCleanup() {
  dict.on = false; cancelAnimationFrame(dict.raf);
  try { dict.sr && dict.sr.stop(); } catch (_) { }
  try { dict.src && dict.src.disconnect(); dict.proc && dict.proc.disconnect(); } catch (_) { }
  if (dict.stream) dict.stream.getTracks().forEach((t) => t.stop());
  setAudioSession("playback");
  Object.assign(dict, { stream: null, src: null, proc: null, an: null, sr: null });
}
async function dictStop() {
  if (!dict.on) return;
  const chunks = dict.chunks, ms = Date.now() - dict.t0, live = dict.live;
  dictCleanup(); dict.chunks = [];
  if (ms < 500 || !chunks.length) { dictBar("idle"); return toast("Zu kurz – sprich, dann ✓."); }
  dictBar("busy");
  try {
    const r = await askFull("__t__", 45000, encodeWav(chunks, actx.sampleRate, 16000));
    let d = {}; try { d = JSON.parse(r.text); } catch (_) { }
    if (d.error) throw new Error(d.error);
    const t = (d.text || "").trim() || live;
    if (t) { const inp = $("text"); inp.value = (inp.value.trim() ? inp.value.trim() + " " : "") + t; inp.focus(); }
    else toast("Ich habe nichts verstanden. Bitte nochmal und etwas lauter.");
  } catch (e) {
    if (live) { const inp = $("text"); inp.value = (inp.value.trim() ? inp.value.trim() + " " : "") + live; }
    else toast("Diktat: " + e.message, 6000);
  } finally { dictBar("idle"); }
}
$("dict").onclick = () => (dict.on ? dictStop() : dictStart());
$("dict-ok").onclick = () => dictStop();
$("dict-x").onclick = () => { dictCleanup(); dictBar("idle"); };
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
  ["k_base", "k_vapid", "k_push_key", "k_no_sr", "k_no_rec", "k_dash"].forEach((k) => localStorage.removeItem(k));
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
