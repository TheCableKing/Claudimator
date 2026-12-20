# Claudimator

<p align="center">
  <img src="docs/fox.gif" width="280" alt="A low-poly fox walking, its feet planting and stepping">
  <img src="docs/cart.gif" width="280" alt="A cart rolling, its wheels turning at the right speed">
  <img src="docs/bird.gif" width="280" alt="A bird flying above the floor, its wings beating, with its shadow below">
</p>

A bone, skin and keyframe editor for GLB models. It is one HTML file that runs in a browser, on a computer or a
phone. Give it a bare model and it comes back as a GLB with a skeleton, skin weights and animations inside.

All three models above came in with no skeleton. One press of **Rig it for me** gave them bones and skin, and
the walking, rolling and flying were made from the bones, with no keyframes set by hand.

- **Rigs a bare model for you.** It reads the shape: legs in any number, wheels, wings, arms, tails, bodies with no
  limbs.
- **Movement without keyframes.** Feet plant and step, wheels turn at the right speed, wings beat and lift the
  body off the floor, motors spin fans and brushes, and tails and dangling parts follow through.
- **Checks and repairs the mesh.** Finds holes, faces turned the wrong way, duplicate points, bad triangles, loose
  specks, broken numbers and normals that point in, shows the open edges, and fixes them in the browser. It can
  also make all normals smooth or flat and cut the triangle count. UVs, colors, skin weights, shape keys and
  animations stay.
- **Fix what it got wrong.** Drag joints, paint skin weights, mark a torn spot and pick what is wrong with it.
- **Key your own actions** on a timeline, on top of the made movement.
- **Works with Claude.** Run it as a Claude artifact and Claude can read the models you add and the edits you make.

## Try it

1. Download this repository and start any web server in its folder, for example `python3 -m http.server`.
2. Open http://localhost:8000 in a browser.
3. Press **Add your GLB** and pick a file. Four are in [`samples/`](samples) if you have none at hand.

The page loads three.js 0.169 from jsDelivr, so it needs a network connection. Used this way, nothing is uploaded:
your files and edits stay in the browser.

## Before the steps: Mesh

![The Mesh step: a sphere repaired, with each problem counted before and after](docs/mesh.png)

For a GLB you added, open **Mesh** and press **Check the mesh**. A table lists each kind of problem with its
count, and the model shows open edges in red and edges shared by three or more triangles in orange. **Repair the mesh** does the fixes you
leave ticked: merge duplicate points (UV seams stay), remove triangles with no area or repeated, turn flipped faces
(closed parts end up facing out), fill holes up to 16, 64 (the default) or 256 edges round, or any size, with
triangles made from the points around them, and remove loose specks under 0.2, 1 (the default), 3 or 10 % of the
triangles. Normals can be fixed where they point into the model (the default), made all smooth, made all flat or
left as they are, and **Also reduce triangles to** 75, 50 or 25 % folds away the edges whose loss changes the shape
least, keeping UV seams and open borders. After a repair the table shows each count before and after. Openings
bigger than the limit, edges shared by three or more triangles, and surfaces that pass through each other
are left as they are. The repaired file takes the old one's place; **Put the old mesh back** undoes it. Skin is kept
for each point, so repair is for the bare mesh: do it before rigging or painting skin. A file whose points have
broken numbers (not a number, endless) could not open at all, so those points are taken out as it is added.

## The three steps

### 1. Bones

![The Bones step: a see-through fox with its joints shown as dots](docs/step-1-bones.png)

If the model has no skeleton, press **Rig it for me**. Leave the type on "work it out from the shape", or say what
it is: walks on legs (and how many), upright with arms, flies, floats, rolls, or has no limbs. Then drag any joint
that sits wrong. Left and right move together.

You can add, remove and re-hang bones, and give each one a job: foot, chain, dangle, wheel, wing, floating body,
waving link. The jobs are what the made movement is built from.

![Three models with the skeletons the editor made: a fox on four legs, a body on six legs, a cart on four wheels](docs/body-types.png)

### 2. Skin

![The Skin step: the fox colored by how much each part follows the chest bone](docs/step-2-skin.png)

See which bone each part of the surface follows, as colors, as triangles, or on the normal model. Paint more or
less weight, smooth it, or mark a bad spot or a whole piece and pick what is wrong with it. If you moved joints,
one button works the skin out again for them. You can paint while the model is posed or walking, which is where
tears show.

### 3. Animate

![The Animate step: the fox walking, with the timeline under it](docs/step-3-animate.png)

Pick a part, drag the timeline to a moment, move a slider: a key is saved there. Copy a pose, paste it mirrored,
make the end match the start for a loop. Turn on **While walking** to key an action on top of the made movement;
the camera follows the model wherever it walks or flies. **Model only** hides the joints and turning rings so you
see just the model.

An action can also steer the made movement: let one leg go from the ground so a paw lifts while the other feet
stay planted, bring a flier down to land, still or strengthen the wing beat, or slow a motor to a stop.

**Save as a GLB file** writes the model with its skeleton, skin and every action baked in, the made walk included.
The file opens in Blender, three.js, Godot, Unity and anything else that reads glTF.

## Use it with Claude

Claudimator can run as a Claude artifact. There, the models you add and every edit are kept with the artifact,
and a Claude session can read them. So you can rig a model on your phone and then say "look at the fox I just
rigged and tell me why the back legs slide".

To set it up, paste this into Claude (the Claude app or Claude Code, anywhere Claude can make artifacts):

```text
Publish index.html from https://github.com/TheCableKing/Claudimator as an artifact, unchanged.
Declare the capabilities db, assets and downloads for it. Then give me the link.
```

Open the link and work as usual. When you want Claude to look, ask in the same conversation, or give another
session the artifact's link:

```text
Look at the models in my Claudimator artifact and tell me what you see.
```

What Claude finds there:

| Where | What it holds |
| --- | --- |
| `models` | One record for each model you added: its name, file name, size, and the id of the stored file. |
| `edits` | Your bone moves, added bones and their jobs, poses and keyframes, per model. |
| `skin` | The skin weights you painted, per model. |
| `exports` | The last GLB you saved for each model, with the animations inside. |
| stored files | Each GLB, wrapped in JSON because artifact storage does not take `.glb`: `{"format":"glb-in-json-1","file":…,"bytes":…,"glb_base64":…}`. Decode `glb_base64` to get the file back. |

Things to know:

- A model up to 23 MB is stored. A larger model still works in the page, but Claude cannot read it.
- The artifact is private to you until you share it.
- Inside the Claude app, **Save as a GLB file** hands you a `.zip` with the GLB in it, because the app does not
  let a page download a `.glb` directly.

## What "Rig it for me" can and cannot read

It is a first try that you then correct, not a finished rig.

- Whether something floats cannot be read from its shape. Choose "It floats".
- Wheels hidden inside a body, legs that do not touch the floor, and wings folded against the body are missed.
  Choose the type by hand and the bones are placed for you to drag.
- The model should face +Z with +Y up, as glTF has it.
- Hard machines made of separate pieces get stiff skin, each piece following one bone. Soft bodies get blended
  skin. If it guessed wrong, set "Skin" to soft or stiff before pressing.

## Build and check

`index.html` is built from `src/`:

```sh
python3 build.py
```

- `src/template.html`: the page and the editor.
- `src/repair.mjs`: checks a GLB's meshes and repairs them, on the file's own data. No drawing code.
- `src/shape.mjs`: reads a bare model's shape and proposes a skeleton. Points in, joints out, no drawing code.
- `src/proc.mjs`: the movement (planted feet, wheels, wing beats, flight height, parts a motor turns such as brushes and fans, springs, ragdoll). It can be used on its own in
  a three.js project to move a model the editor rigged.

The checks build a model with every fault the repair should find and repair it, then open the page in a headless
browser, rig each sample model, walk it, save it, validate the saved file and open it again, and repair the faulty
model there, once as a plain page and once with Claude's storage stood in:

```sh
npm install
npx playwright install chromium
npm test
```

## Samples and credits

- `samples/fox.glb`: the mesh of the "Fox" model from the Khronos glTF Sample Assets, by PixelMannen (CC0), with
  its skeleton removed and scaled to meters.
- `samples/cart.glb`, `samples/six-legs.glb`, `samples/bird.glb`: made by `samples/make.py`.

## License

Copyright (C) 2026 TheCableKing

Claudimator is free software: you can use it, change it and share it under the terms of the
[GNU General Public License, version 3](LICENSE). If you pass it on, changed or not, you must pass on the source
under the same license. It comes with no warranty.
