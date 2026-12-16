# ITSY WebAR · Be Kind Movement

Open WebAR rebuild of the 2021 ITSY AR app (BCVR Immersive for Be Kind Movement). Six short animated episodes with ITSY, the friendly neighbourhood spider, placed on a real table or floor.

Live: https://itsy.bcvr.io

## How it runs
Static files only, no build step, no keys. three.js r170 is bundled in `vendor/`.

Three modes, picked automatically when the user taps START:
1. **WebXR surface tracking** (Android Chrome): `immersive-ar` with hit-test. A ring shows on the detected surface, tap to place. The HUD and menu stay on screen through `dom-overlay`.
2. **World tracking** (iPhone Safari, which has no WebXR): 8th Wall Engine binary (SLAM), self-hosted in `vendor/8thwall/`, unmodified, under the Niantic Spatial XR Engine License (credit line on the welcome screen). The surface you point at when tracking starts becomes the floor; tap to place.
2b. **Camera mode** (fallback if the tracker can't start): rear camera plus gyro, no surface lock.
3. **3D viewer** (desktop, or no camera): orbit, pinch or scroll to zoom.

Force a mode for testing with `?mode=xr`, `?mode=slam`, `?mode=cam` or `?mode=view`. `?ep=3&mode=view` jumps straight into episode 3.

After placing: drag to turn the set, pinch to resize, and use the Size button to switch between Table (about 1 m across), Floor (about 2.6 m) and Life size (characters at real child height, about 1.3 m). The spider-web button opens the menu (Choose Episode, Restart Episode, Move the scene, Show Instructions, Learn More). Opening the menu pauses the episode.

## Sets (v1.2)
Each episode sits on a round diorama base with extra scenery built in Blender at export time (`blender-enhance.py` in the project folder): canteen walls, windows and tables (Ep1), corridor walls and side lockers (Ep2), a full running track edge to edge (Ep3), street, road, buildings, cars and lamps (Ep4), bedroom walls, bed and shelves (Ep5), sports hall wall, bleachers and a second hoop (Ep6). Ambient life: swaying trees and plants, birds and drifting clouds outdoors, curtains and flags moving. Characters use full subdivision; ITSY's cap carries the ITSY logo.

## v1.3.6
- "Tap to start" is back as a play button in the middle of the logo screen. That tap starts the ident with sound, which also lets ITSY speak on the cover; a second tap skips the ident.

## v1.3.5
- The ident plays by itself on load, with no tap prompt; tap to skip it. Phones block sound until the first tap, so on a phone the ident and ITSY's first drop-in are silent. The first tap anywhere on the cover, or on ITSY, makes him come down and say hello with sound. Tap ITSY at any time to hear him again.
- The cover fills the screen, with the credits at the bottom.

## v1.3.3
- Sounds remade in FlashBoards: logo sting (ElevenLabs Sound Effects v2), title jingle (ElevenLabs Music). ITSY's hello uses a MiniMax clone of his voice, built from his lines in the episode masters with the music stripped out (Demucs).
- The intro now unlocks audio on click, since iOS ignores pointerdown for that.
- Cover: ITSY drops down in front of the page, says hello, then climbs back up and waits above the title. The cover now fits on one screen.

## v1.3.2
- The ident now waits for a first tap ("Tap to start") so phones allow sound: synth sting timed to the animation (`audio/bcvr-ident.m4a`, made in code). Smoother motion, no overshoot.
- Cover: ITSY lowers in on his thread over a quiet jingle (`audio/title-jingle.m4a`) and says hello in a voice cloned from his lines in the episode masters (`audio/itsy-hello.m4a`); he bobs with his voice and the speech bubble pops as he speaks.

## v1.3.1
- BCVR Immersive Apps ident (CSS animation over the logo, about 3.6 s, tap to skip) before the cover.

## v1.3
- Storybook redesign of the cover, contents, how-to, menu and end card (Fredoka + Nunito, paper cards, dangling ITSY).
- Background life: extra kids borrowed from the other episodes walk loops round each set (walk cycle from Boy C, Ep4, root motion stripped); dog walker and dog, pigeons pecking at the bus stop, a cat on the bed, school bags, bikes, a post box, hurdles, lunch trays.
- Sound: a quiet looping ambience per episode (20% under the original mix) plus positional HRTF spot effects (dog, cat, pigeons, birds, car, ball, laughter, footsteps) played from `SFX_<sound>_<seconds>` anchor nodes in each model. Effects generated with Higgsfield (Mirelo SFX), levelled and looped in `audio/sfx/`.
- Tap ITSY at any time for a hop, a sparkle and a kindness tip from the episode's lesson.
- Models are compressed with `opt.sh` (meshopt + WebP, flatten and prune off, then a prune that keeps leaf nodes so the SFX anchors survive).

## Sync
Animation is driven by the Web Audio clock, so picture stays locked to the final mix. Wind chimes play for 1.4 s, then the episode master starts at frame 0. On episodes 4 and 5 the audio runs 1 to 1.5 s past the last animation frame; the final pose holds until the audio ends.

## Sources
- `models/epN.glb`: exported from `Blender Animation Projects/Episode N.blend` (30 fps, frames 0 to end, modifiers applied, subdivision capped at level 1), then meshopt compressed with WebP textures via gltf-transform.
- `audio/epN.m4a`: `Deliverables/190821_Itsy S1_Audio Masters for Govak` (v15_v4), AAC 128 kb/s.
- `audio/menu-loop, button, menu, chimes`: `EXTRA APP MUSIC & SFX FOR GOVAK`.
- Textures the Blender files referenced from the animator's machine (spider eyes, caps, shirts, phone screen, sandwich, sticky note, clock, skateboard, tree, court floor, bus stop, the Episode 5 social media cards) were missing, so they were redrawn to match the 2021 renders. If the originals turn up, drop them into the export step and re-export.

## Deploy
GitHub Pages via `.github/workflows/pages.yml`, custom domain from `CNAME` (itsy.bcvr.io). DNS: a CNAME record `itsy` → `bcvrio.github.io` in Squarespace.
