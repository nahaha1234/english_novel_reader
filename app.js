const translator = new GlossTranslator({
  glossJsonUrl: "./data/christmas_carol_ja.json",
  apiEndpoint: "/api/translate",
});

// Python 側と同じトークン分割ルール
const TOKEN_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+/g;
const WORD_RE = /^[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*$/;

const CHARS_PER_PAGE = 1800;

const state = {
  fullText: "",
  tokens: [],
  tokenOffsets: [], // 各トークンの全文中の開始文字位置
  pages: [],        // 各ページに含まれるトークンインデックスの範囲 { startIdx, endIdx }
  currentPage: 1,
};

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
      // 改行や句読点の切れ目で区切れるなら少し調整
      let endIdx = i + 1;
      if (!isLast) {
        for (let look = i; look > startIdx && i - look < 25; look--) {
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

function ensurePopupElement() {
  let popup = document.getElementById("glossPopup");
  if (popup) return popup;

  popup = document.createElement("div");
  popup.id = "glossPopup";
  popup.className = "gloss-popup";
  popup.hidden = true;
  popup.style.cssText = [
    "position: fixed",
    "left: 50%",
    "bottom: 20px",
    "transform: translateX(-50%)",
    "max-width: min(92vw, 520px)",
    "padding: 12px 16px",
    "border-radius: 10px",
    "background: rgba(24, 24, 27, 0.96)",
    "color: #fff",
    "box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25)",
    "z-index: 1000",
    "font-size: 14px",
    "line-height: 1.5",
  ].join(";");

  popup.addEventListener("click", () => {
    popup.hidden = true;
  });

  document.body.appendChild(popup);
  return popup;
}

function showGlossPopup(word, gloss, source = "") {
  const popup = ensurePopupElement();
  popup.textContent = "";

  const wordEl = document.createElement("strong");
  wordEl.textContent = word;

  const sepEl = document.createTextNode(" : ");

  const glossEl = document.createElement("span");
  glossEl.textContent = gloss || "訳語を取得できませんでした";

  popup.appendChild(wordEl);
  popup.appendChild(sepEl);
  popup.appendChild(glossEl);

  if (source) {
    const metaEl = document.createElement("small");
    metaEl.style.cssText = "display: block; margin-top: 4px; opacity: 0.7; font-size: 11px;";
    metaEl.textContent = `source: ${source}`;
    popup.appendChild(metaEl);
  }

  popup.hidden = false;
}

function getContextAroundToken(tokenIndex) {
  const charPos = state.tokenOffsets[tokenIndex] ?? 0;
  const start = Math.max(0, charPos - 120);
  const end = Math.min(state.fullText.length, charPos + 140);
  return state.fullText.slice(start, end);
}

async function handleWordClick(word, tokenIndex) {
  showGlossPopup(word, "読み込み中...");
  const context = getContextAroundToken(tokenIndex);

  try {
    const { gloss, source } = await translator.translateToken({
      word,
      context,
      tokenIndex,
    });
    showGlossPopup(word, gloss, source);
  } catch (err) {
    console.error(err);
    showGlossPopup(word, "");
  }
}

function renderPage(container, pageNumber) {
  const clamped = Math.min(Math.max(1, pageNumber), state.pages.length);
  state.currentPage = clamped;

  const { startIdx, endIdx } = state.pages[clamped - 1];
  container.textContent = "";

  const fragment = document.createDocumentFragment();
  for (let idx = startIdx; idx < endIdx; idx++) {
    const tok = state.tokens[idx];
    if (WORD_RE.test(tok)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "word-token";
      btn.textContent = tok;
      btn.dataset.tokenIndex = String(idx);
      btn.addEventListener("click", () => handleWordClick(tok, idx));
      fragment.appendChild(btn);
    } else {
      fragment.appendChild(document.createTextNode(tok));
    }
  }

  container.appendChild(fragment);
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
  const prevBtn = document.getElementById("prevPageBtn");
  const nextBtn = document.getElementById("nextPageBtn");
  const pageInput = document.getElementById("pageInput");

  prevBtn?.addEventListener("click", () => {
    if (state.currentPage > 1) {
      renderPage(container, state.currentPage - 1);
      container.scrollTop = 0;
    }
  });

  nextBtn?.addEventListener("click", () => {
    if (state.currentPage < state.pages.length) {
      renderPage(container, state.currentPage + 1);
      container.scrollTop = 0;
    }
  });

  pageInput?.addEventListener("change", () => {
    const target = Number.parseInt(pageInput.value, 10);
    if (!Number.isNaN(target)) {
      renderPage(container, target);
      container.scrollTop = 0;
    } else {
      pageInput.value = String(state.currentPage);
    }
  });
}

async function initReader(novelText, container) {
  state.fullText = novelText;
  state.tokens = novelText.match(TOKEN_RE) || [];
  state.tokenOffsets = buildTokenOffsets(novelText, state.tokens);
  state.pages = buildPages(novelText, state.tokens, state.tokenOffsets);

  await translator.loadPrebuiltGlosses();
  bindPaginationEvents(container);
  renderPage(container, 1);
}

document.addEventListener("DOMContentLoaded", async () => {
  const container = document.getElementById("reader");
  if (!container) return;

  container.textContent = "Loading...";

  try {
    const res = await fetch("./data/christmas_carol.txt", { cache: "force-cache" });
    if (!res.ok) {
      throw new Error(`Failed to load text: ${res.status}`);
    }
    const novelText = await res.text();
    await initReader(novelText, container);
  } catch (err) {
    console.error(err);
    container.textContent = "本文を読み込めませんでした。";
  }
});