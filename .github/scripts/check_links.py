#!/usr/bin/env python3
"""Check every outbound link in help/*.html. Prints a Markdown list of the broken ones.

MEGA, MediaFire and Discord answer 200 for things that no longer exist, so those are asked
through their public APIs. A host that refuses bots proves nothing, so it is only logged.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path

TRIES = 3
RETRY_SECONDS = 10
AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36"
)
MEGA_API = "https://g.api.mega.co.nz/cs"
MEDIAFIRE_API = "https://www.mediafire.com/api/1.5/file/get_info.php?response_format=json&quick_key="


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.found = set()

    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href") or ""
        if tag == "a" and href.startswith("http"):
            self.found.add(href)


def fetch(url, body=None):
    """(status, first bytes). An HTTP error is an answer; a failed connection raises."""
    request = urllib.request.Request(url, body, {"User-Agent": AGENT})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read(65536)
    except urllib.error.HTTPError as error:
        return error.code, error.read(65536)


def mega(query, command):
    answer = fetch(MEGA_API + query, json.dumps([command]).encode())[1]
    # Success is an object, and a folder's is long enough to be cut short, so only an error
    # number is read. -9 is not found, -16 blocked; the rest are temporary.
    error = re.match(rb"\[?(-\d+)", answer)
    if not error:
        return ("ok", "") if answer.startswith(b"[{") else ("unknown", "MEGA sent no answer")
    code = int(error[1])
    if code in (-9, -16):
        return "broken", "MEGA says the file is " + ("gone" if code == -9 else "blocked")
    return "unknown", f"MEGA code {code}"


def check(url):
    if m := re.match(r"https://mega\.nz/file/([\w-]+)", url):
        return mega("", {"a": "g", "p": m[1]})
    if m := re.match(r"https://mega\.nz/(?:#F!|folder/)([\w-]+)", url):
        return mega(f"?n={m[1]}", {"a": "f", "c": 1, "r": 1})
    if m := re.match(r"https://www\.mediafire\.com/file/(\w+)", url):
        answer = json.loads(fetch(MEDIAFIRE_API + m[1])[1])["response"]
        if answer["result"] == "Success":
            return "ok", ""
        gone = str(answer.get("error")) == "110"
        return "broken" if gone else "unknown", f"MediaFire: {answer.get('message')}"
    if m := re.match(r"https://discord\.gg/([\w-]+)", url):
        status, _ = fetch(f"https://discord.com/api/v10/invites/{m[1]}")
        label = "invalid Discord invite"
    else:
        status, _ = fetch(url)
        label = f"HTTP {status}"
    if status in (404, 410):
        return "broken", label
    return ("ok", "") if status < 400 else ("unknown", f"HTTP {status}")


def verdict(url):
    for attempt in range(TRIES):
        if attempt:
            time.sleep(RETRY_SECONDS)
        try:
            result = check(url)
        except (urllib.error.URLError, OSError) as error:
            result = "broken", f"cannot connect: {getattr(error, 'reason', error)}"
        except (ValueError, KeyError) as error:
            result = "unknown", f"unexpected answer: {type(error).__name__}"
        if result[0] == "ok":
            break
    return url, *result


def main():
    pages = {}
    for page in sorted(Path("help").glob("*.html")):
        parser = Links()
        parser.feed(page.read_text(encoding="utf-8"))
        for url in parser.found:
            pages.setdefault(url, []).append(page.name)
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(verdict, sorted(pages)))
    for state in ("ok", "unknown", "broken"):
        print(f"{state}: {sum(r[1] == state for r in results)}", file=sys.stderr)
    for url, state, why in results:
        if state == "unknown":
            print(f"  not checkable: {url} ({why})", file=sys.stderr)
        if state == "broken":
            print(f"- [ ] {url}\n      {why}, in {', '.join(pages[url])}")


if __name__ == "__main__":
    main()
