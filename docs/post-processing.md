# Post-processing

Optional screen-space effects for the main 3D view ([post-processing.ts](../src/render/post-processing.ts),
settings in [post-fx-settings.ts](../src/render/post-fx-settings.ts)). Everything is off by default.
With all effects off the scene is drawn straight to the canvas, as before, and no extra GPU memory is allocated.

## Where to switch them on

- **Debug panel** (the playground, or `Ctrl+Shift+U` on `game.html`): the *Post-processing* group under the map
  options has Bloom (strength, threshold, radius), Light balance (strength), Exposure and Reset.
- **Mobile settings** (the gear on the touch toolbar): *Graphics* with Bloom and Light balance.

Both panels edit one shared copy of the settings, saved in `localStorage` under `slrr-post-fx`.

## Pipeline

1. The scene is rendered into a half-float target with 4× MSAA (8-bit if the device cannot render to float).
2. **Bloom**: a soft-knee threshold with firefly suppression, a dual-filter downsample chain (half resolution down
   to a short side of 8 px, at most six levels) and a tent upsample that adds each coarser level onto the finer one.
   *Radius* is the weight of each coarser level; the result is normalized so the radius changes the spread, not the
   brightness. The threshold is linear brightness before exposure: daylight textures rarely pass the default 0.9,
   so the glow shows mostly on lamps, headlights, tail lights and sun highlights.
3. **Light balance**: a 32×32 log-luminance image, a centre-weighted average and eye adaptation on the GPU
   (1×1 ping-pong targets, no read-back). It follows a brighter scene at a rate of 2.5/s and a darker one at 1.2/s.
   Exposure is `(0.18 / average) ^ strength`, limited to `[1 / (1 + s), 1 + 1.5 s]` (0.67–1.75 at the default 0.5).
   Highlights above 0.7 roll off smoothly towards white instead of clipping; the roll-off scales by the brightest
   channel, so bright colours keep their hue.
4. The final pass adds the bloom, applies the exposure and roll-off, converts to sRGB and adds ±½ LSB dither
   against banding from the float buffer.

The post passes add to `renderer.info` instead of resetting it, so draw statistics still describe the whole frame.

## Notes

- Custom shaders that wrote display (sRGB) values straight to `gl_FragColor` would look brighter in the linear
  float target. The tire smoke shader was the only one; it now writes a linear colour and includes
  `colorspace_fragment`.
- GPU occlusion debug overlays draw after the final pass without the scene depth.
- Measured once in Free Ride at dusk: average luminance 0.072, so the light balance chose about 1.58× exposure.
