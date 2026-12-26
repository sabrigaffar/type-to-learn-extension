const SPEECH_LOCALE = {
  ar: "ar-SA",
  en: "en-US",
  fr: "fr-FR",
  de: "de-DE",
  es: "es-ES",
  tr: "tr-TR",
  it: "it-IT",
  ru: "ru-RU"
};

let creatingOffscreen = null;

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("offscreen.html");
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl]
    });
    if (existing.length > 0) return;
  }
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["AUDIO_PLAYBACK"],
    justification: "Play natural pronunciation audio for translated words and sentences"
  });
  try {
    await creatingOffscreen;
  } catch (_) {
    // Document may already exist
  } finally {
    creatingOffscreen = null;
  }
}

function splitTextForTTS(text, maxLen = 170) {
  const words = text.split(/\s+/);
  const chunks = [];
  let current = "";
  for (const w of words) {
    if ((current + " " + w).trim().length > maxLen) {
      if (current) chunks.push(current.trim());
      current = w;
    } else {
      current = (current + " " + w).trim();
    }
  }
  if (current) chunks.push(current.trim());
  return chunks.slice(0, 6);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchGoogleTTSDataUrls(text, lang) {
  const chunks = splitTextForTTS(text, 170);
  const dataUrls = [];
  for (const chunk of chunks) {
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(chunk)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("TTS HTTP " + res.status);
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 100) throw new Error("Empty TTS audio");
    dataUrls.push("data:audio/mpeg;base64," + arrayBufferToBase64(buf));
  }
  return dataUrls;
}

async function speakReliable(text, lang) {
  const cleanText = (text || "").trim();
  if (!cleanText) return false;

  // Primary: Google Translate TTS via Offscreen Audio (works for Arabic, English & all languages on every OS)
  try {
    const dataUrls = await fetchGoogleTTSDataUrls(cleanText, lang || "en");
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "PLAY_AUDIO",
      dataUrls
    });
    return true;
  } catch (_) {
    // Fallback (offline): Chrome built-in TTS
    if (chrome.tts) {
      return new Promise((resolve) => {
        chrome.tts.stop();
        chrome.tts.speak(cleanText, { lang: SPEECH_LOCALE[lang] || lang || "en-US", rate: 0.95 }, () => {
          resolve(!chrome.runtime.lastError);
        });
      });
    }
    return false;
  }
}

async function translateWithGoogle(text, sl, tl) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Google Translate HTTP " + res.status);
  const data = await res.json();
  if (Array.isArray(data?.[0])) {
    const joined = data[0].map((chunk) => chunk?.[0] || "").join("").trim();
    if (joined) return joined;
  }
  throw new Error("Empty Google Translate response");
}

async function translateWithMyMemory(text, sl, tl) {
  const pair = `${sl}|${tl}`;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(pair)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("MyMemory HTTP " + res.status);
  const data = await res.json();
  const translated = (data?.responseData?.translatedText || "").trim();
  if (translated && !translated.toUpperCase().includes("MYMEMORY WARNING")) {
    return translated;
  }
  throw new Error("Empty MyMemory response");
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "SPEAK") {
    speakReliable(request.text, request.lang).then((ok) => sendResponse({ ok }));
    return true;
  }

  if (request.type === "TRANSLATE") {
    const text = (request.text || "").trim();
    const sl = request.sl || "ar";
    const tl = request.tl || "en";

    if (!text) {
      sendResponse({ translated: "" });
      return true;
    }

    translateWithGoogle(text, sl, tl)
      .then((translated) => sendResponse({ translated, engine: "google" }))
      .catch(() =>
        translateWithMyMemory(text, sl, tl)
          .then((translated) => sendResponse({ translated, engine: "mymemory" }))
          .catch(() => sendResponse({ translated: text, engine: "none" }))
      );

    return true;
  }
});
