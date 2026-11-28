import json
import os
import re
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "").strip()
OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "gpt-6-luna").strip()

# 単語・句読点・空白を保持しながら分割する正規表現
# 必要に応じて app.js 側の分割ルールと揃えてください
TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+")
WORD_RE = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*")


def tokenize_text(text: str) -> list[str]:
    return TOKEN_RE.findall(text)


def is_translatable_word(token: str) -> bool:
    return bool(WORD_RE.fullmatch(token))


def split_into_chunks(tokens: list[str], max_words: int = 35) -> list[tuple[int, int]]:
    """文末記号（. ! ?）付近で区切りつつ、1チャンクの単語数を抑える"""
    chunks: list[tuple[int, int]] = []
    start = 0
    word_count = 0

    for i, tok in enumerate(tokens):
        if is_translatable_word(tok):
            word_count += 1
        is_sentence_end = tok in {".", "!", "?"}
        if (is_sentence_end and word_count >= 12) or word_count >= max_words:
            chunks.append((start, i + 1))
            start = i + 1
            word_count = 0

    if start < len(tokens):
        chunks.append((start, len(tokens)))

    return chunks


def call_openai_glosses(tokens: list[str], context_text: str, retries: int = 3) -> list[str]:
    if not OPENAI_API_KEY:
        raise RuntimeError("OPENAI_API_KEY is not set")

    # 翻訳対象インデックスを明示してズレを防ぐ
    indexed_words = [
        {"i": idx, "word": tok}
        for idx, tok in enumerate(tokens)
        if is_translatable_word(tok)
    ]
    if not indexed_words:
        return ["" for _ in tokens]

    prompt = (
        "You are a concise literary English-to-Japanese gloss generator.\n"
        "Given the source passage and a list of indexed English words/tokens from that passage, "
        "return a JSON object {\"glosses\": {\"<index>\": \"<short Japanese meaning>\", ...}}.\n"
        "Rules:\n"
        "- Provide a short Japanese meaning (1-8 chars, fitting the context) for every listed index.\n"
        "- Keep it concise so a reader can glance at it in a popup.\n"
        "- Do not omit any index.\n\n"
        f"Passage:\n{context_text}\n\n"
        f"Target tokens:\n{json.dumps(indexed_words, ensure_ascii=False)}"
    )

    payload = {
        "model": OPENAI_MODEL,
        "input": prompt,
        "text": {"format": {"type": "json_object"}},
    }

    req = Request(
        "https://api.openai.com/v1/responses",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            with urlopen(req, timeout=60) as resp:
                raw = json.loads(resp.read().decode("utf-8"))

            output_text = extract_output_text(raw)
            parsed = json.loads(output_text)
            gloss_map = parsed.get("glosses", {})

            result = ["" for _ in tokens]
            missing = 0
            for item in indexed_words:
                key = str(item["i"])
                val = gloss_map.get(key)
                if isinstance(val, str) and val.strip():
                    result[item["i"]] = val.strip()
                else:
                    result[item["i"]] = ""
                    missing += 1

            if missing == 0 or attempt == retries:
                return result

        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError, KeyError) as exc:
            last_err = exc
            time.sleep(1.5 * attempt)

    raise RuntimeError(f"Failed to translate chunk after {retries} attempts: {last_err}")


def extract_output_text(resp_json: dict) -> str:
    if isinstance(resp_json.get("output_text"), str):
        return resp_json["output_text"]
    for item in resp_json.get("output", []):
        for content in item.get("content", []):
            if content.get("type") in {"output_text", "text"} and isinstance(content.get("text"), str):
                return content["text"]
    raise KeyError("Could not find text in OpenAI response")


def build_gloss_json(input_path: Path, output_path: Path, sleep_sec: float = 0.2) -> None:
    text = input_path.read_text(encoding="utf-8")
    tokens = tokenize_text(text)
    chunks = split_into_chunks(tokens, max_words=35)

    # 既存ファイルがあれば途中経過を読み込む
    if output_path.exists():
        existing = json.loads(output_path.read_text(encoding="utf-8"))
        glosses = existing.get("glosses", ["" for _ in tokens])
        if len(glosses) != len(tokens):
            glosses = ["" for _ in tokens]
    else:
        glosses = ["" for _ in tokens]

    output_path.parent.mkdir(parents=True, exist_ok=True)

    for c_idx, (start, end) in enumerate(chunks, start=1):
        sub_tokens = tokens[start:end]
        # すでに全単語の訳が埋まっているチャンクはスキップ
        if all(
            (not is_translatable_word(tok)) or bool(glosses[start + i])
            for i, tok in enumerate(sub_tokens)
        ):
            continue

        context_text = "".join(sub_tokens)
        sub_glosses = call_openai_glosses(sub_tokens, context_text)

        for i, g in enumerate(sub_glosses):
            if g:
                glosses[start + i] = g

        # チャンクごとに保存して中断耐性を確保
        output_path.write_text(
            json.dumps(
                {
                    "source": input_path.name,
                    "tokens": tokens,
                    "glosses": glosses,
                },
                ensure_ascii=False,
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )
        print(f"[{c_idx}/{len(chunks)}] saved tokens {start}..{end}", flush=True)
        time.sleep(sleep_sec)


if __name__ == "__main__":
    base_dir = Path(__file__).resolve().parent.parent
    build_gloss_json(
        input_path=base_dir / "data" / "christmas_carol.txt",
        output_path=base_dir / "data" / "christmas_carol_ja.json",
    )