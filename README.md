# Claudimator

A bone, skin and keyframe editor for GLB models that runs in the browser as one HTML file. Add a model, give it a
skeleton (or let the editor make one), fix how the skin follows the bones, key its actions, and save it as a GLB
with the animations inside.

## Use it

Open `index.html` from any web server (for example `python3 -m http.server`, then http://localhost:8000). It loads
three.js 0.169 from jsDelivr, so it needs a network connection. Nothing is uploaded: outside Claude, your files and
edits stay in the browser. It also runs as a Claude artifact, where files and edits are kept with the artifact.

1. **Bones**: press "Add your GLB". If the model has no skeleton, pick what it is (walks on legs and how many,
   upright with arms, flies, floats, rolls, no limbs) or leave it on "work it out from the shape", then press
   "Rig it for me". Drag any joint that sits wrong. Add, remove or re-hang bones and give them a job (foot, chain,
   dangle, wheel, wing, floating body, waving link).
2. **Skin**: see which bone each part follows, paint weights, fix tears, or work the skin out again for moved joints.
3. **Animate**: pose bones on a timeline, with walking, rolling, wing beats and follow-through made for you from
   the bones' jobs. "Save as a GLB file" writes the model with every action baked in.

## What "Rig it for me" reads

Legs in any number (odd counts and a leg on the middle line included), wheels and balls, wings, arms, tails, bodies
with no limbs, and upright two-legged bodies. It is a first try, not a finished rig. Known limits:

- Whether something floats cannot be read from a mesh: choose "It floats".
- Wheels hidden inside a body, legs that do not touch the floor, and wings folded against the body are missed:
  choose the type by hand and the bones are placed for you to drag.
- The model should face +Z with +Y up, as glTF has it.

## Build

`index.html` is built from `src/`: `python3 build.py`.

- `src/template.html`: the page and the editor.
- `src/proc.mjs`: the movement code (planted feet, wheels, wing beats, springs, ragdoll).
- `src/shape.mjs`: reads a bare model's shape and proposes a skeleton. No drawing code: points in, joints out.

## State of the tests

The editor was developed against browser checks (round-trip saves, graphics memory, auto-rig per body type, a
random-action run) that use models which are not in this repository, so the checks are not here yet.
