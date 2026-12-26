const toggleBtn = document.getElementById("toggleBtn");
const siteCard = document.getElementById("siteCard");
const statusText = document.getElementById("statusText");
const domainNameEl = document.getElementById("domainName");
const sourceLangEl = document.getElementById("sourceLang");
const targetLangEl = document.getElementById("targetLang");
const swapBtn = document.getElementById("swapBtn");
const wordsCountEl = document.getElementById("wordsCount");

// Tabs
const tabBtns = document.querySelectorAll(".tab-btn");
const tabPanels = document.querySelectorAll(".tab-panel");
tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    tabBtns.forEach((b) => b.classList.remove("active"));
    tabPanels.forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
  });
});

// Speech helper
const SPEECH_LOCALE = {
  ar: "ar-SA", en: "en-US", fr: "fr-FR", de: "de-DE",
  es: "es-ES", tr: "tr-TR", it: "it-IT", ru: "ru-RU"
};
const SPEAKER_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;

function speak(text, lang) {
  if (!text) return;
  chrome.runtime.sendMessage({ type: "SPEAK", text, lang }, (res) => {
    if (chrome.runtime.lastError || !res?.ok) {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        setTimeout(() => {
          const u = new SpeechSynthesisUtterance(text);
          u.lang = SPEECH_LOCALE[lang] || lang || "en-US";
          u.rate = 0.95;
          window.speechSynthesis.speak(u);
        }, 50);
      }
    }
  });
}

function updateStatusUI(active) {
  toggleBtn.checked = active;
  if (active) {
    siteCard.classList.add("active");
    statusText.textContent = "مفعّل في هذا الموقع";
  } else {
    siteCard.classList.remove("active");
    statusText.textContent = "متوقف في هذا الموقع";
  }
}

// Ignore List Management
const ignoreInput = document.getElementById("ignoreInput");
const addIgnoreBtn = document.getElementById("addIgnoreBtn");
const ignoreChips = document.getElementById("ignoreChips");
let ignoreList = [];

function renderIgnoreList() {
  ignoreChips.innerHTML = "";
  if (ignoreList.length === 0) {
    ignoreChips.innerHTML = `<div class="empty-state" style="width:100%;">لا توجد كلمات مستثناة بعد.</div>`;
    return;
  }
  ignoreList.forEach((word) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.innerHTML = `<span></span><button title="حذف">&times;</button>`;
    chip.querySelector("span").textContent = word;
    chip.querySelector("button").addEventListener("click", () => {
      ignoreList = ignoreList.filter((w) => w !== word);
      chrome.storage.local.set({ ignoreList });
      renderIgnoreList();
    });
    ignoreChips.appendChild(chip);
  });
}

function addIgnoreWord() {
  const val = ignoreInput.value.trim();
  if (!val) return;
  if (!ignoreList.some((w) => w.toLowerCase() === val.toLowerCase())) {
    ignoreList.push(val);
    chrome.storage.local.set({ ignoreList });
    renderIgnoreList();
  }
  ignoreInput.value = "";
}

addIgnoreBtn.addEventListener("click", addIgnoreWord);
ignoreInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addIgnoreWord();
});

// My Words History Management
const wordSearch = document.getElementById("wordSearch");
const wordsListEl = document.getElementById("wordsList");
const exportBtn = document.getElementById("exportBtn");
const importBtn = document.getElementById("importBtn");
const importFile = document.getElementById("importFile");
let wordHistory = {};
let translationCache = {};

function renderWords(filter = "") {
  wordsListEl.innerHTML = "";
  const q = filter.trim().toLowerCase();
  const entries = Object.values(wordHistory)
    .filter((item) => !q || item.original.toLowerCase().includes(q) || item.translated.toLowerCase().includes(q))
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));

  if (entries.length === 0) {
    wordsListEl.innerHTML = `<div class="empty-state">لا توجد كلمات محفوظة بعد.<br>ابدأ بالكتابة لتظهر كلماتك هنا.</div>`;
    return;
  }

  entries.slice(0, 60).forEach((item) => {
    const row = document.createElement("div");
    row.className = "word-item";

    const pair = document.createElement("div");
    pair.className = "word-pair";
    const en = document.createElement("div");
    en.className = "word-en";
    en.textContent = item.translated;
    const ar = document.createElement("div");
    ar.className = "word-ar";
    ar.textContent = item.original;
    pair.appendChild(en);
    pair.appendChild(ar);

    const actions = document.createElement("div");
    actions.className = "word-actions";

    const count = document.createElement("span");
    count.className = "count-pill";
    count.textContent = `×${item.count || 1}`;

    const btn = document.createElement("button");
    btn.className = "icon-btn";
    btn.title = "استمع للنطق";
    btn.innerHTML = SPEAKER_SVG;
    btn.addEventListener("click", () => speak(item.translated, item.tl));

    actions.appendChild(count);
    actions.appendChild(btn);

    row.appendChild(pair);
    row.appendChild(actions);
    wordsListEl.appendChild(row);
  });
}

wordSearch.addEventListener("input", () => renderWords(wordSearch.value));

// Export JSON
exportBtn.addEventListener("click", () => {
  const payload = {
    version: "1.4",
    exportedAt: new Date().toISOString(),
    ignoreList,
    translationCache,
    wordHistory
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "type-to-learn-backup.json";
  a.click();
  URL.revokeObjectURL(url);
});

// Import JSON
importBtn.addEventListener("click", () => importFile.click());
importFile.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (Array.isArray(data.ignoreList)) {
        ignoreList = Array.from(new Set([...ignoreList, ...data.ignoreList]));
      }
      if (data.translationCache && typeof data.translationCache === "object") {
        translationCache = { ...translationCache, ...data.translationCache };
      }
      if (data.wordHistory && typeof data.wordHistory === "object") {
        wordHistory = { ...wordHistory, ...data.wordHistory };
      }
      chrome.storage.local.set({ ignoreList, translationCache, wordHistory }, () => {
        wordsCountEl.textContent = `${Object.keys(translationCache).length} كلمة`;
        renderIgnoreList();
        renderWords(wordSearch.value);
        importBtn.textContent = "✓ تم الاستيراد";
        setTimeout(() => (importBtn.textContent = "⬆ استيراد JSON"), 1800);
      });
    } catch {
      importBtn.textContent = "ملف غير صالح";
      setTimeout(() => (importBtn.textContent = "⬆ استيراد JSON"), 1800);
    }
  };
  reader.readAsText(file);
  importFile.value = "";
});

// Initial load
chrome.storage.local.get(
  ["sourceLang", "targetLang", "translationCache", "wordHistory", "ignoreList"],
  (res) => {
    sourceLangEl.value = res.sourceLang || "ar";
    targetLangEl.value = res.targetLang || "en";
    translationCache = res.translationCache || {};
    wordHistory = res.wordHistory || {};
    ignoreList = res.ignoreList || [];

    wordsCountEl.textContent = `${Object.keys(translationCache).length} كلمة`;
    renderIgnoreList();
    renderWords();
  }
);

sourceLangEl.addEventListener("change", () => {
  chrome.storage.local.set({ sourceLang: sourceLangEl.value });
});

targetLangEl.addEventListener("change", () => {
  chrome.storage.local.set({ targetLang: targetLangEl.value });
});

swapBtn.addEventListener("click", () => {
  swapBtn.classList.toggle("rotated");
  const temp = sourceLangEl.value;
  sourceLangEl.value = targetLangEl.value;
  targetLangEl.value = temp;
  chrome.storage.local.set({
    sourceLang: sourceLangEl.value,
    targetLang: targetLangEl.value
  });
});

// Active tab domain toggle
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs[0];
  if (!tab?.url) return;

  try {
    const host = new URL(tab.url).hostname;
    domainNameEl.textContent = host;

    chrome.storage.local.get(["enabledDomains"], (res) => {
      const domains = res.enabledDomains || [];
      updateStatusUI(domains.includes(host));
    });

    toggleBtn.addEventListener("change", () => {
      const isActive = toggleBtn.checked;
      updateStatusUI(isActive);
      chrome.storage.local.get(["enabledDomains"], (res) => {
        let domains = res.enabledDomains || [];
        if (isActive) {
          if (!domains.includes(host)) domains.push(host);
        } else {
          domains = domains.filter((d) => d !== host);
        }
        chrome.storage.local.set({ enabledDomains: domains });
      });
    });
  } catch {
    domainNameEl.textContent = "صفحة غير مدعومة";
    statusText.textContent = "غير متاح هنا";
    toggleBtn.disabled = true;
  }
});


// Direct Support (InstaPay 1-click copy)
const supportBtn = document.getElementById("supportBtn");
if (supportBtn) {
  const INSTAPAY_IPA = "sabrigaafar@instapay";
  supportBtn.addEventListener("click", () => {
    navigator.clipboard.writeText(INSTAPAY_IPA).then(() => {
      supportBtn.classList.add("copied");
      supportBtn.textContent = "✓ تم نسخ sabrigaafar@instapay";
      setTimeout(() => {
        supportBtn.classList.remove("copied");
        supportBtn.textContent = "☕ ادعم المطور (InstaPay)";
      }, 2200);
    }).catch(() => {
      supportBtn.textContent = INSTAPAY_IPA;
    });
  });
}
