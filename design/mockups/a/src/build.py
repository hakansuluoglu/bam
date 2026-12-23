#!/usr/bin/env python3
"""Ortak CSS'i her ekrana gömer: src/*.html -> ../*.html (tek dosya, kendi kendine yeter)."""
import pathlib, sys
src = pathlib.Path(__file__).parent
out = src.parent
base = (src / "base.css").read_text()
FONT = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&display=swap" rel="stylesheet">'
nofont = "--nofont" in sys.argv
for f in sorted(src.glob("*.html")):
    html = f.read_text().replace("/*@base*/", base).replace("<!--@font-->", "" if nofont else FONT)
    target = (out / "yedek" / f.name) if nofont else (out / f.name)
    target.parent.mkdir(exist_ok=True)
    target.write_text(html)
    print("yazıldı", target.name)
