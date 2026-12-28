# /// script
# requires-python = ">=3.9"
# dependencies = ["youtube-transcript-api>=1.2,<2"]
# ///
"""Print the transcript of a YouTube video."""

import argparse
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
PATH_PREFIXES = {"shorts", "embed", "live", "v"}


def video_id(value):
    """Return the video ID from a YouTube URL or a bare ID."""
    value = value.strip()
    if VIDEO_ID.fullmatch(value):
        return value
    url = urlparse(value if "://" in value else f"https://{value}")
    host = (url.hostname or "").lower()
    parts = [part for part in url.path.split("/") if part]
    candidate = ""
    if host in ("youtu.be", "www.youtu.be"):
        candidate = parts[0] if parts else ""
    elif host in ("youtube.com", "youtube-nocookie.com") or host.endswith(
        (".youtube.com", ".youtube-nocookie.com")
    ):
        if len(parts) > 1 and parts[0] in PATH_PREFIXES:
            candidate = parts[1]
        else:
            candidate = parse_qs(url.query).get("v", [""])[0]
    if not VIDEO_ID.fullmatch(candidate):
        raise ValueError(f"Not a YouTube video URL or ID: {value}")
    return candidate


def clock(seconds):
    minutes, secs = divmod(int(seconds), 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours}:{minutes:02}:{secs:02}" if hours else f"{minutes}:{secs:02}"


def render(snippets, timestamps=False):
    lines = []
    for snippet in snippets:
        text = " ".join(snippet.text.split())
        if text:
            lines.append(f"[{clock(snippet.start)}] {text}" if timestamps else text)
    return "\n".join(lines) + "\n"


def choose(transcripts, languages):
    """Pick by language preference, then human-written before auto-generated."""

    def rank(transcript):
        code = transcript.language_code
        for index, language in enumerate(languages):
            if code == language or code.startswith(f"{language}-"):
                return index, transcript.is_generated
        return len(languages), transcript.is_generated

    return min(transcripts, key=rank)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", help="YouTube URL or video ID")
    parser.add_argument("--lang", nargs="+", default=["en"], help="languages, best first")
    parser.add_argument("--timestamps", action="store_true", help="start each line with its time")
    parser.add_argument("--list", action="store_true", help="list available transcripts")
    parser.add_argument("-o", "--output", type=Path, help="write to a file instead of stdout")
    args = parser.parse_args()

    try:
        video = video_id(args.video)
    except ValueError as error:
        parser.error(str(error))

    from requests import RequestException
    from youtube_transcript_api import YouTubeTranscriptApi, YouTubeTranscriptApiException

    try:
        transcripts = list(YouTubeTranscriptApi().list(video))
        if args.list:
            for item in transcripts:
                kind = "auto-generated" if item.is_generated else "human-written"
                print(f"{item.language_code}\t{item.language}\t{kind}")
            return
        if not transcripts:
            sys.exit("This video has no captions.")
        chosen = choose(transcripts, args.lang)
        text = render(chosen.fetch(), args.timestamps)
    except (YouTubeTranscriptApiException, RequestException) as error:
        sys.exit(f"Could not get the transcript: {error}")

    kind = "auto-generated" if chosen.is_generated else "human-written"
    print(f"Captions: {chosen.language_code}, {kind}", file=sys.stderr)
    if args.output:
        args.output.write_text(text, encoding="utf-8")
        print(f"Wrote {args.output}", file=sys.stderr)
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdout.write(text)


if __name__ == "__main__":
    main()
