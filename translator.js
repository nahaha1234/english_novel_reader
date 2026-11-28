const Translator = (() => {
  const CACHE_KEY = "english_reader_gloss_cache_v1";
  const ACCESS_STORAGE_KEY = "english_reader_access_key_v1";
  let cache = {};

  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      cache = raw ? JSON.parse(raw) : {};
    } catch {
      cache = {};
    }
  }

  function saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
      // 容量超過時は無視
    }
  }

  function makeKey(word, sentence) {
    return `${word.toLowerCase()}|||${sentence.trim()}`;
  }

  function getAccessKey() {
    try {
      return localStorage.getItem(ACCESS_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function setAccessKey(key) {
    try {
      localStorage.setItem(ACCESS_STORAGE_KEY, key);
    } catch {
      // ignore
    }
  }

  async function init() {
    loadCache();
  }

  async function requestTranslation(word, sentence, accessKey) {
    const headers = { "Content-Type": "application/json" };
    if (accessKey) {
      headers["X-Access-Key"] = accessKey;
    }

    return fetch("/api/translate", {
      method: "POST",
      headers,
      body: JSON.stringify({ word, sentence }),
    });
  }

  async function translateInContext(word, sentence) {
    const cleanWord = (word || "").trim();
    if (!cleanWord) return "";

    const key = makeKey(cleanWord, sentence || "");
    if (Object.prototype.hasOwnProperty.call(cache, key) && cache[key]) {
      return cache[key];
    }

    let accessKey = getAccessKey();
    let res = await requestTranslation(cleanWord, sentence || "", accessKey);

    if (res.status === 401) {
      const input = window.prompt("アクセス用の合言葉（ACCESS_KEY）を入力してください:");
      if (!input) {
        throw new Error("認証がキャンセルされました");
      }
      accessKey = input.trim();
      setAccessKey(accessKey);
      res = await requestTranslation(cleanWord, sentence || "", accessKey);
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Translate API error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    const gloss = (data.gloss || "").trim();
    if (gloss) {
      cache[key] = gloss;
      saveCache();
    }
    return gloss;
  }

  return {
    init,
    translateInContext,
  };
})();