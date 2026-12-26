const currentHost = window.location.hostname;
let isEnabled = false;
let sourceLang = "ar";
let targetLang = "en";
let persistentCache = {};
let wordHistory = {};
let ignoreSet = new Set();

// Maps word (lowercase) -> Set of translations for instant 0ms Hover Tooltip
const wordMap = new Map();
// Maps exact translated text (lowercase) -> most recent original word (for instant Backspace revert, no timer)
const exactRevertMap = new Map();
// Session cache for on-the-fly hovered words
const hoverCache = new Map();

// Instant 0ms offline dictionary for Arabic -> English
const INSTANT_DICT_AR_EN = {
  "أنا": "I", "انا": "I", "أنت": "you", "انت": "you", "هو": "he", "هي": "she",
  "نحن": "we", "احنا": "we", "هم": "they", "هذا": "this", "هذه": "this", "ده": "this", "دي": "this",
  "في": "in", "فى": "in", "من": "from", "على": "on", "إلى": "to", "الى": "to",
  "عن": "about", "مع": "with", "لكن": "but", "بس": "but", "أو": "or", "او": "or", "و": "and",
  "نعم": "yes", "أيوة": "yes", "ايوه": "yes", "لا": "no", "لأ": "no", "هل": "is",
  "كل": "all", "شيء": "thing", "حاجة": "something", "شوية": "a little", "قليل": "little",
  "كثير": "a lot", "جداً": "very", "جدا": "very", "كويس": "good", "جيد": "good", "تمام": "good",
  "ممتاز": "excellent", "سريع": "fast", "بطيء": "slow", "بطئ": "slow", "جديد": "new", "قديم": "old",
  "الآن": "now", "الان": "now", "دلوقتي": "now", "اليوم": "today", "النهاردة": "today",
  "أهلاً": "welcome", "اهلا": "welcome", "مرحباً": "hello", "شكراً": "thanks", "شكرا": "thanks",
  "عاوز": "want", "عايز": "want", "أريد": "want", "عشان": "because", "لأن": "because",
  "كده": "like this", "إزاي": "how", "ازاي": "how", "كيف": "how", "ليه": "why", "لماذا": "why",
  "فين": "where", "أين": "where", "امتى": "when", "متى": "when", "هنا": "here", "هناك": "there",
  "ممكن": "possible", "أكيد": "sure", "طبعاً": "of course", "فقط": "only", "أيضاً": "also",
  "تطبيق": "app", "برنامج": "program", "كلمة": "word", "جملة": "sentence", "فكرة": "idea",
  "إعدادات": "settings", "اعدادات": "settings", "لغة": "language", "ترجمة": "translation",
  "سؤال": "question", "إجابة": "answer", "مشكلة": "problem", "حل": "solution", "تجربة": "test",
  "سرعة": "speed", "وقت": "time", "عمل": "work", "شغل": "work", "يوم": "day", "بعد": "after", "قبل": "before"
};

const RTL_LANGS = new Set(["ar", "he", "fa", "ur"]);

function saveToWordMap(translatedText, originalWord) {
  const cleanTrans = (translatedText || "").trim().toLowerCase();
  if (cleanTrans) {
    exactRevertMap.set(cleanTrans, originalWord);
  }
  const parts = cleanTrans.match(/[\p{L}']/gu) || [];
  parts.forEach((p) => {
    if (!wordMap.has(p)) wordMap.set(p, new Set());
    wordMap.get(p).add(originalWord);
  });
}

function hydrateWordMap() {
  Object.entries(INSTANT_DICT_AR_EN).forEach(([ar, en]) => saveToWordMap(en, ar));
  Object.values(wordHistory).forEach((item) => {
    if (item?.translated && item?.original) {
      saveToWordMap(item.translated, item.original);
    }
  });
}

// 1. Load saved settings, cache, history, and ignore list
chrome.storage.local.get(
  ["enabledDomains", "sourceLang", "targetLang", "translationCache", "wordHistory", "ignoreList"],
  (res) => {
    const domains = res.enabledDomains || [];
    isEnabled = domains.includes(currentHost);
    sourceLang = res.sourceLang || "ar";
    targetLang = res.targetLang || "en";
    persistentCache = res.translationCache || {};
    wordHistory = res.wordHistory || {};
    ignoreSet = new Set((res.ignoreList || []).map((w) => w.toLowerCase().trim()));
    hydrateWordMap();
  }
);

chrome.storage.onChanged.addListener((changes) => {
  if (changes.enabledDomains) {
    const domains = changes.enabledDomains.newValue || [];
    isEnabled = domains.includes(currentHost);
    if (!isEnabled) {
      hideHoverTooltip();
      hideSelectionBox();
    }
  }
  if (changes.sourceLang) sourceLang = changes.sourceLang.newValue || "ar";
  if (changes.targetLang) targetLang = changes.targetLang.newValue || "en";
  if (changes.translationCache) persistentCache = changes.translationCache.newValue || {};
  if (changes.wordHistory) {
    wordHistory = changes.wordHistory.newValue || {};
    hydrateWordMap();
  }
  if (changes.ignoreList) {
    ignoreSet = new Set((changes.ignoreList.newValue || []).map((w) => w.toLowerCase().trim()));
  }
});

function getCacheKey(word, sl, tl) {
  return `${sl}:${tl}:${word}`;
}

function recordTranslation(originalWord, sl, tl, translated) {
  const key = getCacheKey(originalWord, sl, tl);
  persistentCache[key] = translated;

  const existing = wordHistory[key];
  wordHistory[key] = {
    original: originalWord,
    translated,
    sl,
    tl,
    count: (existing?.count || 0) + 1,
    lastUsed: Date.now()
  };

  chrome.storage.local.set({
    translationCache: persistentCache,
    wordHistory
  });
}

function getWordRegexForLang(lang) {
  if (lang === "ar" || lang === "fa" || lang === "ur") return /([\u0600-\u06FF]+)$/;
  if (lang === "ru") return /([\u0400-\u04FF]+)$/;
  if (lang === "zh-CN") return /([\u4E00-\u9FFF]+)$/;
  return /([a-zA-Z\u00C0-\u024F\u1E00-\u1EFF']+)$/;
}

function looksLikeLang(text, lang) {
  if (lang === "ar" || lang === "fa" || lang === "ur") return /[\u0600-\u06FF]/.test(text);
  if (lang === "ru") return /[\u0400-\u04FF]/.test(text);
  if (lang === "zh-CN") return /[\u4E00-\u9FFF]/.test(text);
  return /[a-zA-Z]/.test(text) && !/[\u0600-\u06FF]/.test(text);
}

// 2. Reliable Audio Pronunciation via Background + Offscreen Google TTS
function speakText(text, langCode) {
  if (!text) return;
  chrome.runtime.sendMessage({ type: "SPEAK", text, lang: langCode });
}

// 3. Toast notification
const toastEl = document.createElement("div");
Object.assign(toastEl.style, {
  position: "fixed",
  bottom: "24px",
  left: "50%",
  transform: "translateX(-50%) translateY(12px)",
  background: "rgba(15, 23, 42, 0.95)",
  color: "#f8fafc",
  border: "1px solid rgba(56, 189, 248, 0.4)",
  backdropFilter: "blur(10px)",
  padding: "8px 16px",
  borderRadius: "999px",
  fontSize: "13px",
  fontWeight: "600",
  fontFamily: "system-ui, -apple-system, sans-serif",
  direction: "rtl",
  zIndex: "2147483647",
  boxShadow: "0 10px 25px rgba(0,0,0,0.4)",
  opacity: "0",
  pointerEvents: "none",
  transition: "opacity 0.2s ease, transform 0.2s ease"
});
document.body.appendChild(toastEl);

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.style.opacity = "1";
  toastEl.style.transform = "translateX(-50%) translateY(0)";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.style.opacity = "0";
    toastEl.style.transform = "translateX(-50%) translateY(12px)";
  }, 1800);
}

// 4. Hover Tooltip (works for ANY word on the page or chat input!)
const hoverTooltip = document.createElement("div");
Object.assign(hoverTooltip.style, {
  position: "fixed",
  background: "rgba(15, 23, 42, 0.97)",
  color: "#f8fafc",
  border: "1px solid rgba(56, 189, 248, 0.45)",
  backdropFilter: "blur(8px)",
  padding: "6px 11px",
  borderRadius: "9px",
  fontSize: "13px",
  fontWeight: "500",
  fontFamily: "system-ui, -apple-system, sans-serif",
  pointerEvents: "auto",
  zIndex: "2147483647",
  boxShadow: "0 8px 20px rgba(0,0,0,0.38)",
  display: "none",
  alignItems: "center",
  gap: "8px",
  maxWidth: "280px"
});
document.body.appendChild(hoverTooltip);

let hideHoverTimer = null;
let hoverDwellTimer = null;
let isHoveringTooltip = false;
let activeHoverWordKey = "";

hoverTooltip.addEventListener("mouseenter", () => {
  isHoveringTooltip = true;
  clearTimeout(hideHoverTimer);
});

hoverTooltip.addEventListener("mouseleave", () => {
  isHoveringTooltip = false;
  hideHoverTooltip();
});

const SPEAKER_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;

function createSpeakButton(textToSpeak, langCode, label = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.title = "استمع للنطق";
  btn.innerHTML = label ? `${SPEAKER_SVG}<span style="font-size:11px;font-weight:600;">${label}</span>` : SPEAKER_SVG;
  Object.assign(btn.style, {
    background: "rgba(56, 189, 248, 0.18)",
    color: "#38bdf8",
    border: "1px solid rgba(56, 189, 248, 0.3)",
    borderRadius: "6px",
    height: "24px",
    padding: label ? "0 7px" : "0 5px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "4px",
    cursor: "pointer",
    flexShrink: "0",
    fontFamily: "inherit"
  });
  btn.addEventListener("mousedown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    speakText(textToSpeak, langCode);
  });
  return btn;
}

function showHoverTooltip(displayTranslation, speakWord, speakLang, outIsRtl, x, y) {
  clearTimeout(hideHoverTimer);
  hoverTooltip.innerHTML = "";
  hoverTooltip.style.direction = outIsRtl ? "rtl" : "ltr";

  const textSpan = document.createElement("span");
  textSpan.textContent = displayTranslation;

  const speakBtn = createSpeakButton(speakWord, speakLang);

  hoverTooltip.appendChild(textSpan);
  hoverTooltip.appendChild(speakBtn);

  hoverTooltip.style.left = `${Math.min(x + 8, window.innerWidth - 230)}px`;
  hoverTooltip.style.top = `${Math.max(y - 40, 10)}px`;
  hoverTooltip.style.display = "flex";
}

function scheduleHideHoverTooltip() {
  clearTimeout(hideHoverTimer);
  hideHoverTimer = setTimeout(() => {
    if (!isHoveringTooltip) hideHoverTooltip();
  }, 400);
}

function hideHoverTooltip() {
  clearTimeout(hideHoverTimer);
  clearTimeout(hoverDwellTimer);
  activeHoverWordKey = "";
  hoverTooltip.style.display = "none";
}

// 5. Selection Box (Sentence Translation + Dual Audio Buttons)
const selectionBox = document.createElement("div");
Object.assign(selectionBox.style, {
  position: "fixed",
  background: "rgba(11, 17, 32, 0.97)",
  color: "#f8fafc",
  border: "1px solid rgba(56, 189, 248, 0.45)",
  backdropFilter: "blur(10px)",
  padding: "12px 15px",
  borderRadius: "12px",
  fontSize: "14px",
  lineHeight: "1.6",
  fontFamily: "system-ui, -apple-system, sans-serif",
  zIndex: "2147483647",
  boxShadow: "0 12px 30px rgba(0,0,0,0.45)",
  display: "none",
  maxWidth: "380px",
  wordWrap: "break-word"
});
document.body.appendChild(selectionBox);

function showSelectionBox(x, y, isRtl) {
  selectionBox.style.direction = isRtl ? "rtl" : "ltr";
  selectionBox.style.textAlign = isRtl ? "right" : "left";
  selectionBox.style.display = "block";

  const boxRect = selectionBox.getBoundingClientRect();
  let left = x;
  let top = y - boxRect.height - 14;

  if (left + boxRect.width > window.innerWidth - 12) {
    left = window.innerWidth - boxRect.width - 12;
  }
  if (left < 12) left = 12;
  if (top < 12) top = y + 22;

  selectionBox.style.left = `${left}px`;
  selectionBox.style.top = `${top}px`;
}

function hideSelectionBox() {
  selectionBox.style.display = "none";
}

// 6. Editor-safe text replacement
function replaceInInput(target, oldWord, newWord) {
  const pos = target.selectionStart;
  const val = target.value;
  const idx = val.lastIndexOf(oldWord, pos);
  if (idx === -1) return false;

  const endIdx = idx + oldWord.length;
  const delta = newWord.length - oldWord.length;
  target.setRangeText(newWord, idx, endIdx, "preserve");
  target.setSelectionRange(pos + delta, pos + delta);
  target.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

function replaceInEditable(node, oldWord, newWord) {
  if (!node || !node.isConnected) return false;
  const text = node.textContent;
  const idx = text.lastIndexOf(oldWord);
  if (idx === -1) return false;

  const sel = window.getSelection();
  const savedNode = sel.anchorNode;
  const savedOffset = sel.anchorOffset;

  const range = document.createRange();
  range.setStart(node, idx);
  range.setEnd(node, idx + oldWord.length);
  sel.removeAllRanges();
  sel.addRange(range);

  let inserted = false;
  try {
    inserted = document.execCommand("insertText", false, newWord);
  } catch (_) {
    inserted = false;
  }

  if (!inserted) {
    range.deleteContents();
    const textNode = document.createTextNode(newWord);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    const editableHost = node.parentElement?.closest("[contenteditable='true']") || node.parentElement;
    if (editableHost) {
      editableHost.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: newWord }));
    }
    return true;
  }

  if (savedNode === node && savedOffset > idx + oldWord.length) {
    const newOffset = Math.min(node.textContent.length, savedOffset + (newWord.length - oldWord.length));
    const restoreRange = document.createRange();
    restoreRange.setStart(node, newOffset);
    restoreRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(restoreRange);
  }
  return true;
}

// 7. Global Keyboard Listener
document.addEventListener("keydown", (e) => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyT" || e.key.toLowerCase() === "t")) {
    e.preventDefault();
    chrome.storage.local.get(["enabledDomains"], (res) => {
      let domains = res.enabledDomains || [];
      if (domains.includes(currentHost)) {
        domains = domains.filter((d) => d !== currentHost);
        isEnabled = false;
        showToast("الترجمة الفورية: متوقفة ⏸");
      } else {
        domains.push(currentHost);
        isEnabled = true;
        showToast("الترجمة الفورية: مفعّلة ✓");
      }
      chrome.storage.local.set({ enabledDomains: domains });
    });
    return;
  }

  if (!isEnabled) return;

  const target = e.target;
  const isInput = target.tagName === "TEXTAREA" || (target.tagName === "INPUT" && target.type === "text");
  const isEditable = target.isContentEditable;
  if (!isInput && !isEditable) return;

  // Instant Revert on 1st Backspace (NO timer, supports trailing space & multi-word translations)
  if (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    let text = "";
    let cursorPos = 0;
    let activeNode = null;
    let hasSelection = false;

    if (isInput) {
      hasSelection = target.selectionStart !== target.selectionEnd;
      text = target.value;
      cursorPos = target.selectionStart;
    } else {
      const sel = window.getSelection();
      if (sel.rangeCount) {
        hasSelection = !sel.isCollapsed;
        let node = sel.anchorNode;
        let offset = sel.anchorOffset;

        // Resolve Element node or offset-0 text node to the preceding text node
        if (node && node.nodeType !== Node.TEXT_NODE && offset > 0) {
          let candidate = node.childNodes[offset - 1];
          while (candidate && candidate.nodeType !== Node.TEXT_NODE && candidate.lastChild) {
            candidate = candidate.lastChild;
          }
          if (candidate && candidate.nodeType === Node.TEXT_NODE) {
            node = candidate;
            offset = candidate.textContent.length;
          }
        } else if (node && node.nodeType === Node.TEXT_NODE && offset === 0 && node.previousSibling) {
          let candidate = node.previousSibling;
          while (candidate && candidate.nodeType !== Node.TEXT_NODE && candidate.lastChild) {
            candidate = candidate.lastChild;
          }
          if (candidate && candidate.nodeType === Node.TEXT_NODE) {
            node = candidate;
            offset = candidate.textContent.length;
          }
        }

        if (node && node.nodeType === Node.TEXT_NODE) {
          activeNode = node;
          text = activeNode.textContent;
          cursorPos = offset;
        }
      }
    }

    if (!hasSelection && cursorPos > 0) {
      const letterRegex = /[\p{L}']/u;
      let checkPos = cursorPos;
      let includeTrailingSpace = false;

      // If cursor is right after a single space (normal state right after Space translation), look right before that space
      if ((text[checkPos - 1] === " " || text[checkPos - 1] === "\u00A0") && checkPos >= 2 && letterRegex.test(text[checkPos - 2])) {
        checkPos -= 1;
        includeTrailingSpace = true;
      }

      if (checkPos > 0 && letterRegex.test(text[checkPos - 1])) {
        let end = checkPos;
        while (end < text.length && letterRegex.test(text[end])) end++;
        const replaceEnd = includeTrailingSpace ? cursorPos : end;

        // 1) Try matching multi-word translated phrases first (up to 4 words back, longest first)
        let matchStart = -1;
        let original = null;

        let wordStarts = [];
        let scan = checkPos;
        for (let w = 0; w < 4 && scan > 0; w++) {
          while (scan > 0 && letterRegex.test(text[scan - 1])) scan--;
          wordStarts.push(scan);
          if (scan > 0 && (text[scan - 1] === " " || text[scan - 1] === "\u00A0")) {
            scan--;
          } else {
            break;
          }
        }

        for (let i = wordStarts.length - 1; i >= 0; i--) {
          const st = wordStarts[i];
          const candidate = text.slice(st, end).replace(/\u00A0/g, " ").trim();
          if (!candidate || looksLikeLang(candidate, sourceLang)) continue;
          const lower = candidate.toLowerCase();
          if (exactRevertMap.has(lower)) {
            matchStart = st;
            original = exactRevertMap.get(lower);
            break;
          }
        }

        // 2) Fallback to single word in wordMap
        if (!original && wordStarts.length > 0) {
          const st = wordStarts[0];
          const singleWord = text.slice(st, end);
          if (singleWord && !looksLikeLang(singleWord, sourceLang)) {
            const set = wordMap.get(singleWord.toLowerCase());
            if (set && set.size > 0) {
              matchStart = st;
              original = Array.from(set).pop();
            }
          }
        }

        if (original && matchStart !== -1) {
          e.preventDefault();
          if (isInput) {
            target.setRangeText(original, matchStart, replaceEnd, "end");
            target.dispatchEvent(new Event("input", { bubbles: true }));
          } else if (activeNode) {
            const sel = window.getSelection();
            const range = document.createRange();
            range.setStart(activeNode, matchStart);
            range.setEnd(activeNode, replaceEnd);
            sel.removeAllRanges();
            sel.addRange(range);
            let ok = false;
            try { ok = document.execCommand("insertText", false, original); } catch (_) {}
            if (!ok) {
              range.deleteContents();
              const tn = document.createTextNode(original);
              range.insertNode(tn);
              range.setStartAfter(tn);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
              const editableHost = activeNode.parentElement?.closest("[contenteditable='true']") || activeNode.parentElement;
              if (editableHost) {
                editableHost.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: original }));
              }
            }
          }
          return;
        }
      }
    }
  }

  if (e.key !== " " || sourceLang === targetLang) return;

  const regex = getWordRegexForLang(sourceLang);
  let originalWord = null;
  let editableNode = null;

  if (isInput) {
    const pos = target.selectionStart;
    const match = target.value.slice(0, pos).match(regex);
    if (!match) return;
    originalWord = match[1];
  } else {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const node = sel.anchorNode;
    const offset = sel.anchorOffset;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const match = node.textContent.slice(0, offset).match(regex);
    if (!match) return;
    originalWord = match[1];
    editableNode = node;
  }

  if (ignoreSet.has(originalWord.toLowerCase())) return;

  const cacheKey = getCacheKey(originalWord, sourceLang, targetLang);
  const instant =
    (sourceLang === "ar" && targetLang === "en" ? INSTANT_DICT_AR_EN[originalWord] : null) ||
    persistentCache[cacheKey];

  if (instant) {
    saveToWordMap(instant, originalWord);
    recordTranslation(originalWord, sourceLang, targetLang, instant);
    setTimeout(() => {
      const ok = isInput
        ? replaceInInput(target, originalWord, instant)
        : replaceInEditable(editableNode, originalWord, instant);

    }, 0);
    return;
  }

  chrome.runtime.sendMessage(
    { type: "TRANSLATE", text: originalWord, sl: sourceLang, tl: targetLang },
    (res) => {
      const translated = (res?.translated || originalWord).trim();
      if (translated.toLowerCase() === originalWord.toLowerCase()) return;

      recordTranslation(originalWord, sourceLang, targetLang, translated);
      saveToWordMap(translated, originalWord);

      const ok = isInput
        ? replaceInInput(target, originalWord, translated)
        : replaceInEditable(editableNode, originalWord, translated);


    }
  );
}, true);

// 8. Universal Word Extraction under Mouse (supports standard DOM, caretPositionFromPoint & Shadow DOM)
function getWordAtPoint(x, y) {
  let node = null;
  let offset = 0;

  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!node || node.nodeType !== Node.TEXT_NODE) return null;

  const text = node.textContent || "";
  const letterRegex = /[\p{L}']/u;

  let start = Math.min(offset, text.length);
  let end = start;
  if (start > 0 && !letterRegex.test(text[start]) && letterRegex.test(text[start - 1])) {
    start--;
    end = start;
  }
  while (start > 0 && letterRegex.test(text[start - 1])) start--;
  while (end < text.length && letterRegex.test(text[end])) end++;

  const word = text.slice(start, end);
  if (!word || word.length < 2) return null;

  // Verify mouse is actually over the word's bounding rect (prevents triggering in empty margin)
  try {
    const wordRange = document.createRange();
    wordRange.setStart(node, start);
    wordRange.setEnd(node, end);
    const rect = wordRange.getBoundingClientRect();
    if (
      x < rect.left - 6 || x > rect.right + 6 ||
      y < rect.top - 6 || y > rect.bottom + 6
    ) {
      return null;
    }
  } catch (_) {}

  return word;
}

// 9. Universal Hover: Instant for known words + Automatic on-the-fly translation for ANY word!
document.addEventListener("mousemove", (e) => {
  if (isHoveringTooltip) return;
  if (!isEnabled || selectionBox.style.display === "block") {
    scheduleHideHoverTooltip();
    return;
  }

  const target = e.target;
  if (hoverTooltip.contains(target) || selectionBox.contains(target)) return;

  const hoveredWord = getWordAtPoint(e.clientX, e.clientY);
  if (!hoveredWord) {
    clearTimeout(hoverDwellTimer);
    scheduleHideHoverTooltip();
    return;
  }

  const lower = hoveredWord.toLowerCase();
  const wordIsSource = looksLikeLang(hoveredWord, sourceLang);
  const fromLang = wordIsSource ? sourceLang : targetLang;
  const toLang = wordIsSource ? targetLang : sourceLang;
  const outIsRtl = RTL_LANGS.has(toLang);
  const key = `${fromLang}:${toLang}:${lower}`;

  if (key === activeHoverWordKey && hoverTooltip.style.display === "flex") {
    clearTimeout(hideHoverTimer);
    return;
  }

  // 1) Instant 0ms lookup from wordMap (when hovering targetLang words we typed/saved)
  if (!wordIsSource) {
    const originals = wordMap.get(lower);
    if (originals && originals.size > 0) {
      clearTimeout(hoverDwellTimer);
      activeHoverWordKey = key;
      showHoverTooltip(Array.from(originals).join(" / "), hoveredWord, fromLang, outIsRtl, e.clientX, e.clientY);
      return;
    }
  }

  // 2) Instant 0ms lookup from hoverCache / persistentCache
  const cached = hoverCache.get(key) || persistentCache[key];
  if (cached) {
    clearTimeout(hoverDwellTimer);
    activeHoverWordKey = key;
    const speakTarget = wordIsSource ? cached : hoveredWord;
    const speakLang = wordIsSource ? toLang : fromLang;
    showHoverTooltip(cached, speakTarget, speakLang, outIsRtl, e.clientX, e.clientY);
    return;
  }

  // 3) On-the-fly translation after brief 280ms hover dwell on ANY word
  clearTimeout(hoverDwellTimer);
  const mx = e.clientX;
  const my = e.clientY;
  hoverDwellTimer = setTimeout(() => {
    if (!isEnabled || selectionBox.style.display === "block") return;
    activeHoverWordKey = key;
    chrome.runtime.sendMessage(
      { type: "TRANSLATE", text: hoveredWord, sl: fromLang, tl: toLang },
      (res) => {
        if (activeHoverWordKey !== key) return;
        const translated = (res?.translated || "").trim();
        if (!translated || translated.toLowerCase() === lower) return;
        hoverCache.set(key, translated);
        const speakTarget = wordIsSource ? translated : hoveredWord;
        const speakLang = wordIsSource ? toLang : fromLang;
        showHoverTooltip(translated, speakTarget, speakLang, outIsRtl, mx, my);
      }
    );
  }, 280);
});

// 10. Select 1+ words (double-click single word OR drag sentence) -> Translation Box + Dual Audio Buttons
let lastSelectedText = "";
let selectionTimer = null;

function handleSelectionTranslation(mouseX, mouseY) {
  if (!isEnabled) return;

  let selectedText = "";
  let posX = mouseX;
  let posY = mouseY;

  const activeEl = document.activeElement;
  if (
    activeEl &&
    (activeEl.tagName === "TEXTAREA" || (activeEl.tagName === "INPUT" && activeEl.type === "text"))
  ) {
    selectedText = activeEl.value.slice(activeEl.selectionStart, activeEl.selectionEnd).trim();
    const rect = activeEl.getBoundingClientRect();
    if (!posX) posX = rect.left + 20;
    if (!posY) posY = rect.top;
  } else {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      selectedText = sel.toString().trim();
      if (selectedText) {
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          posX = rect.left;
          posY = rect.top;
        }
      }
    }
  }

  if (!selectedText || selectedText.length < 2) {
    lastSelectedText = "";
    hideSelectionBox();
    return;
  }

  if (selectedText === lastSelectedText && selectionBox.style.display === "block") return;
  lastSelectedText = selectedText;
  hideHoverTooltip();

  const wordsCount = selectedText.split(/\s+/).filter(Boolean).length;
  const isSourceText = looksLikeLang(selectedText, sourceLang);
  const fromLang = isSourceText ? sourceLang : targetLang;
  const toLang = isSourceText ? targetLang : sourceLang;
  const outIsRtl = RTL_LANGS.has(toLang);

  selectionBox.innerHTML = `<div style="font-size:11px;color:#38bdf8;">جاري الترجمة...</div>`;
  showSelectionBox(posX || 100, posY || 100, outIsRtl);

  chrome.runtime.sendMessage(
    { type: "TRANSLATE", text: selectedText, sl: fromLang, tl: toLang },
    (res) => {
      if (selectedText !== lastSelectedText) return;
      const translated = (res?.translated || "").trim();
      if (!translated) {
        hideSelectionBox();
        return;
      }

      selectionBox.innerHTML = "";
      const header = document.createElement("div");
      Object.assign(header.style, {
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "10px",
        marginBottom: "8px"
      });

      const title = document.createElement("span");
      if (wordsCount === 1) {
        title.textContent = outIsRtl ? "ترجمة الكلمة:" : "Word Translation:";
      } else {
        title.textContent = outIsRtl ? "ترجمة الجملة:" : "Sentence Translation:";
      }
      Object.assign(title.style, { fontSize: "11px", color: "#38bdf8", fontWeight: "600" });

      const btnGroup = document.createElement("div");
      Object.assign(btnGroup.style, { display: "flex", alignItems: "center", gap: "6px" });

      // Two clear audio buttons: listen to original selected text + listen to translated text
      const speakOrigBtn = createSpeakButton(selectedText, fromLang, fromLang.toUpperCase());
      const speakTransBtn = createSpeakButton(translated, toLang, toLang.toUpperCase());

      btnGroup.appendChild(speakOrigBtn);
      btnGroup.appendChild(speakTransBtn);

      header.appendChild(title);
      header.appendChild(btnGroup);

      const body = document.createElement("div");
      body.textContent = translated;
      Object.assign(body.style, { fontSize: "14px", color: "#f8fafc" });

      selectionBox.appendChild(header);
      selectionBox.appendChild(body);
      showSelectionBox(posX || 100, posY || 100, outIsRtl);
    }
  );
}

document.addEventListener("mouseup", (e) => {
  if (selectionBox.contains(e.target)) return;
  clearTimeout(selectionTimer);
  selectionTimer = setTimeout(() => handleSelectionTranslation(e.clientX, e.clientY), 150);
});

document.addEventListener("keyup", (e) => {
  if (e.shiftKey || e.key === "Shift" || e.key.startsWith("Arrow")) {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => handleSelectionTranslation(0, 0), 250);
  }
});

document.addEventListener("mousedown", (e) => {
  if (!selectionBox.contains(e.target)) {
    hideSelectionBox();
    lastSelectedText = "";
  }
});


// 11. Automatic translation when pasting text in sourceLang
document.addEventListener("paste", (e) => {
  if (!isEnabled || sourceLang === targetLang) return;

  const target = e.target;
  const isInput = target.tagName === "TEXTAREA" || (target.tagName === "INPUT" && target.type === "text");
  const isEditable = target.isContentEditable || Boolean(target.closest && target.closest("[contenteditable='true']"));
  if (!isInput && !isEditable) return;

  const pastedText = (e.clipboardData || window.clipboardData)?.getData("text");
  if (!pastedText || !pastedText.trim()) return;
  if (pastedText.length > 2500) return;

  // Only translate if pasted text is in the source language
  if (!looksLikeLang(pastedText, sourceLang)) return;

  // Respect Ignore List for single-word pastes
  const trimmed = pastedText.trim();
  if (ignoreSet.has(trimmed.toLowerCase())) return;

  e.preventDefault();

  // Save current cursor/selection before async translation
  let inputStart = 0;
  let inputEnd = 0;
  let savedRange = null;

  if (isInput) {
    inputStart = target.selectionStart;
    inputEnd = target.selectionEnd;
  } else {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      savedRange = sel.getRangeAt(0).cloneRange();
    }
  }

  const insertTranslatedPaste = (finalText) => {
    saveToWordMap(finalText, trimmed);
    if (trimmed.split(/\s+/).length === 1) {
      recordTranslation(trimmed, sourceLang, targetLang, finalText);
    }

    if (isInput) {
      target.focus();
      target.setRangeText(finalText, inputStart, inputEnd, "end");
      target.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      const editableHost = target.isContentEditable ? target : target.closest("[contenteditable='true']");
      if (editableHost) editableHost.focus();
      const sel = window.getSelection();
      if (savedRange && sel) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
      let ok = false;
      try {
        ok = document.execCommand("insertText", false, finalText);
      } catch (_) {}
      if (!ok && savedRange && sel) {
        savedRange.deleteContents();
        const tn = document.createTextNode(finalText);
        savedRange.insertNode(tn);
        savedRange.setStartAfter(tn);
        savedRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(savedRange);
        if (editableHost) {
          editableHost.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: finalText }));
        }
      }
    }
  };

  // Instant 0ms check for cached single words/phrases
  const cacheKey = getCacheKey(trimmed, sourceLang, targetLang);
  const instant =
    (sourceLang === "ar" && targetLang === "en" ? INSTANT_DICT_AR_EN[trimmed] : null) ||
    persistentCache[cacheKey];

  if (instant) {
    insertTranslatedPaste(instant);
    return;
  }

  showToast("جاري ترجمة النص الملصق...");
  chrome.runtime.sendMessage(
    { type: "TRANSLATE", text: pastedText, sl: sourceLang, tl: targetLang },
    (res) => {
      const translated = (res?.translated || pastedText).trim();
      insertTranslatedPaste(translated);
    }
  );
}, true);
