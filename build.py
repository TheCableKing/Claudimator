# Builds the one-file editor page from src/: python3 build.py [OUT.html]   (default: index.html)
import os, sys
here = os.path.dirname(os.path.abspath(__file__)); src = lambda f: open(os.path.join(here, 'src', f)).read()
proc = src('proc.mjs').replace('export function makeProc', 'function makeProc')
shape = src('shape.mjs').replace('export function readShape', 'function readShape')
repair = src('repair.mjs').replace('export function checkMesh', 'function checkMesh').replace('export function repairMesh', 'function repairMesh')
page = src('template.html').replace('/*SHAPE*/', shape).replace('/*PROC*/', proc).replace('/*REPAIR*/', repair)
out = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(here, 'index.html')
open(out, 'w').write(page); print('built', out, len(page), 'bytes')
