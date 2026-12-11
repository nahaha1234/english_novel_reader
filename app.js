const TOKEN_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+/g;
const WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/;
const SENTENCE_END_RE = /[.!?…]+$/;
const SENTENCE_CLOSER_RE = /^["'”’)\]]+$/;
const COMMON_ABBR_RE = /^(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|Fig|No|Vol)\.?$/i;
const TARGET_WORDS_PER_PAGE = 260;
const CATALOG_HASH = "#catalog";
const STORAGE_BOOK_KEY = "novel_reader_selected_book_v1";
const STORAGE_PROGRESS_KEY = "novel_reader_progress_v1";
const STORAGE_SPEECH_KEY = "novel_reader_speech_enabled_v1";
const CATALOG_PAGE_TITLE = "English_Book_Reader";
const SPEECH_LANG = "en-US";
const SPEECH_RATE = 0.95;

const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_THRESHOLD = 10;

const CHATGPT_WEB_BASE_URL = "https://chatgpt.com/";
const MAX_CHATGPT_QUERY_CHARS = 1500;

const state = {
  books: [],
  activeBook: null,
  novelText: "",
  tokens: [],
  boldTokenIndices: new Set(),
  blocks: null,
  toc: [],
  pages: [],
  currentPage: 1,
  viewMode: "catalog",
};

const longPressState = {
  timerId: null,
  startX: 0,
  startY: 0,
  targetSentence: null,
  didLongPress: false,
  suppressClickUntil: 0,
};

let copyToastTimerId = null;

const translator =
  typeof window.GlossTranslator === "function"
    ? new window.GlossTranslator()
    : null;

function clearTextSelection() {
  if (typeof window.getSelection !== "function") return;
  try {
    const sel = window.getSelection();
    if (sel && typeof sel.removeAllRanges === "function") {
      sel.removeAllRanges();
    }
  } catch (_) {}
}

function ensureToastElement() {
  let toastEl = document.getElementById("copyToast");
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.id = "copyToast";
    toastEl.className = "copy-toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.appendChild(toastEl);
  }
  return toastEl;
}

function showCopyToast(message = "コピーしました") {
  const toastEl = ensureToastElement();
  toastEl.textContent = message;
  toastEl.classList.add("is-visible");

  if (copyToastTimerId !== null) {
    window.clearTimeout(copyToastTimerId);
  }
  copyToastTimerId = window.setTimeout(() => {
    toastEl.classList.remove("is-visible");
    copyToastTimerId = null;
  }, 1200);
}

function showCopyToastWithLink(message, url, linkLabel = "ChatGPTで開く") {
  const toastEl = ensureToastElement();
  toastEl.textContent = "";

  const msgSpan = document.createElement("span");
  msgSpan.textContent = message;
  toastEl.appendChild(msgSpan);

  if (url) {
    const linkEl = document.createElement("a");
    linkEl.href = url;
    linkEl.target = "_blank";
    linkEl.rel = "noopener noreferrer";
    linkEl.textContent = linkLabel;
    linkEl.style.color = "#93c5fd";
    linkEl.style.marginLeft = "10px";
    linkEl.style.textDecoration = "underline";
    linkEl.style.pointerEvents = "auto";
    toastEl.appendChild(linkEl);
  }

  toastEl.classList.add("is-visible");

  if (copyToastTimerId !== null) {
    window.clearTimeout(copyToastTimerId);
  }
  copyToastTimerId = window.setTimeout(() => {
    toastEl.classList.remove("is-visible");
    copyToastTimerId = null;
  }, url ? 3500 : 1200);
}

function buildExplainPrompt(sentenceText) {
  return `次の英文を文脈に合わせて分かりやすく解説してください。単語の意味・文法構造・自然な日本語訳をお願いします。\n\n${sentenceText}`;
}

function buildChatGPTUrl(sentenceText) {
  const prompt = buildExplainPrompt(sentenceText);
  if (prompt.length > MAX_CHATGPT_QUERY_CHARS) {
    return null;
  }
  return `${CHATGPT_WEB_BASE_URL}?q=${encodeURIComponent(prompt)}`;
}

function extractSentenceText(sentenceEl) {
  if (!sentenceEl) return "";
  const clone = sentenceEl.cloneNode(true);
  clone.querySelectorAll(".word-gloss").forEach((el) => el.remove());
  return (clone.textContent || "").replace(/\s+/g, " ").trim();
}

async function copyTextToClipboard(text) {
  if (!text) return false;

  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand("copy");
    textarea.remove();
    return Boolean(ok);
  } catch (_) {
    return false;
  }
}

async function handleLongPressSentence(sentenceEl) {
  const text = extractSentenceText(sentenceEl);
  if (!text) return;

  const promptText = buildExplainPrompt(text);

  clearTextSelection();
  const copied = await copyTextToClipboard(promptText);
  clearTextSelection();

  const chatUrl = buildChatGPTUrl(text);
  let opened = false;

  if (chatUrl) {
    try {
      const win = window.open(chatUrl, "_blank", "noopener,noreferrer");
      opened = Boolean(win);
    } catch (_) {
      opened = false;
    }
  }

  if (opened) {
    showCopyToast("プロンプト付きでコピーしてChatGPTを開きました");
  } else if (chatUrl) {
    showCopyToastWithLink(
      copied ? "プロンプト付きでコピーしました" : "コピーできませんでした",
      chatUrl,
      "ChatGPTで開く"
    );
  } else {
    showCopyToast(
      copied ? "プロンプト付きでコピーしました" : "コピーできませんでした"
    );
  }
}

function clearLongPressTimer() {
  if (longPressState.timerId !== null) {
    window.clearTimeout(longPressState.timerId);
    longPressState.timerId = null;
  }
  longPressState.targetSentence = null;
}

function loadSpeechEnabled() {
  try {
    const raw = window.localStorage.getItem(STORAGE_SPEECH_KEY);
    return raw === null ? true : raw === "true";
  } catch (_) {
    return true;
  }
}

function saveSpeechEnabled(enabled) {
  try {
    window.localStorage.setItem(STORAGE_SPEECH_KEY, String(Boolean(enabled)));
  } catch (_) {}
}

let speechEnabled = loadSpeechEnabled();

function speakEnglishWord(word, lang = SPEECH_LANG, rate = SPEECH_RATE) {
  if (!speechEnabled) return;
  if (!word || typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = lang;
    utterance.rate = rate;
    window.speechSynthesis.speak(utterance);
  } catch (_) {}
}

function removeGlossFromToken(btnEl) {
  if (!btnEl) return;
  btnEl.classList.remove("is-active");
  const glossEl = btnEl.querySelector(".word-gloss");
  if (glossEl) {
    glossEl.remove();
  }
}

function buildTokenContext(tokenIndex, radius = 6) {
  const start = Math.max(0, tokenIndex - radius);
  const end = Math.min(state.tokens.length, tokenIndex + radius + 1);
  return state.tokens
    .slice(start, end)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

async function toggleGlossForToken(btnEl, word, tokenIndex) {
  if (!translator) return;

  if (btnEl.classList.contains("is-active") || btnEl.querySelector(".word-gloss")) {
    removeGlossFromToken(btnEl);
    return;
  }

  speakEnglishWord(word);
  btnEl.classList.add("is-active");

  const glossEl = document.createElement("span");
  glossEl.className = "word-gloss";
  glossEl.textContent = "…";
  btnEl.appendChild(glossEl);

  await translator.loadPrebuiltGlosses();
  if (!btnEl.isConnected || !btnEl.classList.contains("is-active")) return;

  const context = buildTokenContext(tokenIndex);
  const { gloss } = await translator.translateToken({
    word,
    context,
    tokenIndex,
  });

  if (!btnEl.isConnected || !btnEl.classList.contains("is-active")) return;
  glossEl.textContent = gloss || "—";
}

function getElements() {
  return {
    homeBtn: document.getElementById("homeBtn"),
    bookTitleEl: document.getElementById("bookTitle"),
    pageNavs: Array.from(document.querySelectorAll(".page-nav")),
    prevBtns: Array.from(document.querySelectorAll("[data-page-prev]")),
    nextBtns: Array.from(document.querySelectorAll("[data-page-next]")),
    pageInputs: Array.from(document.querySelectorAll("[data-page-input]")),
    pageTotals: Array.from(document.querySelectorAll("[data-page-total]")),
    catalogEl: document.getElementById("catalog"),
    readerEl: document.getElementById("reader"),
    sourceNoteEl: document.getElementById("sourceNote"),
  };
}

function getBookIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("book");
  return raw && raw.trim() ? raw.trim() : null;
}

function setBookIdInUrl(bookId, { replace = false } = {}) {
  const url = new URL(window.location.href);
  if (bookId) {
    url.searchParams.set("book", bookId);
  } else {
    url.searchParams.delete("book");
  }
  if (replace) {
    window.history.replaceState({ bookId }, "", url.toString());
  } else {
    window.history.pushState({ bookId }, "", url.toString());
  }
}

function loadSavedBookId() {
  try {
    const val = window.localStorage.getItem(STORAGE_BOOK_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch (_) {
    return null;
  }
}

function saveBookId(bookId) {
  try {
    if (bookId) {
      window.localStorage.setItem(STORAGE_BOOK_KEY, bookId);
    }
  } catch (_) {}
}

function loadSavedProgressMap() {
  try {
    const raw = window.localStorage.getItem(STORAGE_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function getSavedPageForBook(bookId) {
  if (!bookId) return 1;
  const map = loadSavedProgressMap();
  const savedPage = Number(map[bookId]);
  return Number.isFinite(savedPage) && savedPage >= 1 ? Math.floor(savedPage) : 1;
}

function savePageForBook(bookId, pageNumber) {
  if (!bookId) return;
  const page = Math.max(1, Math.floor(Number(pageNumber) || 1));
  try {
    const map = loadSavedProgressMap();
    map[bookId] = page;
    window.localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function resolveBookById(bookId) {
  if (!bookId || !Array.isArray(state.books)) return null;
  return state.books.find((b) => b.id === bookId) || null;
}

function resolveBlocksUrl(book) {
  if (!book) return null;
  if (book.blocksUrl) return book.blocksUrl;
  if (book.textUrl && book.textUrl.endsWith(".txt")) {
    return book.textUrl.replace(/\.txt$/, "_blocks.json");
  }
  return null;
}

function setViewMode(mode, { updateHash = true } = {}) {
  const els = getElements();
  const nextMode = mode === "reader" ? "reader" : "catalog";
  state.viewMode = nextMode;

  const isCatalog = nextMode === "catalog";
  if (els.catalogEl) {
    els.catalogEl.hidden = !isCatalog;
    els.catalogEl.classList.toggle("is-active", isCatalog);
  }
  if (els.readerEl) {
    els.readerEl.hidden = isCatalog;
    els.readerEl.classList.toggle("is-active", !isCatalog);
  }
  for (const nav of els.pageNavs) {
    nav.hidden = isCatalog;
  }
  if (els.homeBtn) {
    els.homeBtn.textContent = isCatalog ? "本文へ" : "本棚";
  }

  if (isCatalog) {
    document.title = CATALOG_PAGE_TITLE;
    if (els.bookTitleEl) {
      els.bookTitleEl.textContent = CATALOG_PAGE_TITLE;
    }
  } else if (state.activeBook) {
    document.title = `${state.activeBook.title} | English Novel Reader`;
    if (els.bookTitleEl) {
      els.bookTitleEl.textContent = state.activeBook.author
        ? `${state.activeBook.title} — ${state.activeBook.author}`
        : state.activeBook.title;
    }
  }

  if (updateHash) {
    if (isCatalog && window.location.hash !== CATALOG_HASH) {
      window.history.pushState(
        { bookId: state.activeBook?.id || null, viewMode: "catalog" },
        "",
        `${window.location.pathname}${window.location.search}${CATALOG_HASH}`
      );
    } else if (!isCatalog && window.location.hash === CATALOG_HASH) {
      window.history.pushState(
        { bookId: state.activeBook?.id || null, viewMode: "reader" },
        "",
        `${window.location.pathname}${window.location.search}`
      );
    }
  }
}

function renderSettingsBar(container) {
  const bar = document.createElement("section");
  bar.className = "catalog-settings";
  bar.setAttribute("aria-label", "設定");

  const label = document.createElement("span");
  label.className = "catalog-settings-label";
  label.textContent = "設定";

  const speechBtn = document.createElement("button");
  speechBtn.type = "button";
  speechBtn.className = "speech-toggle-btn";
  const syncLabel = () => {
    speechBtn.textContent = speechEnabled ? "発音音声: ON" : "発音音声: OFF";
    speechBtn.setAttribute("aria-pressed", String(speechEnabled));
  };
  syncLabel();

  speechBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    speechEnabled = !speechEnabled;
    saveSpeechEnabled(speechEnabled);
    if (!speechEnabled && typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
    syncLabel();
  });

  bar.appendChild(label);
  bar.appendChild(speechBtn);
  container.appendChild(bar);
}

function renderCatalog() {
  const els = getElements();
  if (!els.catalogEl) return;

  els.catalogEl.textContent = "";

  for (const book of state.books) {
    const card = document.createElement("article");
    card.className = "shelf-card";
    if (state.activeBook && state.activeBook.id === book.id) {
      card.classList.add("is-current");
    }

    const metaRow = document.createElement("div");
    metaRow.className = "shelf-meta";

    if (book.era) {
      const eraBadge = document.createElement("span");
      eraBadge.className = "shelf-badge";
      eraBadge.textContent = book.era;
      metaRow.appendChild(eraBadge);
    }

    if (book.length) {
      const lenBadge = document.createElement("span");
      lenBadge.className = "shelf-badge";
      lenBadge.textContent = book.length;
      metaRow.appendChild(lenBadge);
    }

    if (metaRow.childNodes.length > 0) {
      card.appendChild(metaRow);
    }

    const titleEl = document.createElement("h2");
    titleEl.className = "shelf-title";
    titleEl.textContent = book.title;
    card.appendChild(titleEl);

    if (book.author) {
      const authorEl = document.createElement("p");
      authorEl.className = "shelf-author";
      authorEl.textContent = book.author;
      card.appendChild(authorEl);
    }

    if (book.sourceNote) {
      const noteEl = document.createElement("p");
      noteEl.className = "shelf-note";
      noteEl.textContent = book.sourceNote;
      card.appendChild(noteEl);
    }

    const actionRow = document.createElement("div");
    actionRow.className = "shelf-actions";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "shelf-open-btn";
    openBtn.textContent =
      state.activeBook && state.activeBook.id === book.id ? "続きを読む" : "読み始める";

    const startReading = async () => {
      setViewMode("reader", { updateHash: true });
      await openBook(book.id, { pushUrl: true });
    };

    openBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await startReading();
    });

    card.addEventListener("click", async () => {
      await startReading();
    });

    actionRow.appendChild(openBtn);
    card.appendChild(actionRow);
    els.catalogEl.appendChild(card);
  }

  renderSettingsBar(els.catalogEl);
}

function tokenizeText(text) {
  const matches = text.match(TOKEN_RE);
  return matches ? matches : [];
}

function parseBoldAndCleanText(rawText) {
  const boldTokenIndices = new Set();
  const parts = rawText.split("**");
  let cleanText = "";
  let tokenOffset = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const partTokens = tokenizeText(part);
    const isBoldSection = i % 2 === 1 && i < parts.length - 1;

    if (isBoldSection) {
      for (let j = 0; j < partTokens.length; j++) {
        boldTokenIndices.add(tokenOffset + j);
      }
    }

    cleanText += part;
    tokenOffset += partTokens.length;
  }

  return { cleanText, boldTokenIndices };
}

function buildPages(tokens, targetWordsPerPage = TARGET_WORDS_PER_PAGE) {
  const pages = [];
  if (!tokens.length) {
    return [{ startIdx: 0, endIdx: 0, wordCount: 0 }];
  }

  let startIdx = 0;
  let wordCount = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (WORD_RE.test(tok)) {
      wordCount++;
    }

    const isLastToken = i === tokens.length - 1;
    const isParagraphBreak =
      /^\r?\n\s*\r?\n/.test(tok) ||
      (tok.includes("\n") && i + 1 < tokens.length && /^\r?\n/.test(tokens[i + 1]));

    if (
      (wordCount >= targetWordsPerPage && isParagraphBreak) ||
      wordCount >= targetWordsPerPage + 80 ||
      isLastToken
    ) {
      pages.push({
        startIdx,
        endIdx: i + 1,
        wordCount,
      });
      startIdx = i + 1;
      wordCount = 0;
    }
  }

  if (startIdx < tokens.length) {
    pages.push({
      startIdx,
      endIdx: tokens.length,
      wordCount,
    });
  }

  return pages;
}

function isSentenceBoundary(tokens, idx) {
  const tok = tokens[idx];
  if (!tok) return false;

  if (/^\r?\n\s*\r?\n/.test(tok)) {
    return true;
  }

  if (!SENTENCE_END_RE.test(tok)) {
    return false;
  }

  let prevWord = "";
  for (let p = idx; p >= 0; p--) {
    if (WORD_RE.test(tokens[p])) {
      prevWord = tokens[p];
      break;
    }
    if (!SENTENCE_END_RE.test(tokens[p]) && !SENTENCE_CLOSER_RE.test(tokens[p])) {
      break;
    }
  }
  if (prevWord && COMMON_ABBR_RE.test(prevWord)) {
    return false;
  }

  let cursor = idx + 1;
  while (cursor < tokens.length && SENTENCE_CLOSER_RE.test(tokens[cursor])) {
    cursor++;
  }

  if (cursor >= tokens.length) {
    return true;
  }

  return /^\s+$/.test(tokens[cursor]);
}

function splitRangeIntoSentences(startIdx, endIdx) {
  const ranges = [];
  const safeStart = Math.max(0, startIdx);
  const safeEnd = Math.min(state.tokens.length, endIdx);
  if (safeStart >= safeEnd) return ranges;

  let sentStart = safeStart;

  for (let i = safeStart; i < safeEnd; i++) {
    if (!isSentenceBoundary(state.tokens, i)) continue;

    let sentEnd = i + 1;
    while (sentEnd < safeEnd && SENTENCE_CLOSER_RE.test(state.tokens[sentEnd])) {
      sentEnd++;
    }

    if (sentStart < sentEnd) {
      ranges.push({ startIdx: sentStart, endIdx: sentEnd });
      sentStart = sentEnd;
      i = sentEnd - 1;
    }
  }

  if (sentStart < safeEnd) {
    ranges.push({ startIdx: sentStart, endIdx: safeEnd });
  }

  return ranges;
}

function createTokenElement(token, tokenIndex, isBold = false) {
  if (/^\s+$/.test(token)) {
    return document.createTextNode(token);
  }

  if (!WORD_RE.test(token)) {
    const span = document.createElement("span");
    span.className = isBold ? "punct is-bold" : "punct";
    span.textContent = token;
    return span;
  }

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = isBold ? "word-token is-bold" : "word-token";
  btn.textContent = token;
  btn.dataset.tokenIndex = String(tokenIndex);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (longPressState.didLongPress || Date.now() < longPressState.suppressClickUntil) {
      longPressState.didLongPress = false;
      clearTextSelection();
      e.preventDefault();
      return;
    }
    toggleGlossForToken(btn, token, tokenIndex);
  });

  return btn;
}

function appendTokensIntoBlock(container, startIdx, endIdx) {
  const safeStart = Math.max(0, startIdx);
  const safeEnd = Math.min(state.tokens.length, endIdx);
  const sentences = splitRangeIntoSentences(safeStart, safeEnd);

  let cursor = safeStart;

  for (const sent of sentences) {
    while (cursor < sent.startIdx) {
      const tok = state.tokens[cursor];
      if (/^\s+$/.test(tok)) {
        container.appendChild(document.createTextNode(tok));
      } else {
        const isBold = state.boldTokenIndices ? state.boldTokenIndices.has(cursor) : false;
        container.appendChild(createTokenElement(tok, cursor, isBold));
      }
      cursor++;
    }

    const sentSpan = document.createElement("span");
    sentSpan.className = "sentence";

    for (let i = sent.startIdx; i < sent.endIdx; i++) {
      const isBold = state.boldTokenIndices ? state.boldTokenIndices.has(i) : false;
      sentSpan.appendChild(createTokenElement(state.tokens[i], i, isBold));
    }

    container.appendChild(sentSpan);
    cursor = sent.endIdx;
  }

  while (cursor < safeEnd) {
    const tok = state.tokens[cursor];
    if (/^\s+$/.test(tok)) {
      container.appendChild(document.createTextNode(tok));
    } else {
      const isBold = state.boldTokenIndices ? state.boldTokenIndices.has(cursor) : false;
      container.appendChild(createTokenElement(tok, cursor, isBold));
    }
    cursor++;
  }
}

function renderBlocksForPage(container, pageStartIdx, pageEndIdx) {
  container.textContent = "";
  const blocks = state.blocks || [];

  for (const block of blocks) {
    if (typeof block.token_start !== "number" || typeof block.token_end !== "number") {
      continue;
    }
    if (block.token_end <= pageStartIdx || block.token_start >= pageEndIdx) {
      continue;
    }

    const sliceStart = Math.max(block.token_start, pageStartIdx);
    const sliceEnd = Math.min(block.token_end, pageEndIdx);
    if (sliceStart >= sliceEnd) continue;

    if (block.kind === "heading") {
      const level = typeof block.level === "number" && block.level > 0 ? block.level : 2;
      const tag = level <= 2 ? "h2" : "h3";
      const headingEl = document.createElement(tag);
      headingEl.className = tag === "h2" ? "chapter-heading" : "sub-heading";
      appendTokensIntoBlock(headingEl, sliceStart, sliceEnd);
      container.appendChild(headingEl);
    } else {
      const pEl = document.createElement("p");
      pEl.className = "body-paragraph";
      appendTokensIntoBlock(pEl, sliceStart, sliceEnd);
      container.appendChild(pEl);
    }
  }
}

function updatePaginationUI() {
  const els = getElements();
  const totalPages = Math.max(1, state.pages.length);
  const current = Math.min(Math.max(1, state.currentPage), totalPages);

  for (const totalEl of els.pageTotals) {
    totalEl.textContent = String(totalPages);
  }
  for (const inputEl of els.pageInputs) {
    inputEl.min = "1";
    inputEl.max = String(totalPages);
    inputEl.value = String(current);
  }
  for (const prevBtn of els.prevBtns) {
    prevBtn.disabled = current <= 1;
  }
  for (const nextBtn of els.nextBtns) {
    nextBtn.disabled = current >= totalPages;
  }
}

function renderPage(pageNumber, { resetScroll = true } = {}) {
  const els = getElements();
  if (!els.readerEl) return;

  const totalPages = Math.max(1, state.pages.length);
  const clamped = Math.min(Math.max(1, Number(pageNumber) || 1), totalPages);
  state.currentPage = clamped;

  if (state.activeBook && state.activeBook.id) {
    savePageForBook(state.activeBook.id, clamped);
  }

  const { startIdx, endIdx } = state.pages[clamped - 1] || {
    startIdx: 0,
    endIdx: state.tokens.length,
  };

  if (Array.isArray(state.blocks) && state.blocks.length > 0) {
    renderBlocksForPage(els.readerEl, startIdx, endIdx);
  } else {
    els.readerEl.textContent = "";
    let paraStart = startIdx;

    for (let i = startIdx; i < endIdx; i++) {
      const tok = state.tokens[i];
      const isDoubleNewline = /^\r?\n\s*\r?\n/.test(tok);
      const isLast = i === endIdx - 1;

      if (isDoubleNewline || isLast) {
        const paraEnd = isDoubleNewline ? i : i + 1;
        if (paraStart < paraEnd) {
          const pEl = document.createElement("p");
          pEl.className = "body-paragraph";
          appendTokensIntoBlock(pEl, paraStart, paraEnd);
          els.readerEl.appendChild(pEl);
        }
        paraStart = i + 1;
      }
    }
  }

  updatePaginationUI();
  if (resetScroll) {
    els.readerEl.scrollTop = 0;
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

async function fetchBlocksIfAvailable(book) {
  const blocksUrl = resolveBlocksUrl(book);
  if (!blocksUrl) return null;

  try {
    const res = await fetch(blocksUrl, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && Array.isArray(data.blocks)) {
      return data.blocks;
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function openBook(bookId, { pushUrl = false, page = null } = {}) {
  const els = getElements();
  const book = resolveBookById(bookId) || state.books[0];
  if (!book) {
    if (els.readerEl) {
      els.readerEl.textContent = "表示できる作品が見つかりませんでした。";
    }
    return;
  }

  state.activeBook = book;
  saveBookId(book.id);
  renderCatalog();

  if (els.bookTitleEl) {
    els.bookTitleEl.textContent = book.author ? `${book.title} — ${book.author}` : book.title;
  }
  if (els.sourceNoteEl) {
    els.sourceNoteEl.textContent =
      book.sourceNote || `${book.title}${book.author ? ` (${book.author})` : ""}`;
  }
  if (state.viewMode === "reader") {
    document.title = `${book.title} | English Novel Reader`;
  } else {
    document.title = CATALOG_PAGE_TITLE;
    if (els.bookTitleEl) {
      els.bookTitleEl.textContent = CATALOG_PAGE_TITLE;
    }
  }

  if (pushUrl) {
    setBookIdInUrl(book.id, { replace: false });
  }

  if (translator && typeof translator.setGlossJsonUrl === "function") {
    translator.setGlossJsonUrl(book.glossUrl || null);
    translator.loadPrebuiltGlosses();
  }

  if (els.readerEl) {
    els.readerEl.textContent = "本文を読み込んでいます...";
  }

  const [textRes, blocks] = await Promise.all([
    fetch(book.textUrl, { cache: "no-store" }),
    fetchBlocksIfAvailable(book),
  ]);

  if (!textRes.ok) {
    if (els.readerEl) {
      els.readerEl.textContent = `本文の読み込みに失敗しました（HTTP ${textRes.status}）。`;
    }
    return;
  }

  const rawText = await textRes.text();
  const { cleanText, boldTokenIndices } = parseBoldAndCleanText(rawText);
  state.novelText = cleanText;
  state.tokens = tokenizeText(cleanText);
  state.boldTokenIndices = boldTokenIndices;
  state.blocks = blocks;
  state.pages = buildPages(state.tokens, TARGET_WORDS_PER_PAGE);

  const targetPage =
    typeof page === "number" && page >= 1 ? page : getSavedPageForBook(book.id);
  renderPage(targetPage, { resetScroll: true });
}

async function loadCatalog() {
  const res = await fetch("./data/books.json", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`books.json の読み込みに失敗しました（HTTP ${res.status}）`);
  }
  const data = await res.json();
  const books = Array.isArray(data.books) ? data.books : [];
  state.books = books;
  return {
    books,
    defaultBookId: data.defaultBookId || (books[0] && books[0].id) || null,
  };
}

async function tryLockPortrait() {
  try {
    if (
      typeof screen !== "undefined" &&
      screen.orientation &&
      typeof screen.orientation.lock === "function"
    ) {
      await screen.orientation.lock("portrait");
    }
  } catch (_) {}
}

function bindEvents() {
  const els = getElements();

  document.addEventListener(
    "touchstart",
    (e) => {
      if (state.viewMode !== "reader") return;
      if (!e.touches || e.touches.length !== 1) {
        clearLongPressTimer();
        return;
      }
      const sentenceEl = e.target.closest(".sentence");
      if (!sentenceEl) {
        clearLongPressTimer();
        return;
      }

      const touch = e.touches[0];
      clearLongPressTimer();
      longPressState.didLongPress = false;
      longPressState.startX = touch.clientX;
      longPressState.startY = touch.clientY;
      longPressState.targetSentence = sentenceEl;

      longPressState.timerId = window.setTimeout(() => {
        const target = longPressState.targetSentence;
        if (!target || !target.isConnected) return;
        longPressState.didLongPress = true;
        longPressState.suppressClickUntil = Date.now() + 600;
        handleLongPressSentence(target);
      }, LONG_PRESS_MS);
    },
    { passive: true }
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (longPressState.timerId === null || !e.touches || e.touches.length !== 1) {
        return;
      }
      const touch = e.touches[0];
      const dx = Math.abs(touch.clientX - longPressState.startX);
      const dy = Math.abs(touch.clientY - longPressState.startY);
      if (dx > LONG_PRESS_MOVE_THRESHOLD || dy > LONG_PRESS_MOVE_THRESHOLD) {
        clearLongPressTimer();
      }
    },
    { passive: true }
  );

  let lastTouchEndTime = 0;
  document.addEventListener(
    "touchend",
    (e) => {
      if (longPressState.timerId !== null) {
        clearLongPressTimer();
      }
      if (longPressState.didLongPress) {
        clearTextSelection();
        window.setTimeout(clearTextSelection, 30);
      }
      if (!e.target.closest(".word-token")) return;
      const now = Date.now();
      if (now - lastTouchEndTime <= 300) {
        e.preventDefault();
      }
      lastTouchEndTime = now;
    },
    { passive: false }
  );

  document.addEventListener(
    "touchcancel",
    () => {
      if (longPressState.timerId !== null) {
        clearLongPressTimer();
      }
      if (longPressState.didLongPress) {
        clearTextSelection();
      }
    },
    { passive: true }
  );

  let rotateTimer = null;
  function handleOrientationShift() {
    tryLockPortrait();
    if (state.viewMode !== "reader" || !state.activeBook) return;
    window.clearTimeout(rotateTimer);
    rotateTimer = window.setTimeout(() => {
      const maxPrevScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const prevRatio = maxPrevScroll > 0 ? window.scrollY / maxPrevScroll : 0;

      renderPage(state.currentPage, { resetScroll: false });

      requestAnimationFrame(() => {
        const maxNextScroll = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight
        );
        window.scrollTo({
          top: Math.round(maxNextScroll * prevRatio),
          behavior: "instant",
        });
      });
    }, 150);
  }

  window.addEventListener("orientationchange", handleOrientationShift);
  window.addEventListener("resize", handleOrientationShift);

  if (els.homeBtn) {
    els.homeBtn.addEventListener("click", () => {
      if (state.viewMode === "catalog") {
        setViewMode("reader", { updateHash: true });
      } else {
        renderCatalog();
        setViewMode("catalog", { updateHash: true });
      }
    });
  }

  for (const prevBtn of els.prevBtns) {
    prevBtn.addEventListener("click", () => {
      renderPage(state.currentPage - 1, { resetScroll: true });
    });
  }

  for (const nextBtn of els.nextBtns) {
    nextBtn.addEventListener("click", () => {
      renderPage(state.currentPage + 1, { resetScroll: true });
    });
  }

  for (const pageInput of els.pageInputs) {
    pageInput.addEventListener("change", (e) => {
      renderPage(e.target.value, { resetScroll: true });
    });
    pageInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        renderPage(e.target.value, { resetScroll: true });
      }
    });
  }

  window.addEventListener("popstate", async () => {
    const isCatalogHash = window.location.hash === CATALOG_HASH;
    const urlBookId = getBookIdFromUrl();
    const targetBookId =
      urlBookId || state.activeBook?.id || loadSavedBookId() || state.books[0]?.id;

    if (targetBookId && (!state.activeBook || state.activeBook.id !== targetBookId)) {
      await openBook(targetBookId, { pushUrl: false });
    }
    const shouldBeCatalog = isCatalogHash || !urlBookId;
    setViewMode(shouldBeCatalog ? "catalog" : "reader", { updateHash: false });
  });

  window.addEventListener("hashchange", () => {
    const isCatalogHash = window.location.hash === CATALOG_HASH;
    setViewMode(isCatalogHash ? "catalog" : "reader", { updateHash: false });
  });
}

async function init() {
  bindEvents();
  tryLockPortrait();

  try {
    const { books, defaultBookId } = await loadCatalog();
    if (!books.length) {
      const els = getElements();
      if (els.readerEl) {
        els.readerEl.textContent = "books.json に作品が登録されていません。";
      }
      return;
    }

    const urlBookId = getBookIdFromUrl();
    const savedBookId = loadSavedBookId();
    const targetBookId =
      resolveBookById(urlBookId)?.id ||
      resolveBookById(savedBookId)?.id ||
      resolveBookById(defaultBookId)?.id ||
      books[0].id;

    await openBook(targetBookId, { pushUrl: false });

    const startsInCatalog = !urlBookId || window.location.hash === CATALOG_HASH;
    renderCatalog();
    setViewMode(startsInCatalog ? "catalog" : "reader", { updateHash: false });
  } catch (err) {
    const els = getElements();
    if (els.readerEl) {
      els.readerEl.textContent = `初期化エラー: ${err.message}`;
    }
  }
}

document.addEventListener("DOMContentLoaded", init);