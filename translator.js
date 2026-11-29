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
      const res = await fetch(this.glossJsonUrl, { cache: "no-cache" });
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
    const cacheKey = `${tokenIndex ?? ""}::${word}::${context ?? ""}`;
    if (this.runtimeCache.has(cacheKey)) {
      return { gloss: this.runtimeCache.get(cacheKey), source: "memory-cache" };
    }

    // API は呼ばず、未登録の場合は空文字を返す
    return { gloss: "", source: "none" };
  }
}

window.GlossTranslator = GlossTranslator;