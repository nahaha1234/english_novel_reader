import argparse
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


def extract_output_text(resp_json: dict) -> str:
    if isinstance(resp_json.get("output_text"), str):
        return resp_json["output_text"]
    for item in resp_json.get("output", []):
        for content in item.get("content", []):
            if content.get("type") in {"output_text", "text"} and isinstance(content.get("text"), str):
                return content["text"]
    raise KeyError("Could not find text in OpenAI response")


def call_openai_glosses(tokens: list[str], context_text: str, retries: int = 3) -> list[str]:
    if not OPENAI_API_KEY:
        raise RuntimeError("OPENAI_API_KEY is not set")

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
        'return a JSON object {"glosses": {"<index>": "<short Japanese meaning>", ...}}.\n'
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


def load_existing_glosses(output_path: Path, expected_len: int) -> list[str]:
    glosses = ["" for _ in range(expected_len)]
    if output_path.exists() and output_path.stat().st_size > 0:
        try:
            existing = json.loads(output_path.read_text(encoding="utf-8"))
            loaded = existing.get("glosses")
            if isinstance(loaded, list) and len(loaded) == expected_len:
                glosses = [g if isinstance(g, str) else "" for g in loaded]
        except json.JSONDecodeError:
            print("Warning: existing JSON was invalid; starting fresh.", flush=True)
    return glosses


def build_gloss_json(
    input_path: Path,
    output_path: Path,
    max_words_per_chunk: int = 35,
    sleep_sec: float = 0.2,
    max_chunks: int | None = None,
) -> None:
    text = input_path.read_text(encoding="utf-8").replace("**", "")
    tokens = tokenize_text(text)
    total_tokens = len(tokens)

    word_indices = [i for i, tok in enumerate(tokens) if is_translatable_word(tok)]
    total_words = len(word_indices)

    chunks = split_into_chunks(tokens, max_words=max_words_per_chunk)
    glosses = load_existing_glosses(output_path, total_tokens)

    already_done_words = sum(1 for i in word_indices if glosses[i])
    print(
        f"[{input_path.stem}] model={OPENAI_MODEL} | total tokens: {total_tokens} "
        f"| total words: {total_words} | chunks: {len(chunks)} | already done: {already_done_words}",
        flush=True,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    processed_chunks = 0

    for c_idx, (start, end) in enumerate(chunks, start=1):
        sub_tokens = tokens[start:end]
        if all(
            (not is_translatable_word(tok)) or bool(glosses[start + i])
            for i, tok in enumerate(sub_tokens)
        ):
            continue

        context_text = "".join(sub_tokens).replace("**", "")
        sub_glosses = call_openai_glosses(sub_tokens, context_text)

        for i, g in enumerate(sub_glosses):
            if g:
                glosses[start + i] = g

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

        done_words = sum(1 for i in word_indices if glosses[i])
        pct = (done_words / total_words * 100) if total_words > 0 else 100.0
        print(
            f"[chunk {c_idx}/{len(chunks)}] saved tokens {start}..{end} "
            f"| words: {done_words}/{total_words} ({pct:.1f}%) | total tokens: {total_tokens}",
            flush=True,
        )

        processed_chunks += 1
        if max_chunks is not None and processed_chunks >= max_chunks:
            break

        time.sleep(sleep_sec)

    final_done = sum(1 for i in word_indices if glosses[i])
    print(
        f"[{input_path.stem}] completed -> {output_path} | done words: {final_done}/{total_words} "
        f"| total tokens: {total_tokens}",
        flush=True,
    )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build pre-generated gloss JSON in chunks.")
    parser.add_argument("--input", type=Path, default=Path("data/animal_farm.txt"), help="Input .txt path")
    parser.add_argument("--output", type=Path, default=Path("data/animal_farm_ja.json"), help="Output .json path")
    parser.add_argument("--max-words-per-chunk", type=int, default=35, help="Words per API chunk")
    parser.add_argument("--sleep-sec", type=float, default=0.2, help="Sleep between chunk requests")
    parser.add_argument("--max-chunks", type=int, default=None, help="Limit chunks for quick test")
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    build_gloss_json(
        input_path=args.input,
        output_path=args.output,
        max_words_per_chunk=args.max_words_per_chunk,
        sleep_sec=args.sleep_sec,
        max_chunks=args.max_chunks,
    )