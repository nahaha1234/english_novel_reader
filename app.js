import { GlossTranslator } from "./translator.js";

const translator = new GlossTranslator({
  glossJsonUrl: "./data/christmas_carol_ja.json",
  apiEndpoint: "/api/translate",
});

// Python 側と同じトークン分割ルール
const TOKEN_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+/g;
const WORD_RE = /^[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*$/;

function renderTokens(container, text) {
  const tokens = text.match(TOKEN_RE) || [];
  container.textContent = "";

  tokens.forEach((tok, idx) => {
    if (WORD_RE.test(tok)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "word-token";
      btn.textContent = tok;
      btn.dataset.tokenIndex = String(idx);
      btn.addEventListener("click", () => handleWordClick(tok, idx, text));
      container.appendChild(btn);
    } else {
      container.appendChild(document.createTextNode(tok));
    }
  });
}

async function handleWordClick(word, tokenIndex, fullText) {
  // 周辺文脈を前後120文字程度に切り出し
  const start = Math.max(0, fullText.indexOf(word) - 120);
  const context = fullText.slice(start, start + 260);

  try {
    const { gloss } = await translator.translateToken({
      word,
      context,
      tokenIndex,
    });
    showGlossPopup(word, gloss);
  } catch (err) {
    console.error(err);
    showGlossPopup(word, "");
  }
}

async function initReader(novelText, container) {
  await translator.loadPrebuiltGlosses();
  renderTokens(container, novelText);
}