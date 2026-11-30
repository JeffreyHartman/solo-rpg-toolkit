# AI image models for map art

Date: 2026-11-29

Ticket: [#55](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/55)

Question: which AI image model or tool can make map art for a campaign map, and how can
the harness drive it with no manual work from the owner?

Each claim has a source key. The sources are at the end. "Not verified" marks a claim
that I did not trace to a primary source. "Measured" marks a fact from the test
machine.

Test machine: a 12 GB NVIDIA GPU (RTX 3060 class), 32 GB RAM, Linux, and a ComfyUI
0.34 install. That install has two SDXL checkpoints, FLUX.1 Fill [dev] with its text
encoders, no ControlNet models, and no custom nodes.

## Summary

1. **Yes, a program can drive ComfyUI with no UI.** A script sends an API-format
   workflow to `POST /prompt`, waits on the `/ws` socket or polls `/history/{id}`, and
   downloads the PNG from `/view`. ComfyUI ships example scripts that do this
   [CUI-ROUTES] [CUI-EX].
2. **Layout control works in core ComfyUI with no custom nodes.** The core nodes
   `ControlNetLoader`, `ControlNetApplyAdvanced` and `SetUnionControlNetType` load and
   apply a union ControlNet [CUI-NODES] [CUI-UNION]. The engine draws the control image
   itself from the area shapes, so no preprocessor node is necessary.
3. **Best local stack:** an SDXL checkpoint, an SDXL battle-map LoRA, and the xinsir
   ControlNet Union ProMax (Apache-2.0) with the `canny/lineart` control type
   [XINSIR] [CIV-BML].
4. **Midjourney has no API.** Its guidelines say that automation of the service is
   "strictly prohibited" [MJ-GUIDE]. It is out.
5. **Hosted fallback:** official APIs cost about $0.01 to $0.13 for one 1 MP map. Only
   the BFL FLUX.1 Canny/Depth [pro] endpoints take a control image for layout
   [BFL-PRICE] [BFL-CANNY] [GEM-PRICE] [OAI-PRICE].
6. **Masks come from the area shapes, not from the image.** The image is made to fit the
   map's background rectangle. Thus the engine draws one mask for each area directly from
   its shape. The flood fill in `docs/fog-map.md` is necessary only for an image that the
   engine did not make.

## 1. ComfyUI through its HTTP API

### Can a program send a fixed workflow and get the image back?

Yes. The server routes are in `server.py`, and the docs list them [CUI-ROUTES]:

| Route | Use |
|---|---|
| `POST /upload/image` | Upload the control image. |
| `POST /prompt` | Queue a workflow. The body is `{"prompt": <api json>, "client_id": ..., "prompt_id": ...}`. The reply holds `prompt_id`, or `error` and `node_errors`. |
| `GET /ws?clientId=...` | A socket that sends `executing`, `progress` and `executed` messages. An `executing` message with `node: null` for your `prompt_id` means the run is done. |
| `GET /history/{prompt_id}` | The outputs of a finished run, with file names. |
| `GET /view?filename=&subfolder=&type=` | The image bytes. |
| `POST /interrupt`, `POST /free` | Stop a run. Unload models. |

The repo file `script_examples/websockets_api_example.py` does the full loop with only
`urllib` and `websocket-client` [CUI-EX]. The server validates the workflow before it
queues it, and it returns node errors as JSON [CUI-SERVER].

The workflow must be in **API format**. The UI makes this file with
`File → Export Workflow (API)`. The file is a dict of node id to `class_type` and
`inputs`. A link is `[node_id, output_index]`. The format has no layout data
[CUI-APIFMT]. A script changes a value by node id, for example `inputs.seed` on the
`KSampler` node or `inputs.text` on a `CLIPTextEncode` node.

The owner does not need the UI. The harness can keep one API-format JSON file in the
repo as a template and fill in the prompt, the seed and the control image name. The
template refers to model files by file name only, so the repo ships no weights.

The server listens on `127.0.0.1:8188` by default. The flags `--listen`, `--port`,
`--output-directory` and `--disable-auto-launch` exist [CUI-ARGS].

### Which models make top-down maps?

| Model | Base | Type | Notes | Image use |
|---|---|---|---|---|
| DnD Battlemaps Generator [CIV-BML] | SDXL 1.0 | LoRA, 22 MB | Trigger "dnd battle map, top down view, 2d". Weight 0.7 to 0.9, CFG 4.5 to 6, 30 to 40 steps. Trained with no grid. | Civitai lists "Image" as an allowed commercial use. |
| Mapcraft [CIV-MAPCRAFT] | SDXL, Illustrious, NoobAI, Flux.1 D, Anima | LoRA | Trigger "mapcraft, battle map, top-down view, from above, no humans". | "Image" is not in the list of allowed commercial uses. |
| D&D Battlemaps SDXL 1.0 [CIV-BMCK] | SDXL 1.0 | Checkpoint, 6.6 GB | No trigger. CFG 2 to 3. The author says 1024 x 1024 gives about 24 x 24 squares. A separate x2 upscale model exists. | "Image" is not in the list of allowed commercial uses. |

Civitai blocks page fetches. The facts above come from the public Civitai API
(`/api/v1/models/{id}`). I did not test any of these models.

The two SDXL checkpoints on the test machine are a photo model and an anime model. Neither
is a map model. The phase 2 prototype needs SDXL Base 1.0 (or the battle-map checkpoint)
plus the LoRA.

### GPU memory and time

- **SDXL plus ControlNet.** The SDXL fp16 checkpoint file is 6.9 GB. The xinsir union
  ControlNet has 1B parameters in F16 [XINSIR], so it is about 2 GB. This total fits in
  12 GB. Not measured. Third-party guides give 8 GB minimum for SDXL and 10 GB with
  ControlNet (not verified).
- **FLUX.1 [dev] class (12B).** Measured: FLUX.1 Fill [dev] in fp16 runs on the 12 GB
  GPU with ComfyUI's dynamic VRAM offload. One run took 80 to 110 s. That is 20 steps at
  2.6 to 3.4 s each, plus 12 to 37 s to load. The image size of those runs is not known.
- **SDXL time.** Not measured. SDXL has about one fifth of the parameters of FLUX.1
  [dev], so one map takes less time than the FLUX run. The prototype must measure it.

## 2. Hosted options

### Midjourney

Midjourney has no public API. Its community guidelines say: "With a few rare exceptions
that are explicitly granted, Midjourney does not provide an API, nor provide third-party
apps or scripts, and automating interactions with Midjourney service is strictly
prohibited according to our Terms of Service" [MJ-GUIDE]. Third-party "Midjourney API"
services drive user accounts, and that breaks these terms. Midjourney is out.

### Official image APIs

These are official APIs. Automated use is their purpose. Prices are for one image.

| Service | Model | Price | Layout input |
|---|---|---|---|
| Black Forest Labs [BFL-PRICE] | FLUX.2 [klein] 4B | $0.014 for the first MP, $0.001 for each more MP | Reference images, no control image. |
| | FLUX.2 [pro] | $0.03 for the first MP, $0.015 for each more MP | Reference images, no control image. |
| | FLUX 3 Image Klein | $0.009 at 1K, $0.014 at 2K | Not verified. |
| | FLUX 3 Image | $0.048 at 1K, $0.10 at 2K | Not verified. |
| | FLUX.1 Canny [pro], Depth [pro] | Not listed on the page that I read | **Yes.** `control_image` field [BFL-CANNY]. |
| Google Gemini API [GEM-PRICE] | Nano Banana 2.1 | $0.0336 at 1K, $0.0504 at 2K (batch: half) | Image input, no control image. No free tier for image output. |
| | Nano Banana Pro | $0.134 at 1K or 2K | Same. |
| OpenAI [OAI-PRICE] [OAI-IMG] | gpt-image-1-mini to gpt-image-2.6 | Billed by tokens: $8 to $32 for each 1M image output tokens. No per-image figure on the page. | A mask on the edit endpoint, but "Masking with GPT Image is entirely prompt-based". |

A 2048 x 2048 map (4 MP) costs $0.017 on FLUX.2 [klein] 4B and $0.075 on FLUX.2 [pro]
(arithmetic from [BFL-PRICE]).

FLUX.2 [dev] has no hosted BFL API. BFL lists it as "Local only" [BFL-PRICE].

I did not read the full terms of use of BFL, Google or OpenAI. The prices above are from
their own pricing pages on 2026-11-29.

## 3. Map-specific tools

| Tool | Price | AI | Takes an engine layout | Export |
|---|---|---|---|---|
| Dungeondraft [DD] | $19.99 once | No | No. It is a manual editor. It has a modding API. | Universal VTT (PNG plus walls, portals, lights, pixels per grid) [DD-UVTT] |
| Dungeon Alchemist [DA] | $44.99 | "does not use any generative AI/LLM's" | No. Procedural rooms in a manual 3D editor. Linux is listed. | Print, VTT |
| Watabou One Page Dungeon [WATABOU] | Free | No | No. It makes its own layout. | PNG, JSON (no published schema) |

No map tool that I found takes a layout from a program and returns art with no UI.
These tools are manual editors or generators with their own layouts. They are not a
path to art with no manual work.

The Universal VTT format is useful for a different reason. A `.dd2vtt` or `.uvtt` file
holds the map image, the grid scale and the wall lines [DD-UVTT] [R20-UVTT]. A later
importer can read it to make areas for an image that the owner already has.

## 4. Layout control

The image areas must match the map areas, or fog reveals the wrong part of the image.
A plain text prompt gives no such match. A control image gives it.

### Local: ControlNet in ComfyUI

- The xinsir ControlNet Union SDXL (ProMax) supports 12 control types, which include
  canny, lineart, MLSD, scribble and segment. Its license is Apache-2.0 [XINSIR].
- Core ComfyUI has the `SetUnionControlNetType` node. Its types are `openpose`,
  `depth`, `hed/pidi/scribble/ted`, `canny/lineart/anime_lineart/mlsd`, `normal`,
  `segment`, `tile` and `repaint` [CUI-UNION].
- The docs say that core ComfyUI does not include all preprocessors [CUI-CN]. The
  harness does not need them. A preprocessor turns a photo into a line or depth image,
  but the engine already has the lines: it draws them from the area shapes.

Proposed control image: the engine draws the walls of each area shape as white lines on
black, at the pixel size of the output, over the map's background rectangle. Doors and
openings are gaps in the lines. The workflow applies it with type
`canny/lineart/anime_lineart/mlsd`. A flat-color `segment` image (floor, wall, water) is
the second option to test.

For FLUX.1 [dev], the Shakker-Labs ControlNet Union Pro 2.0 supports canny, soft edge,
depth, pose and gray. Its license is the FLUX.1 [dev] non-commercial license, and its
model card shows only Diffusers use [SHAKKER]. FLUX is also slower on a 12 GB GPU (see
section 1). SDXL is the first choice.

### Hosted

FLUX.1 Canny [pro] and Depth [pro] take a `control_image` field [BFL-CANNY]. The other
hosted APIs take reference images or masks, but the layout match is prompt-based
[OAI-IMG]. Thus BFL Canny [pro] is the only hosted fallback that keeps the layout.

### Check the match

ControlNet does not guarantee that the art follows every line. The harness can check the
result with no human. It finds edges in the output (the core `Canny` node, or Pillow) and
compares them with the control lines. If the overlap is low, it runs again with a new
seed. The pass score is an open question.

## 5. Area masks

ADR 0006 places a background image by a rectangle in map units, and an area mask is
render data only. When the harness makes the image from the control image, the image
pixels and the map units have one fixed transform. So:

1. For each area, draw its shape (rectangles and polygons) into a 1-bit image at the
   output size, with the same transform as the control image.
2. Dilate the mask by a few pixels, so the wall art on the edge shows when the area is
   revealed. `docs/fog-map.md` uses 4 to 6 px.
3. Crop each mask to its bounding box and save it as the area's mask file.

This needs no flood fill and no labels. The flood fill, cut lines and leak checks in
`docs/fog-map.md` stay for images that the engine did not make, for example a module
PDF map.

For an image file that the owner brings in, the options are:

- the manual path in `docs/fog-map.md`, or
- a Universal VTT file, when one exists: its wall lines can seed the areas.

## Recommendation for phase 2

1. **Build a local art step on ComfyUI.** Keep one API-format workflow JSON in the
   repo: SDXL checkpoint, battle-map LoRA, xinsir Union ProMax with type
   `canny/lineart`, one `KSampler`, `SaveImage`. A small Python client fills in the
   prompt, seed and control image, uploads the control image, posts the workflow, waits
   on `/ws`, and downloads the PNG. It uses only the standard library and
   `websocket-client`.
2. **The engine draws the control image and the masks** from the area shapes and the
   background rectangle. The Referee writes the shapes and a short art prompt (terrain,
   mood). It does not touch pixels.
3. **Check the result** with an edge-overlap score and retry with a new seed.
4. **The owner runs ComfyUI as a server.** The harness only talks to its URL. The
   harness does not install or start ComfyUI. The setup note lists the three model files
   to download.
5. **Keep the styled render as the default.** Art is an option on a map. If ComfyUI is
   not reachable, the map uses the styled render (ADR 0006 `background: none`).
6. **Leave the hosted path for later.** If local quality fails, add a BFL FLUX.1
   Canny [pro] client behind the same interface. Do not use Midjourney.

Prototype first (a `prototype/map-art` branch): make three synthetic maps (rooms, a
cave, a corridor maze), run the workflow, and measure time, VRAM and the edge-overlap
score.

## Open questions

- Does the SDXL LoRA plus union ControlNet follow wall lines well enough for area fog?
  What overlap score is good enough?
- Which control image works best: thin lines, thick lines, or a flat `segment` map?
- How does one image cover a map larger than about 24 x 24 squares? Options: a larger
  output, tiles with outpainting (FLUX.1 Fill [dev] is on the test machine), or the
  x2 upscale model [CIV-BMCK].
- How long does one SDXL map take on a 12 GB GPU?
- Do the Civitai downloads need a login or an API token? Not verified.
- Which model licenses fit if the toolkit ever ships art, not only a workflow file?

## Sources

- [CUI-ROUTES] ComfyUI docs, Routes https://docs.comfy.org/development/comfyui-server/comms_routes
- [CUI-APIFMT] ComfyUI docs, Workflow API format https://docs.comfy.org/development/api-development/workflow-api-format
- [CUI-CN] ComfyUI docs, ControlNet tutorial https://docs.comfy.org/tutorials/controlnet/controlnet
- [CUI-EX] ComfyUI repo, `script_examples/websockets_api_example.py` https://github.com/comfyanonymous/ComfyUI/blob/master/script_examples/websockets_api_example.py
- [CUI-SERVER] ComfyUI repo, `server.py` (`POST /prompt` handler) https://github.com/comfyanonymous/ComfyUI/blob/master/server.py
- [CUI-ARGS] ComfyUI repo, `comfy/cli_args.py` https://github.com/comfyanonymous/ComfyUI/blob/master/comfy/cli_args.py
- [CUI-NODES] ComfyUI repo, `nodes.py` (`ControlNetLoader`, `ControlNetApplyAdvanced`) https://github.com/comfyanonymous/ComfyUI/blob/master/nodes.py
- [CUI-UNION] ComfyUI repo, `comfy/cldm/control_types.py` and `comfy_extras/nodes_controlnet.py` https://github.com/comfyanonymous/ComfyUI/blob/master/comfy/cldm/control_types.py
- [XINSIR] xinsir/controlnet-union-sdxl-1.0 model card https://huggingface.co/xinsir/controlnet-union-sdxl-1.0
- [SHAKKER] Shakker-Labs/FLUX.1-dev-ControlNet-Union-Pro-2.0 model card https://huggingface.co/Shakker-Labs/FLUX.1-dev-ControlNet-Union-Pro-2.0
- [FLUX-FILL] black-forest-labs/FLUX.1-Fill-dev model card https://huggingface.co/black-forest-labs/FLUX.1-Fill-dev
- [CIV-BML] DnD Battlemaps Generator (SDXL LoRA), Civitai API https://civitai.com/api/v1/models/2164519 (page https://civitai.com/models/2164519)
- [CIV-MAPCRAFT] Mapcraft, Civitai API https://civitai.com/api/v1/models/799901 (page https://civitai.com/models/799901)
- [CIV-BMCK] D&D Battlemaps SDXL 1.0, Civitai API https://civitai.com/api/v1/models/1073005 (page https://civitai.com/models/1073005)
- [MJ-GUIDE] Midjourney Community Guidelines https://docs.midjourney.com/docs/community-guidelines
- [BFL-PRICE] Black Forest Labs pricing https://bfl.ai/pricing and https://docs.bfl.ai/quick_start/pricing
- [BFL-CANNY] BFL API reference, FLUX.1 Canny [pro] with a control image https://docs.bfl.ai/api-reference/tasks/generate-an-image-with-flux1-canny-[pro]-using-a-control-image
- [GEM-PRICE] Gemini API pricing https://aistudio.google.com/docs/pricing
- [OAI-PRICE] OpenAI API pricing https://developers.openai.com/api/docs/pricing
- [OAI-IMG] OpenAI image generation guide https://developers.openai.com/api/docs/guides/image-generation
- [DD] Dungeondraft https://dungeondraft.net/
- [DD-UVTT] Dungeondraft Encyclopaedia, Universal VTT https://dungeondraft-encyclopaedia.gitbook.io/guide/final-steps/exporting-your-map/universal-vtt
- [R20-UVTT] Roll20 help, UVTT support https://help.roll20.net/hc/en-us/articles/41643201127831-Universal-Virtual-Tabletop-UVTT-Support
- [DA] Dungeon Alchemist on Steam https://store.steampowered.com/app/1588530
- [WATABOU] One Page Dungeon keyboard shortcuts (J exports JSON) https://watabou.itch.io/one-page-dungeon/devlog/491830/keyboard-shortcuts
