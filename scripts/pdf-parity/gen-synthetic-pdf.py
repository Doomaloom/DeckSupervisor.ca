#!/usr/bin/env python3
"""Write a small synthetic PDF (vector rectangles only, no fonts, no deps).

usage: gen-synthetic-pdf.py OUT.pdf --pages N [--size WxH] [--mark PAGE:X:Y:W:H[:GRAY]]...

Every page gets a deterministic pattern of grey blocks that depends on its page
number (so pages differ from each other). --mark adds one extra filled
rectangle on one page (coordinates in points, origin top-left, GRAY 0..1,
default 0 = black). Output is byte-for-byte deterministic.
"""
import argparse


def page_stream(page, width, height, marks):
    ops = []
    ops.append("0.92 g 20 %d %d 30 re f" % (height - 50, width - 40))
    for i in range(6):
        gray = 0.3 + 0.1 * ((page + i) % 5)
        x = 20 + ((page * 17 + i * 53) % max(1, width - 100))
        y = 80 + i * 40
        ops.append("%.2f g %d %d 60 20 re f" % (gray, x, height - y - 20))
    for (x, y, w, h, gray) in marks:
        ops.append("%.3f g %.2f %.2f %.2f %.2f re f" % (gray, x, height - y - h, w, h))
    return "\n".join(ops) + "\n"


def build(pages, width, height, marks_by_page):
    objs = []  # index i holds object number i+1
    objs.append(None)  # catalog placeholder
    objs.append(None)  # pages placeholder
    kids = []
    for p in range(1, pages + 1):
        content = page_stream(p, width, height, marks_by_page.get(p, []))
        page_no = len(objs) + 1
        content_no = page_no + 1
        kids.append("%d 0 R" % page_no)
        objs.append("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] /Contents %d 0 R /Resources << >> >>"
                    % (width, height, content_no))
        objs.append("<< /Length %d >>\nstream\n%sendstream" % (len(content), content))
    objs[0] = "<< /Type /Catalog /Pages 2 0 R >>"
    objs[1] = "<< /Type /Pages /Kids [%s] /Count %d >>" % (" ".join(kids), pages)
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += ("%d 0 obj\n%s\nendobj\n" % (i, body)).encode("ascii")
    xref = len(out)
    out += ("xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)).encode("ascii")
    for off in offsets:
        out += ("%010d 00000 n \n" % off).encode("ascii")
    out += ("trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)).encode("ascii")
    return bytes(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--pages", type=int, default=1)
    ap.add_argument("--size", default="300x400")
    ap.add_argument("--mark", action="append", default=[])
    a = ap.parse_args()
    width, height = (int(v) for v in a.size.split("x"))
    marks = {}
    for m in a.mark:
        f = m.split(":")
        page = int(f[0])
        x, y, w, h = (float(v) for v in f[1:5])
        gray = float(f[5]) if len(f) > 5 else 0.0
        marks.setdefault(page, []).append((x, y, w, h, gray))
    with open(a.out, "wb") as fh:
        fh.write(build(a.pages, width, height, marks))


if __name__ == "__main__":
    main()
