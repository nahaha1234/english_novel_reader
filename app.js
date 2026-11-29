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

const state = {
  booksList: [],
  booksMap: {},
  defaultBookId: "christmas_carol",
  viewMode: "catalog", // "catalog" | "reader"
  bookId: null,
  fullText: "",
  tokens: [],
  tokenOffsets: [],
  pages: [],
  currentPage: 1,
  eventsBound: false,
};

async function loadBooksConfig() {
  if (state.booksList.length > 0) return state.booksList;

  try {
    const res = await fetch("./data/books.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`Failed to load books.json: ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data.books) && data.books.length > 0 ? data.books : FALLBACK_BOOKS;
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