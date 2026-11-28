const readerEl = document.getElementById("reader");
const prevBtn = document.getElementById("prevPageBtn");
const nextBtn = document.getElementById("nextPageBtn");
const pageInputEl = document.getElementById("pageInput");
const totalPagesEl = document.getElementById("totalPages");

let pages = [];
let currentPage = 1;

function splitIntoPages(text, charsPerPage = 1600) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();

  let chunks = normalized
    .split(/\n\s*\n+/)
    .map((b) => b.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  if (chunks.length <= 2) {
    chunks = normalized
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }

  if (chunks.length <= 2) {
    const hardChunks = [];
    for (let i = 0; i < normalized.length; i += charsPerPage) {
      hardChunks.push(normalized.slice(i, i + charsPerPage).replace(/\s+/g, " ").trim());
    }
    chunks = hardChunks.filter(Boolean);
  }

  const pagesOut = [];
  let current = [];
  let count = 0;

  for (const chunk of chunks) {
    if (count + chunk.length > charsPerPage && current.length > 0) {
      pagesOut.push(current);
      current = [chunk];
      count = chunk.length;
    } else {
      current.push(chunk);
      count += chunk.length;
    }
  }

  if (current.length > 0) {
    pagesOut.push(current);
  }

  return pagesOut;
}

function splitSentences(paragraph) {
  const matches = paragraph.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g);
  return matches ? matches.map((s) => s.trim()).filter(Boolean) : [paragraph];
}

function renderSentence(sentence) {
  const sentSpan = document.createElement("span");
  sentSpan.className = "sentence";
  sentSpan.dataset.sentence = sentence;

  const tokens = sentence.split(/(\s+)/);
  for (const token of tokens) {
    if (!token) continue;
    if (/^\s+$/.test(token)) {
      sentSpan.appendChild(document.createTextNode(token));
      continue;
    }

    const match = token.match(/^([^A-Za-z']*)([A-Za-z']+[^A-Za-z']*?)([^A-Za-z']*)$/);
    if (!match) {
      sentSpan.appendChild(document.createTextNode(token));
      continue;
    }

    const [, lead, core, trail] = match;
    if (lead) sentSpan.appendChild(document.createTextNode(lead));

    const wordSpan = document.createElement("span");
    wordSpan.className = "word";
    wordSpan.dataset.word = core;
    wordSpan.textContent = core;
    sentSpan.appendChild(wordSpan);

    if (trail) sentSpan.appendChild(document.createTextNode(trail));
  }

  return sentSpan;
}

function renderPage(pageNum) {
  if (!readerEl || pages.length === 0) return;
  currentPage = Math.max(1, Math.min(pageNum, pages.length));
  readerEl.innerHTML = "";

  const pageParagraphs = pages[currentPage - 1];
  for (const para of pageParagraphs) {
    const pEl = document.createElement("p");
    for (const sent of splitSentences(para)) {
      pEl.appendChild(renderSentence(sent));
      pEl.appendChild(document.createTextNode(" "));
    }
    readerEl.appendChild(pEl);
  }

  if (pageInputEl) {
    pageInputEl.value = String(currentPage);
    pageInputEl.max = String(pages.length);
  }
  if (totalPagesEl) {
    totalPagesEl.textContent = String(pages.length);
  }
  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= pages.length;
  window.scrollTo({ top: 0, behavior: "instant" });
}

if (readerEl) {
  readerEl.addEventListener("click", async (event) => {
    const wordEl = event.target.closest("span.word");
    if (!wordEl) return;

    const sentenceEl = wordEl.closest("span.sentence");
    const sentenceText = sentenceEl ? sentenceEl.dataset.sentence : "";
    const word = wordEl.dataset.word || "";

    let glossEl = wordEl.querySelector("span.gloss");
    if (!glossEl) {
      glossEl = document.createElement("span");
      glossEl.className = "gloss";
      wordEl.appendChild(glossEl);
    }

    glossEl.textContent = "…";

    try {
      const gloss = await Translator.translateInContext(word, sentenceText);
      if (!wordEl.isConnected) return;
      if (gloss) {
        glossEl.textContent = gloss;
      } else {
        glossEl.remove();
      }
    } catch (err) {
      console.error(err);
      if (wordEl.isConnected) {
        glossEl.remove();
      }
    }
  });
}

if (prevBtn) {
  prevBtn.addEventListener("click", () => renderPage(currentPage - 1));
}
if (nextBtn) {
  nextBtn.addEventListener("click", () => renderPage(currentPage + 1));
}
if (pageInputEl) {
  pageInputEl.addEventListener("change", () => {
    const target = parseInt(pageInputEl.value, 10);
    if (!Number.isNaN(target)) {
      renderPage(target);
    } else {
      pageInputEl.value = String(currentPage);
    }
  });
}

async function initApp() {
  if (typeof Translator !== "undefined" && typeof Translator.init === "function") {
    await Translator.init();
  }
  const res = await fetch("./data/christmas_carol.txt");
  if (!res.ok) {
    throw new Error(`Failed to load text: ${res.status}`);
  }
  const text = await res.text();
  pages = splitIntoPages(text, 1600);
  renderPage(1);
}

initApp();