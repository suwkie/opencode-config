#!/usr/bin/env python3
"""Validate WHITEBOARD.canvas (JSON Canvas 1.0) for the OpenCode Rune Whiteboard panel.

Usage: check_canvas.py [WHITEBOARD.canvas]
Exit code 0 = no ERROR (WARN may be printed), 1 = ERROR, 2 = usage / I/O error.
"""
import json
import math
import sys
from pathlib import Path

SIDES = ("top", "right", "bottom", "left")
W_MIN, W_MAX = 120, 600
H_MIN, H_MAX = 60, 400
PAD = 24            # renderer margin around the board
CHARS_PER_LINE = 26  # at width 250 and markdown "small" (12 pt)
LINE_PX = 18
HEADER_PX = 70  # card header row (dot + bold title) plus padding


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def est_lines(text):
    """Rough number of rendered lines for a card's markdown text."""
    n = 0
    for raw in text.split("\n"):
        line = raw.strip()
        if not line:
            n += 1  # paragraph gap
            continue
        # strip common markdown markers before measuring width
        plain = line.lstrip("-*•># ").replace("**", "").replace("`", "")
        n += max(1, math.ceil(len(plain) / CHARS_PER_LINE))
    return max(n, 1)


def main():
    path = Path(sys.argv[1] if len(sys.argv) > 1 else "WHITEBOARD.canvas")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as e:
        print(f"ERROR: cannot read {path}: {e}")
        return 2
    try:
        doc = json.loads(text)
    except Exception as e:
        print(f"ERROR: invalid JSON: {e}")
        return 1
    if not isinstance(doc, dict):
        print("ERROR: root must be a JSON object with nodes/edges")
        return 1

    errors, warns = [], []
    nodes = doc.get("nodes")
    edges = doc.get("edges", [])
    if not isinstance(nodes, list) or not nodes:
        errors.append("nodes: must be a non-empty array")
        nodes = []
    if edges is None:
        edges = []
    if not isinstance(edges, list):
        errors.append("edges: must be an array")
        edges = []

    seen = set()
    text_ids = set()
    rects = []  # (id, x, y, w, h)

    for i, n in enumerate(nodes):
        tag = f"nodes[{i}]"
        if not isinstance(n, dict):
            errors.append(f"{tag}: not an object")
            continue
        nid = n.get("id")
        if not isinstance(nid, str) or not nid:
            errors.append(f"{tag}: missing string id")
            continue
        if nid in seen:
            errors.append(f"{tag}: duplicate id {nid!r}")
            continue
        seen.add(nid)
        if n.get("type") != "text":
            warns.append(f"{nid}: type={n.get('type')!r} is ignored by the panel (only 'text' renders)")
            continue
        text_ids.add(nid)
        vals = [n.get(k) for k in ("x", "y", "width", "height")]
        if not all(is_num(v) for v in vals):
            errors.append(f"{nid}: x, y, width, height must be finite numbers (otherwise the whole board falls back to auto-layout)")
            continue
        x, y, w, h = vals
        cw = min(max(w, W_MIN), W_MAX)
        ch = min(max(h, H_MIN), H_MAX)
        if (cw, ch) != (w, h):
            warns.append(f"{nid}: size {w:g}x{h:g} will be clamped to {cw:g}x{ch:g}")
        body = n.get("text", "")
        if not isinstance(body, str):
            warns.append(f"{nid}: text is not a string")
            body = ""
        # First non-empty line is drawn as the card header (dot + bold title);
        # the rest is body markdown. Header takes ~60-70 px with padding.
        raw_lines = body.split("\n")
        k = 0
        while k < len(raw_lines) and not raw_lines[k].strip():
            k += 1
        rest = "\n".join(raw_lines[k + 1 :]).strip() if k < len(raw_lines) else ""
        n_lines = est_lines(rest) if rest else 0
        need = (70 + LINE_PX * n_lines) if rest else 60
        if need > ch + 6:
            warns.append(f"{nid}: text may be clipped — height {h:g} < ~{need:.0f} for {n_lines} body line(s); raise height or shorten text")
        rects.append((nid, x, y, cw, ch))

    for i, e in enumerate(edges):
        tag = f"edges[{i}]"
        if not isinstance(e, dict):
            errors.append(f"{tag}: not an object")
            continue
        a, b = e.get("fromNode"), e.get("toNode")
        if a not in text_ids:
            errors.append(f"{tag}: fromNode={a!r} is not a drawn text node")
        if b not in text_ids:
            errors.append(f"{tag}: toNode={b!r} is not a drawn text node")
        if a == b and a in text_ids:
            warns.append(f"{tag}: self-loop {a}")
        for side in ("fromSide", "toSide"):
            s = e.get(side)
            if s is not None and s not in SIDES:
                warns.append(f"{tag}: {side}={s!r} is not top/right/bottom/left — auto side will be used")

    for i in range(len(rects)):
        a = rects[i]
        for j in range(i + 1, len(rects)):
            b = rects[j]
            overlap_x = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
            overlap_y = min(a[2] + a[4], b[2] + b[4]) - max(a[2], b[2])
            if overlap_x > 0 and overlap_y > 0:
                errors.append(f"cards overlap: {a[0]} and {b[0]} ({overlap_x:g}x{overlap_y:g} px)")

    if rects:
        minx = min(r[1] for r in rects)
        miny = min(r[2] for r in rects)
        maxx = max(r[1] + r[3] for r in rects)
        maxy = max(r[2] + r[4] for r in rects)
        bw = maxx - minx + 2 * PAD
        bh = maxy - miny + 2 * PAD
        print(f"nodes: {len(text_ids)} (of {len(seen)})  edges: {len(edges)}  board: {bw:.0f}x{bh:.0f} px")
        if bw > 1700:
            warns.append(f"board is {bw:.0f} px wide (> 1700): horizontal scroll in a narrow panel")
    if len(edges) > 1000:
        warns.append("more than 1000 edges: ui.canvas caps at 2048 shapes (2 per edge)")

    for w in warns:
        print("WARN:", w)
    for e in errors:
        print("ERROR:", e)
    if errors:
        print("FAIL")
        return 1
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
