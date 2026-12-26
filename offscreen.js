let currentAudio = null;
let playSessionId = 0;

function stopCurrent() {
  playSessionId++;
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch (_) {}
    currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }
}

async function playSequence(dataUrls, sessionId) {
  for (const url of dataUrls) {
    if (sessionId !== playSessionId) return;
    await new Promise((resolve) => {
      const audio = new Audio(url);
      currentAudio = audio;
      audio.onended = () => resolve();
      audio.onerror = () => resolve();
      audio.play().catch(() => resolve());
    });
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== "offscreen") return;

  if (msg.type === "PLAY_AUDIO") {
    stopCurrent();
    const mySession = playSessionId;
    const urls = Array.isArray(msg.dataUrls) ? msg.dataUrls : [];
    if (urls.length > 0) {
      playSequence(urls, mySession);
      sendResponse({ ok: true });
    } else {
      sendResponse({ ok: false });
    }
    return true;
  }
});
