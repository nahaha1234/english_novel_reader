const translator = new GlossTranslator({
  glossJsonUrl: "./data/christmas_carol_ja.json",
});

// Python 側と同じトークン分割ルール
const TOKEN_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+/g;
const WORD_RE = /^[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*$/;

const CHARS_PER_PAGE = 1800;

const FALLBACK_BOOKS = [
  {
    id: "christmas_carol",
    title: "A Christmas Carol",
    author: "Charles Dickens",
    textUrl: "./data/christmas_carol.txt",
    glossUrl: "./data/christmas_carol_ja.json",
    sourceNote: "Text from Project Gutenberg (Public Domain). Glosses pre-generated.",
  },
  {
    id: "animal_farm",
    title: "Animal Farm",
    author: "George Orwell",
    textUrl: "./data/animal_farm.txt",
    glossUrl: "./data/animal_farm_ja.json",
    sourceNote: "Text from Project Gutenberg (Public Domain). Glosses pre-generated.",
  },
];

const HEADING_PREFIX_RE =
  /^(?:STAVE|CHAPTER|PART|BOOK|ACT|PROLOGUE|EPILOGUE|SECTION)\b/i;

const state = {
  booksList: [],
  booksMap: {},
  defaultBookId: "christmas_carol",
  viewMode: "catalog", // "catalog" | "reader"
  bookId: null,
  fullText: "",
  tokens: [],
  tokenOffsets: [], // 各トークンの全文中の開始文字位置
  pages: [],        // 各ページに含まれるトークンインデックスの範囲 { startIdx, endIdx }
  currentPage: 1,
  eventsBound: false,
};

async function loadBooksConfig() {
  if (state.booksList.length > 0) return state.booksList;

  try {
    const res = await fetch("./data/books.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`Failed to load books.json: ${res.status}`);
    const data = await res.json();
    const list =
      Array.isArray(data.books) && data.books.length > 0 ? data.books : FALLBACK_BOOKS;
    state.booksList = list;
    state.booksMap = Object.fromEntries(list.filter((b) => b && b.id).map((b) => [b.id, b]));
    state.defaultBookId =
      data.defaultBookId && state.booksMap[data.defaultBookId]
        ? data.defaultBookId
        : list[0]?.id || "christmas_carol";
    return list;
  } catch (err) {
    console.warn("Using fallback books list:", err);
    state.booksList = FALLBACK_BOOKS;
    state.booksMap = Object.fromEntries(FALLBACK_BOOKS.map((b) => [b.id, b]));
    state.defaultBookId = "christmas_carol";
    return FALLBACK_BOOKS;
  }
}

function getBookIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const queryBook = params.get("book");
  if (queryBook && Object.prototype.hasOwnProperty.call(state.booksMap, queryBook)) {
    return queryBook;
  }
  return null;
}

function setUrlBookParam(bookIdOrNull) {
  const url = new URL(window.location.href);
  if (bookIdOrNull) {
    url.searchParams.set("book", bookIdOrNull);
  } else {
    url.searchParams.delete("book");
  }
  window.history.replaceState({}, "", url.toString());
}

function populateBookSelect(selectedValue = "") {
  const selectEl = document.getElementById("bookSelect");
  if (!selectEl) return;

  if (selectEl.options.length !== state.booksList.length + 1) {
    selectEl.textContent = "";

    const catalogOpt = document.createElement("option");
    catalogOpt.value = "";
    catalogOpt.textContent = "目次（作品一覧）";
    selectEl.appendChild(catalogOpt);

    for (const book of state.booksList) {
      const opt = document.createElement("option");
      opt.value = book.id;
      opt.textContent = book.author ? `${book.title} — ${book.author}` : book.title;
      selectEl.appendChild(opt);
    }
  }

  selectEl.value = selectedValue;
}

function setViewMode(mode) {
  state.viewMode = mode;
  const catalogEl = document.getElementById("catalog");
  const readerEl = document.getElementById("reader");
  const pageNavEl = document.getElementById("pageNav");

  const isReader = mode === "reader";
  if (catalogEl) catalogEl.hidden = isReader;
  if (readerEl) readerEl.hidden = !isReader;
  if (pageNavEl) pageNavEl.hidden = !isReader;
}

function renderCatalog() {
  setViewMode("catalog");
  state.bookId = null;

  document.title = "目次 — English Novel Reader";
  const bookTitleEl = document.getElementById("bookTitle");
  if (bookTitleEl) bookTitleEl.textContent = "作品一覧（目次）";

  populateBookSelect("");

  const sourceNoteEl = document.getElementById("sourceNote");
  if (sourceNoteEl) {
    sourceNoteEl.textContent = "読みたい作品を選ぶとリーダー画面を開きます。";
  }

  const catalogEl = document.getElementById("catalog");
  if (!catalogEl) return;

  catalogEl.textContent = "";

  const heading = document.createElement("h1");
  heading.className = "catalog-heading";
  heading.textContent = "目次";
  catalogEl.appendChild(heading);

  const listEl = document.createElement("div");
  listEl.className = "catalog-list";

  for (const book of state.booksList) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "book-card";

    const titleEl = document.createElement("div");
    titleEl.className = "book-card-title";
    titleEl.textContent = book.title;

    const authorEl = document.createElement("div");
    authorEl.className = "book-card-author";
    authorEl.textContent = book.author || "";

    const noteEl = document.createElement("div");
    noteEl.className = "book-card-note";
    noteEl.textContent = book.sourceNote || "";

    card.appendChild(titleEl);
    if (book.author) card.appendChild(authorEl);
    if (book.sourceNote) card.appendChild(noteEl);

    card.addEventListener("click", async () => {
      setUrlBookParam(book.id);
      await openBook(book.id);
    });

    listEl.appendChild(card);
  }

  catalogEl.appendChild(listEl);
}

function applyBookMetadata(book) {
  const displayTitle = book.author ? `${book.title} — ${book.author}` : book.title;
  document.title = `${displayTitle} — English Novel Reader`;

  const bookTitleEl = document.getElementById("bookTitle");
  if (bookTitleEl) bookTitleEl.textContent = displayTitle;

  populateBookSelect(book.id);

  const sourceNoteEl = document.getElementById("sourceNote");
  if (sourceNoteEl && book.sourceNote) {
    sourceNoteEl.textContent = book.sourceNote;
  }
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

function isLikelyHeadingLine(lineText) {
  const trimmed = lineText.trim();
  if (!trimmed || trimmed.length > 70) return false;
  if (/[.!?:;]$/.test(trimmed)) return false;

  if (HEADING_PREFIX_RE.test(trimmed)) {
    return true;
  }

  const letters = trimmed.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 3 && letters === letters.toUpperCase()) {
    return true;
  }

  const words = trimmed.split(/\s+/);
  if (
    words.length >= 1 &&
    words.length <= 7 &&
    !/\b(?:was|were|had|has|have|is|are|went|came|said)\b/i.test(trimmed)
  ) {
    return true;
  }

  return false;
}

// トークン範囲 [startIdx, endIdx) を単一改行（\r?\n）ごとの範囲 [{ start, end, text }] に分割する
function splitRangeBySingleNewline(startIdx, endIdx) {
  const lines = [];
  let lineStart = startIdx;

  for (let i = startIdx; i < endIdx; i++) {
    if (/\r?\n/.test(state.tokens[i])) {
      lines.push({
        start: lineStart,
        end: i,
        text: state.tokens.slice(lineStart, i).join(""),
      });
      lineStart = i + 1;
    }
  }

  if (lineStart < endIdx) {
    lines.push({
      start: lineStart,
      end: endIdx,
      text: state.tokens.slice(lineStart, endIdx).join(""),
    });
  }

  return lines;
}

function renderSegment(container, segStart, segEnd, getCurrentPara, setCurrentPara) {
  if (segStart >= segEnd) return;

  const lines = splitRangeBySingleNewline(segStart, segEnd);
  let idx = 0;
  let headingCount = 0;

  while (idx < lines.length) {
    const line = lines[idx];
    const trimmed = line.text.trim();

    if (!trimmed) {
      idx++;
      continue;
    }

    const wordCount = trimmed.split(/\s+/).length;
    const canBeHeading =
      (headingCount === 0 && isLikelyHeadingLine(trimmed)) ||
      (headingCount > 0 &&
        headingCount < 3 &&
        trimmed.length <= 60 &&
        !/[.!?:;]$/.test(trimmed) &&
        wordCount <= 7);

    if (!canBeHeading) {
      break;
    }

    const currentPara = getCurrentPara();
    if (currentPara) {
      container.appendChild(currentPara);
      setCurrentPara(null);
    }

    const tag = headingCount === 0 ? "h2" : "h3";
    const headingEl = document.createElement(tag);
    headingEl.className = headingCount === 0 ? "chapter-heading" : "sub-heading";
    appendTokensIntoBlock(headingEl, line.start, line.end);
    container.appendChild(headingEl);

    headingCount++;
    idx++;
  }

  if (idx < lines.length) {
    const restStart = lines[idx].start;
    const restEnd = segEnd;
    const restText = state.tokens.slice(restStart, restEnd).join("");

    if (restText.trim().length > 0) {
      let para = getCurrentPara();
      if (!para) {
        para = document.createElement("p");
        setCurrentPara(para);
      }
      appendTokensIntoBlock(para, restStart, restEnd);
    }
  }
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

function renderPage(pageNumber) {
  const container = document.getElementById("reader");
  if (!container) return;

  const clamped = Math.min(Math.max(1, pageNumber), state.pages.length);
  state.currentPage = clamped;

  const { startIdx, endIdx } = state.pages[clamped - 1];
  container.textContent = "";

  let segStart = startIdx;
  let currentPara = null;
  const getCurrentPara = () => currentPara;
  const setCurrentPara = (el) => {
    currentPara = el;
  };

  for (let i = startIdx; i < endIdx; i++) {
    const tok = state.tokens[i];
    if (/\n\s*\n/.test(tok)) {
      renderSegment(container, segStart, i, getCurrentPara, setCurrentPara);
      if (currentPara) {
        container.appendChild(currentPara);
        currentPara = null;
      }
      segStart = i + 1;
    }
  }

  renderSegment(container, segStart, endIdx, getCurrentPara, setCurrentPara);
  if (currentPara) {
    container.appendChild(currentPara);
  }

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

async function openBook(bookId) {
  await loadBooksConfig();
  const book = state.booksMap[bookId];
  if (!book) {
    renderCatalog();
    return;
  }

  state.bookId = book.id;
  setViewMode("reader");
  applyBookMetadata(book);
  translator.setGlossJsonUrl(book.glossUrl);

  const container = document.getElementById("reader");
  if (container) container.textContent = "Loading...";

  try {
    const res = await fetch(book.textUrl, { cache: "no-cache" });
    if (!res.ok) throw new Error(`Failed to load text: ${res.status}`);
    const novelText = await res.text();

    state.fullText = novelText;
    state.tokens = novelText.match(TOKEN_RE) || [];
    state.tokenOffsets = buildTokenOffsets(novelText, state.tokens);
    state.pages = buildPages(novelText, state.tokens, state.tokenOffsets);
    state.currentPage = 1;

    await translator.loadPrebuiltGlosses();
    renderPage(1);
  } catch (err) {
    console.error(err);
    if (container) container.textContent = "本文を読み込めませんでした。";
  }
}

function bindEvents() {
  if (state.eventsBound) return;
  state.eventsBound = true;

  document.getElementById("homeBtn")?.addEventListener("click", () => {
    setUrlBookParam(null);
    renderCatalog();
    window.scrollTo({ top: 0, behavior: "instant" });
  });

  document.getElementById("prevPageBtn")?.addEventListener("click", () => {
    if (state.viewMode === "reader" && state.currentPage > 1) {
      renderPage(state.currentPage - 1);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  });

  document.getElementById("nextPageBtn")?.addEventListener("click", () => {
    if (state.viewMode === "reader" && state.currentPage < state.pages.length) {
      renderPage(state.currentPage + 1);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  });

  document.getElementById("pageInput")?.addEventListener("change", (e) => {
    if (state.viewMode !== "reader") return;
    const target = Number.parseInt(e.target.value, 10);
    if (!Number.isNaN(target)) {
      renderPage(target);
      window.scrollTo({ top: 0, behavior: "instant" });
    } else {
      e.target.value = String(state.currentPage);
    }
  });

  document.getElementById("bookSelect")?.addEventListener("change", async (e) => {
    const val = e.target.value;
    if (!val) {
      setUrlBookParam(null);
      renderCatalog();
    } else if (Object.prototype.hasOwnProperty.call(state.booksMap, val)) {
      setUrlBookParam(val);
      await openBook(val);
    }
  });

  window.addEventListener("popstate", async () => {
    await loadBooksConfig();
    const bookId = getBookIdFromUrl();
    if (bookId) {
      await openBook(bookId);
    } else {
      renderCatalog();
    }
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  bindEvents();
  await loadBooksConfig();

  const initialBookId = getBookIdFromUrl();
  if (initialBookId) {
    await openBook(initialBookId);
  } else {
    renderCatalog();
  }
});