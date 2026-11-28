class GlossTranslator {
  constructor({ glossJsonUrl = "./data/christmas_carol_ja.json", apiEndpoint = "/api/translate" } = {}) {
    this.glossJsonUrl = glossJsonUrl;
    this.apiEndpoint = apiEndpoint;
    this.tokens = null;
    this.glosses = null;
    this.runtimeCache = new Map();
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

  async translateToken({ word, context, tokenIndex, accessKey = "" }) {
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

    // 3. 未生成部分やフォールバックのみサーバー API を呼ぶ
    const headers = { "Content-Type": "application/json" };
    if (accessKey) {
      headers["X-Access-Key"] = accessKey;
    }

    const res = await fetch(this.apiEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ word, context }),
    });

    if (!res.ok) {
      throw new Error(`Translate API failed: ${res.status}`);
    }

    const data = await res.json();
    const gloss = (data.gloss || "").trim();
    if (gloss) {
      this.runtimeCache.set(cacheKey, gloss);
    }
    return { gloss, source: "api" };
  }
}

window.GlossTranslator = GlossTranslator;