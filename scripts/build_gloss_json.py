import argparse
import json
import os
import re
from pathlib import Path
from openai import OpenAI

# app.js と完全一致させるトークン分割ルール
TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\sA-Za-z0-9]+|\s+")
WORD_RE = re.compile(r"^[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*$")

_client: OpenAI | None = None


def get_openai_client() -> OpenAI:
    global _client
    if _client is None:
        api_key = os.environ.get("OPENAI_API_KEY")
        if not api_key:
            raise RuntimeError("環境変数 OPENAI_API_KEY が設定されていません。")
        _client = OpenAI(api_key=api_key)
    return _client


def get_context_around_offset(full_text: str, char_pos: int, tok_len: int) -> str:
    start = max(0, char_pos - 120)
    end = min(len(full_text), char_pos + tok_len + 140)
    return full_text[start:end]


def translate_word_in_context(word: str, context: str) -> str:
    client = get_openai_client()
    prompt = (
        "あなたは英文小説のルビ訳語作成アシスタントです。\n"
        "以下の文脈における対象英単語の日本語訳を、単語の真上にルビとして表示できる短さ（1〜6文字程度の自然な日本語）で1つだけ出力してください。"
        "説明・記号・品詞・括弧は一切不要です。\n\n"
        f"文脈: {context}\n"
        f"対象単語: {word}\n"
        "訳語:"
    )
    res = client.chat.completions.create(
        model="gpt-6-luna",
        messages=[{"role": "user", "content": prompt}],
        max_completion_tokens=200,
    )
    return (res.choices[0].message.content or "").strip()


def load_existing_glosses(output_path: Path, expected_len: int) -> list[str | None]:
    if not output_path.exists():
        return [None] * expected_len
    try:
        data = json.loads(output_path.read_text(encoding="utf-8"))
        glosses = data.get("glosses")
        if isinstance(glosses, list) and len(glosses) == expected_len:
            return [g if isinstance(g, str) and len(g) > 0 else None for g in glosses]
    except Exception:
        pass
    return [None] * expected_len


def save_gloss_json(output_path: Path, book_id: str, tokens: list[str], glosses: list[str | None]) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "bookId": book_id,
        "tokens": tokens,
        "glosses": glosses,
    }
    output_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def build_gloss_json(
    input_path: Path,
    output_path: Path,
    book_id: str,
    save_every: int = 200,
    max_words: int | None = None,
) -> None:
    full_text = input_path.read_text(encoding="utf-8")
    tokens = TOKEN_RE.findall(full_text)

    offsets: list[int] = []
    cursor = 0
    for tok in tokens:
        offsets.append(cursor)
        cursor += len(tok)

    glosses = load_existing_glosses(output_path, len(tokens))
    processed_new = 0

    for idx, tok in enumerate(tokens):
        if not WORD_RE.match(tok):
            continue
        if glosses[idx]:
            continue

        context = get_context_around_offset(full_text, offsets[idx], len(tok))
        gloss = translate_word_in_context(tok, context).strip()
        glosses[idx] = gloss if gloss else None
        processed_new += 1

        if save_every > 0 and processed_new % save_every == 0:
            save_gloss_json(output_path, book_id, tokens, glosses)
            print(f"[{book_id}] saved progress ({processed_new} new words)")

        if max_words is not None and processed_new >= max_words:
            break

    save_gloss_json(output_path, book_id, tokens, glosses)
    print(f"[{book_id}] completed -> {output_path} (total tokens: {len(tokens)})")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build pre-generated gloss JSON from a text file.")
    parser.add_argument("--input", required=True, type=Path, help="Path to source .txt file")
    parser.add_argument("--output", required=True, type=Path, help="Path to output *_ja.json file")
    parser.add_argument("--book-id", default=None, help="Book identifier (defaults to input stem)")
    parser.add_argument("--save-every", type=int, default=200, help="Save checkpoint every N new words")
    parser.add_argument("--max-words", type=int, default=None, help="Limit number of new words to translate")
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    book_id = args.book_id or args.input.stem
    build_gloss_json(
        input_path=args.input,
        output_path=args.output,
        book_id=book_id,
        save_every=args.save_every,
        max_words=args.max_words,
    )