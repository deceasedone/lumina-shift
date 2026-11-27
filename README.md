# Lumina-Shift

**A zero-gravity light-weaving puzzle explorer that runs in the browser.**

The ancient quantum core has gone dark. You are the last weaver: a mote of light drifting through its machinery. Fire a beam, then reflect, refract, scatter, polarize and diffract it to wake the core's receivers, open its gates and find the way home.

Every puzzle runs on real optics. Glass obeys Snell's law, haze scatters blue before red, polarizers follow Malus's law and the grating follows the grating equation. The game uses no images or audio files: everything is drawn on an HTML5 canvas and every sound is synthesised live.

## Play it locally

Requires [Node.js](https://nodejs.org/) 18 or newer.

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`) and press **Awaken**.

To build a static site into `dist/`:

```bash
npm run build
```

To host it on GitHub Pages under a project path like `/lumina-shift/`, build with relative asset paths instead:

```bash
npx vite build --base=./
```

## Controls

| Input | Action |
|---|---|
| `W` `A` `S` `D` / arrow keys | Thrusters: you keep drifting after you let go |
| Mouse | Aim |
| Hold left mouse button | Fire your beam |
| `Q` / `E` or mouse wheel | Turn the nearest mirror, polarizer or grating (tap for fine steps) |
| `Shift` | Slow thrust: the same glide with a gentler push |
| `Space` | Anchor: thrusters cut out and you stop dead |
| `C` | Open the codex |
| Hold `R` | Rewind to the last checkpoint |
| `M` | Mute |

## The nine sectors

Each sector is built around one idea and ends in a gate that opens once its receivers are lit. A receiver only wakes to exactly its own colour, and some also need the light to be bright enough.

| | Sector | Phenomenon |
|---|---|---|
| I | Dormant Antechamber | Line of sight: light passes through lattice, you don't |
| II | Hall of Mirrors | Reflection |
| III | Chroma Gallery | Selective absorption by tinted glass |
| IV | Prism Vault | Dispersion and additive colour mixing |
| V | Heart of the Core | Routing a limited set of coloured beams |
| VI | Refractory | Refraction and total internal reflection |
| VII | Scattering Fields | Rayleigh scattering |
| VIII | Polarization Hall | Polarization, partial reflection and absorption |
| IX | Diffraction Spire | Diffraction |

There are also nine echo shards hidden around the core.

## The physics

| Phenomenon | How it's modelled |
|---|---|
| Reflection | Angle of incidence equals angle of reflection, off rotatable mirrors |
| Refraction | Snell's law in vector form, `n₁ sin θ₁ = n₂ sin θ₂`, at every glass face |
| Total internal reflection | Beyond the critical angle `θc = sin⁻¹(1/n)`, light stays inside the glass; a fibre carries it through rock and around a corner |
| Dispersion | A prism splits white light into red, green and blue at different angles |
| Additive colour | Colours are R/G/B bitmasks combined with OR: red + green = yellow, and so on |
| Selective absorption | Tinted glass passes only its own colour |
| Rayleigh scattering | Haze strips blue after a short path and green after a longer one, so white turns yellow, then red |
| Absorption | Smoked glass halves the intensity; haze dims light exponentially (Beer–Lambert) |
| Polarization | Malus's law, `I = I₀ cos²θ`; two crossed polarizers block everything until a third sits between them |
| Partial reflection | A half-silvered mirror reflects 50% and transmits 50% |
| Diffraction | Grating equation `d sin θm = d sin θi + mλ`, with first orders per wavelength; red bends the most, the opposite of a prism |

Every beam carries a colour, an intensity and a polarization axis. The first time you meet a phenomenon, it's added to the in-game **codex** (press `C`) with its law and a short explanation.

## Saving

- A checkpoint is saved every time a gate opens. **Continue** on the title screen picks up from the last one, even after closing the browser.
- Hold `R` to rewind to that checkpoint, for example if you've scrambled a puzzle. Your run time and the shards you found are kept.
- Codex entries are kept between runs.

All of this is stored in the browser's `localStorage`. There's no server and no account.

## Project structure

```
index.html          page shell, HUD, title/win screens and styles
src/lightEngine.js  simulation: zero-g movement, collisions, raycasting, optics, checkpoints (no DOM)
src/world.js        the map, puzzle layout, sector hints and codex text
src/main.js         rendering, lighting and darkness, input, audio, HUD
```

The engine has no DOM code, so it can run headlessly in Node, which is useful for testing puzzle solutions.

## Built with

- Vanilla JavaScript and the Canvas 2D API
- Web Audio API for all sound
- [Vite](https://vitejs.dev/) for the dev server and build
