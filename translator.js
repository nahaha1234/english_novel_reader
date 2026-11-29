class GlossTranslator {
  constructor({ glossJsonUrl = "./data/christmas_carol_ja.json" } = {}) {
    this.glossJsonUrl = glossJsonUrl;
    this.tokens = null;
    this.glosses = null;
    this.runtimeCache = new Map();
  }

  setGlossJsonUrl(url) {
    if (this.glossJsonUrl !== url) {
      this.glossJsonUrl = url;
      this.tokens = null;
      this.glosses = null;
      this.runtimeCache.clear();
    }
  }

  async loadPrebuiltGlosses() {
    if (this.glosses) return true;
    try {
      const res = await fetch(this.glossJsonUrl, { cache: "force-cache" });
      if (!res.ok) return false;
      const data = await res.json();
      if (
        Array.isArray(data.tokens) &&
        Array.isArray(data.glosses) &&
        data.tokens.length === data.glosses.length
      ) {
        this.tokens = data.tokens;
        this.glosses = data.glosses;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async translateToken({ word, context, tokenIndex }) {
    // 1. 事前生成 JSON からインデックス一致で即取得
    if (
      typeof tokenIndex === "number" &&
      Array.isArray(this.glosses) &&
      tokenIndex >= 0 &&
      tokenIndex < this.glosses.length
    ) {
      const prebuilt = this.glosses[tokenIndex];
      if (typeof prebuilt === "string" && prebuilt.length > 0) {
        return { gloss: prebuilt, source: "prebuilt-json" };
      }
    }

    // 2. 実行中キャッシュを確認
    const cacheKey = `${tokenIndex ?? ""}::${word}::${context ?? ""}`; if (this.runtimeCache.has(cacheKey)) { return { gloss: this.runtimeCache.get(cacheKey), source: "memory-cache" }; }  // API は呼ばず、未登録の場合は空文字を返す return { gloss: "", source: "none" }; } }  window.GlossTranslator = GlossTranslator; ```  ### 3. `app.js` 全文  `BOOKS` 定義から対象作品のテキスト（`./data/animal_farm.txt`）と訳語 JSON（`./data/animal_farm_ja.json`）を読み込み、タイトル・フッター・URLクエリ（`?book=animal_farm`）を同期します。  ```javascript const BOOKS = { christmas_carol: { title: "A Christmas Carol — Charles Dickens", textUrl: "./data/christmas_carol.txt", glossJsonUrl: "./data/christmas_carol_ja.json", sourceHtml: 'Source: Project Gutenberg EBook #46 (<em>A Christmas Carol</em> by Charles Dickens). Public domain.', }, animal_farm: { title: "Animal Farm — George Orwell", textUrl: "./data/animal_farm.txt", glossJsonUrl: "./data/animal_farm_ja.json", sourceHtml: 'Source: <em>Animal Farm</em> by George Orwell.', }, };  const translator = new GlossTranslator({ glossJsonUrl: BOOKS.christmas_carol.glossJsonUrl, });  // Python 側と同じトークン分割ルール const TOKEN_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*\vert{}[^\sA-Za-z0-9]+\vert{}\s+/g; const WORD_RE = /^[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*$/;  const CHARS_PER_PAGE = 1800;  const state = { bookId: "christmas_carol", fullText: "", tokens: [], tokenOffsets: [], // 各トークンの全文中の開始文字位置 pages: [],        // 各ページに含まれるトークンインデックスの範囲 { startIdx, endIdx } currentPage: 1, eventsBound: false, };  function getInitialBookId() { const params = new URLSearchParams(window.location.search); const queryBook = params.get("book"); if (queryBook && Object.prototype.hasOwnProperty.call(BOOKS, queryBook)) { return queryBook; } return "christmas_carol"; }  function updateUrlBookParam(bookId) { const url = new URL(window.location.href); if (bookId === "christmas_carol") { url.searchParams.delete("book"); } else { url.searchParams.set("book", bookId); } window.history.replaceState({}, "", url.toString()); }  function applyBookMetadata(bookId) { const book = BOOKS[bookId] \vert{}\vert{} BOOKS.christmas_carol; document.title = `${book.title} — English Novel Reader`;

  const bookTitleEl = document.getElementById("bookTitle");
  if (bookTitleEl) bookTitleEl.textContent = book.title;

  const bookSelectEl = document.getElementById("bookSelect");
  if (bookSelectEl) bookSelectEl.value = bookId;

  const sourceNoteEl = document.getElementById("sourceNote");
  if (sourceNoteEl) sourceNoteEl.innerHTML = book.sourceHtml;
}

function buildTokenOffsets(fullText, tokens) {
  const offsets = [];
  let cursor = 0;
  for (const tok of tokens) {
    offsets.push(cursor);
    cursor += tok.length;
  }
  return offsets;
}

function buildPages(fullText, tokens, tokenOffsets, charsPerPage = CHARS_PER_PAGE) {
  if (tokens.length === 0) {
    return [{ startIdx: 0, endIdx: 0 }];
  }

  const pages = [];
  let startIdx = 0;
  let pageStartChar = 0;

  for (let i = 0; i < tokens.length; i++) {
    const endChar = tokenOffsets[i] + tokens[i].length;
    const isLast = i === tokens.length - 1;

    if (endChar - pageStartChar >= charsPerPage || isLast) {
      let endIdx = i + 1;
      if (!isLast) {
        for (let look = i; look > startIdx && i - look < 30; look--) {
          if (tokens[look].includes("\n") || [".", "!", "?"].includes(tokens[look])) {
            endIdx = look + 1;
            break;
          }
        }
      }
      pages.push({ startIdx, endIdx });
      startIdx = endIdx;
      pageStartChar = startIdx < tokens.length ? tokenOffsets[startIdx] : fullText.length;
      i = endIdx - 1;
    }
  }

  return pages.length > 0 ? pages : [{ startIdx: 0, endIdx: tokens.length }];
}

function classifyHeading(text) {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 60) return null;

  if (/^STAVE\s+[A-Z0-9IVX]+\.?$/i.test(trimmed)) {
    return "stave";
  }

  const letters = trimmed.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 3 && letters === letters.toUpperCase()) {
    return "section";
  }

  return null;
}

function setWordGloss(wordEl, glossText) {
  let glossEl = wordEl.querySelector(".gloss");
  if (!glossEl) {
    glossEl = document.createElement("span");
    glossEl.className = "gloss";
    wordEl.appendChild(glossEl);
  }
  glossEl.textContent = glossText;
}

function getContextAroundToken(tokenIndex) {
  const charPos = state.tokenOffsets[tokenIndex] ?? 0;
  const start = Math.max(0, charPos - 120);
  const end = Math.min(state.fullText.length, charPos + 140);
  return state.fullText.slice(start, end);
}

async function handleWordClick(word, tokenIndex, wordEl) {
  const existingGloss = wordEl.querySelector(".gloss");

  // すでにこの単語に訳が表示されている場合だけ消す
  if (existingGloss) {
    existingGloss.remove();
    return;
  }

  setWordGloss(wordEl, "…");
  const context = getContextAroundToken(tokenIndex);

  try {
    const { gloss } = await translator.translateToken({
      word,
      context,
      tokenIndex,
    });
    setWordGloss(wordEl, gloss || "—");
  } catch (err) {
    console.error(err);
    setWordGloss(wordEl, "—");
  }
}

function createTokenNode(tok, idx) {
  if (WORD_RE.test(tok)) {
    const span = document.createElement("span");
    span.className = "word";
    span.textContent = tok;
    span.dataset.tokenIndex = String(idx);
    span.addEventListener("click", (e) => {
      e.stopPropagation();
      handleWordClick(tok, idx, span);
    });
    return span;
  }
  return document.createTextNode(tok);
}

function appendTokensIntoBlock(blockEl, startIdx, endIdx) {
  const fragment = document.createDocumentFragment();
  for (let idx = startIdx; idx < endIdx; idx++) {
    fragment.appendChild(createTokenNode(state.tokens[idx], idx));
  }
  blockEl.appendChild(fragment);
}

function renderPage(container, pageNumber) {
  const clamped = Math.min(Math.max(1, pageNumber), state.pages.length);
  state.currentPage = clamped;

  const { startIdx, endIdx } = state.pages[clamped - 1];
  container.textContent = "";

  // ページ内のトークンを段落・見出し単位に分割して描画
  let segStart = startIdx;
  let currentPara = null;

  const flushParagraph = () => {
    if (currentPara) {
      container.appendChild(currentPara);
      currentPara = null;
    }
  };

  for (let i = startIdx; i < endIdx; i++) {
    const tok = state.tokens[i];
    const isParagraphBreak = /\n\s*\n/.test(tok);

    if (isParagraphBreak) {
      if (segStart < i) {
        const segText = state.tokens.slice(segStart, i).join("");
        const headingType = classifyHeading(segText);

        if (headingType === "stave") {
          flushParagraph();
          const h2 = document.createElement("h2");
          h2.className = "stave-heading";
          appendTokensIntoBlock(h2, segStart, i);
          container.appendChild(h2);
        } else if (headingType === "section") {
          flushParagraph();
          const h3 = document.createElement("h3");
          h3.className = "section-heading";
          appendTokensIntoBlock(h3, segStart, i);
          container.appendChild(h3);
        } else if (segText.trim().length > 0) {
          if (!currentPara) currentPara = document.createElement("p");
          appendTokensIntoBlock(currentPara, segStart, i);
        }
      }
      flushParagraph();
      segStart = i + 1;
    }
  }

  if (segStart < endIdx) {
    const segText = state.tokens.slice(segStart, endIdx).join("");
    const headingType = classifyHeading(segText);
    if (headingType === "stave") {
      flushParagraph();
      const h2 = document.createElement("h2");
      h2.className = "stave-heading";
      appendTokensIntoBlock(h2, segStart, endIdx);
      container.appendChild(h2);
    } else if (headingType === "section") {
      flushParagraph();
      const h3 = document.createElement("h3");
      h3.className = "section-heading";
      appendTokensIntoBlock(h3, segStart, endIdx);
      container.appendChild(h3);
    } else if (segText.trim().length > 0) {
      if (!currentPara) currentPara = document.createElement("p");
      appendTokensIntoBlock(currentPara, segStart, endIdx);
    }
  }

  flushParagraph();
  updatePaginationUI();
}

function updatePaginationUI() {
  const prevBtn = document.getElementById("prevPageBtn");
  const nextBtn = document.getElementById("nextPageBtn");
  const pageInput = document.getElementById("pageInput");
  const totalPagesEl = document.getElementById("totalPages");

  const total = state.pages.length;
  if (totalPagesEl) totalPagesEl.textContent = String(total);
  if (pageInput) {
    pageInput.max = String(total);
    pageInput.value = String(state.currentPage);
  }
  if (prevBtn) prevBtn.disabled = state.currentPage <= 1;
  if (nextBtn) nextBtn.disabled = state.currentPage >= total;
}

function bindPaginationEvents(container) {
  if (state.eventsBound) return;
  state.eventsBound = true;

  const prevBtn = document.getElementById("prevPageBtn");
  const nextBtn = document.getElementById("nextPageBtn");
  const pageInput = document.getElementById("pageInput");
  const bookSelect = document.getElementById("bookSelect");

  prevBtn?.addEventListener("click", () => {
    if (state.currentPage > 1) {
      renderPage(container, state.currentPage - 1);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  });

  nextBtn?.addEventListener("click", () => {
    if (state.currentPage < state.pages.length) {
      renderPage(container, state.currentPage + 1);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  });

  pageInput?.addEventListener("change", () => {
    const target = Number.parseInt(pageInput.value, 10);
    if (!Number.isNaN(target)) {
      renderPage(container, target);
      window.scrollTo({ top: 0, behavior: "instant" });
    } else {
      pageInput.value = String(state.currentPage);
    }
  });

  bookSelect?.addEventListener("change", async () => {
    const nextBookId = bookSelect.value;
    if (!Object.prototype.hasOwnProperty.call(BOOKS, nextBookId)) return;
    updateUrlBookParam(nextBookId);
    await loadAndRenderBook(nextBookId, container);
  });
}

async function initReader(novelText, container) {
  state.fullText = novelText;
  state.tokens = novelText.match(TOKEN_RE) || [];
  state.tokenOffsets = buildTokenOffsets(novelText, state.tokens);
  state.pages = buildPages(novelText, state.tokens, state.tokenOffsets);
  state.currentPage = 1;

  await translator.loadPrebuiltGlosses();
  bindPaginationEvents(container);
  renderPage(container, 1);
}

async function loadAndRenderBook(bookId, container) {
  const validBookId = Object.prototype.hasOwnProperty.call(BOOKS, bookId)
    ? bookId
    : "christmas_carol";
  const book = BOOKS[validBookId];

  state.bookId = validBookId;
  applyBookMetadata(validBookId);
  translator.setGlossJsonUrl(book.glossJsonUrl);
  container.textContent = "Loading...";

  try {
    const res = await fetch(book.textUrl, { cache: "force-cache" });
    if (!res.ok) {
      throw new Error(`Failed to load text: ${res.status}`);
    }
    const novelText = await res.text();
    await initReader(novelText, container);
  } catch (err) {
    console.error(err);
    container.textContent = "本文を読み込めませんでした。";
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("reader");
  if (!container) return;

  const initialBookId = getInitialBookId();
  await loadAndRenderBook(initialBookId, container);
});