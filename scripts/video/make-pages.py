#!/usr/bin/env python3
"""Renders the technical video's code, terminal and report views as static HTML pages.

    python3 scripts/video/make-pages.py <terminal-capture-dir>

Code views are real excerpts of the repository's files (line numbers kept); terminal views replay
captured output of real commands (`chaos.txt`, `verify.txt` in the capture dir); the report view is
docs/TEST_REPORT.md. Output: recordings/tech/pages/*.html, filmed by scripts/video/record-tech.ts.
"""
import html
import os
import re
import sys

from pygments import highlight
from pygments.formatters import HtmlFormatter
from pygments.lexers import SolidityLexer, TypeScriptLexer

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "recordings", "tech", "pages")
STYLE = "github-dark"

BASE_CSS = """
* { box-sizing: border-box; }
html, body { margin: 0; background: #070b12; color: #d6deeb; }
body { font: 26px/1.5 'DejaVu Sans Mono', monospace; padding: 72px 120px 600px; }
.bar { display: flex; gap: 16px; align-items: center; font: 600 24px Inter, sans-serif; color: #8b98ad;
       margin-bottom: 28px; }
.bar b { color: #5eead4; font-weight: 600; }
.dots { display: flex; gap: 8px; } .dots i { width: 14px; height: 14px; border-radius: 50%; background: #1f2937; display: block; }
.block { border: 1px solid #1c2636; border-radius: 16px; background: #0b111b; margin: 0 0 40px; overflow: hidden; }
.block h2 { margin: 0; padding: 18px 28px; font: 600 24px Inter, sans-serif; color: #e2e8f0;
            border-bottom: 1px solid #1c2636; background: #0e1522; }
.block h2 span { color: #7c8aa0; font-weight: 400; margin-left: 12px; }
table.code { border-collapse: collapse; width: 100%; }
table.code td { padding: 0 24px; vertical-align: top; white-space: pre; }
td.ln { color: #4b5768; text-align: right; user-select: none; width: 1%; }
tr.hl td { background: rgba(94, 234, 212, 0.09); }
tr.hl td.ln { color: #5eead4; box-shadow: inset 4px 0 #5eead4; }
.term { padding: 24px 28px; white-space: pre-wrap; font-size: 22px; line-height: 1.55; }
.term .cmd { color: #e2e8f0; } .term .cmd::before { content: "$ "; color: #5eead4; }
.term .ok { color: #4ade80; } .term .dim { color: #64748b; } .term .warn { color: #fbbf24; }
.term div { opacity: 0; animation: show .01s forwards; }
@keyframes show { to { opacity: 1; } }
.md { font: 24px/1.55 Inter, sans-serif; padding: 28px 40px; }
.md h1, .md h2, .md h3 { color: #f1f5f9; } .md code { color: #5eead4; font-size: 0.92em; }
.md table { border-collapse: collapse; margin: 16px 0; } .md td, .md th { border: 1px solid #1c2636; padding: 8px 16px; }
.md th { background: #0e1522; color: #cbd5e1; } .md strong { color: #4ade80; }
"""


def page(name, title, body, extra_css=""):
    css = BASE_CSS + HtmlFormatter(style=STYLE).get_style_defs(".hlc") + extra_css
    doc = f"""<!doctype html><html><head><meta charset="utf-8"><title>{html.escape(title)}</title>
<style>{css}</style></head><body><div class="bar"><div class="dots"><i></i><i></i><i></i></div>{title}</div>{body}</body></html>"""
    with open(os.path.join(OUT, f"{name}.html"), "w") as f:
        f.write(doc)


def code_block(path, start, end, lexer, heading, highlight_lines=(), anchor=""):
    with open(os.path.join(ROOT, path)) as f:
        lines = f.read().split("\n")
    src = "\n".join(lines[start - 1 : end])
    colored = highlight(src, lexer, HtmlFormatter(nowrap=True, style=STYLE)).rstrip("\n").split("\n")
    rows = []
    for i, c in enumerate(colored):
        n = start + i
        cls = ' class="hl"' if n in highlight_lines else ""
        rows.append(f'<tr{cls}><td class="ln">{n}</td><td class="hlc">{c or " "}</td></tr>')
    return (f'<section class="block" id="{anchor}"><h2>{html.escape(heading)}<span>{path}:{start}–{end}</span></h2>'
            f'<table class="code">{"".join(rows)}</table></section>')


ANSI = re.compile(r"\x1b\[[0-9;]*m")


def terminal(command, text, step_ms=55, keep=None):
    lines = [ANSI.sub("", l) for l in text.rstrip("\n").split("\n")]
    lines = [l for l in lines if "EnvHttpProxyAgent" not in l and "trace-warnings" not in l]
    if keep:
        lines = [l for l in lines if keep(l)]
    out = [f'<div class="cmd" style="animation-delay:0ms">{html.escape(command)}</div>']
    for i, l in enumerate(lines):
        cls = "ok" if re.search(r"(✓|PASS|passed|ALL CHECKS PASSED)", l) else "dim" if re.search(r"(↓|skipped|Start at|Duration)", l) else ""
        if '"msg"' in l:
            m = re.search(r'"msg":"([^"]+)"', l)
            reason = re.search(r'"reason":"([^"]+)"', l)
            tx = re.search(r'"txHash":"(0x[0-9a-f]{8})', l)
            l = f"keeper · {m.group(1) if m else ''}" + (f" · {reason.group(1)}" if reason else "") + (f" · tx {tx.group(1)}…" if tx else "")
            cls = "warn" if reason else ""
        out.append(f'<div class="{cls}" style="animation-delay:{600 + i * step_ms}ms">{html.escape(l) or " "}</div>')
    return '<section class="block"><div class="term">' + "".join(out) + "</div></section>"


def main():
    cap = sys.argv[1]
    os.makedirs(OUT, exist_ok=True)
    sol = SolidityLexer()
    ts = TypeScriptLexer()
    esc = "contracts/src/HoldfastEscrow.sol"
    page("pay", "<b>contracts/src/HoldfastEscrow.sol</b> · pay with an EIP-3009 authorization",
         code_block(esc, 193, 209, sol, "payWithAuthorization", range(206, 209), "pay")
         + code_block(esc, 316, 319, sol, "authorizationNonce: one nonce per (escrow, merchant, order)", (318,), "nonce"))
    page("settle", "<b>contracts/src/HoldfastEscrow.sol</b> · settle",
         code_block(esc, 433, 452, sol, "_settleOne: who may settle, and when", range(439, 445), "one")
         + code_block(esc, 91, 91, sol, "the public settle window", (91,), "delay"))
    page("finality", "<b>packages/finality/src/sources.ts</b> · what Verified means",
         code_block("packages/finality/src/sources.ts", 14, 17, ts, "the rule", (16, 17), "rule")
         + code_block("packages/finality/src/sources.ts", 62, 79, ts, "blockStatus: every signal must agree", range(72, 77), "code"))
    with open(os.path.join(cap, "chaos.txt")) as f:
        chaos = f.read()
    page("chaos", "<b>terminal</b> · keeper chaos test (captured run)",
         terminal("pnpm vitest run keeper/test/keeper.test.ts -t CHAOS", chaos, step_ms=180,
                  keep=lambda l: ("↓" not in l) and l.strip() and "RUN" not in l and l.strip() != "exit 0"))
    with open(os.path.join(cap, "verify.txt")) as f:
        ver = f.read()
    page("verify", "<b>terminal</b> · pnpm verify against Aevum testnet, no keys (captured run)",
         terminal("pnpm verify", ver, step_ms=260, keep=lambda l: l.strip() != "exit 0"))
    import markdown  # noqa: E402  (installed for this script only)
    with open(os.path.join(ROOT, "docs", "TEST_REPORT.md")) as f:
        md = f.read()
    cut = md.find("| Impact |")
    body = markdown.markdown(md[: cut if cut > 0 else len(md)], extensions=["tables"])
    page("tests", "<b>docs/TEST_REPORT.md</b> · generated by pnpm test:report", f'<section class="block md">{body}</section>')
    print("pages:", sorted(os.listdir(OUT)))


if __name__ == "__main__":
    main()
