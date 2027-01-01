// FPS meter: an example of the mod OSD (docs/script-mods.md, "Drawing over the game").
// OSD space is the game's: x and y from -1 to 1 across a 16:9 screen, y down, 0 0 in the centre.
// Shipped switched off: turn it on in the Mods section of the settings window or the debug panel.

export default ({ osd, render, settings }) => {
  const panel = osd.rect(0, 0, 0.42, 0.13, { color: '#0b1014b3', depth: 0 });
  const text = osd.text('', 0, 0, { depth: 1 });
  // The button folds the panel to the frame rate alone (the same as the "Frame time" setting).
  const fold = osd.button('–', 0, 0, 0.06, 0.06, () => settings.set('details', !settings.get('details')), { depth: 2, size: 0.03 });

  let fps = 0, slowest = 0;
  const write = () => text.setText(settings.get('details')
    ? `${fps.toFixed(0)} FPS\nslowest ${(slowest * 1000).toFixed(1)} ms`
    : `${fps.toFixed(0)} FPS`);

  const place = () => {
    const details = settings.get('details'), size = settings.get('size');
    const width = details ? 0.46 : 0.28, height = size * (details ? 2 : 1) * 2.6 + 0.04;
    const corner = settings.get('corner'), right = corner.endsWith('right'), bottom = corner.startsWith('bottom');
    const x = right ? 0.98 - width / 2 : -0.98 + width / 2, y = bottom ? 0.97 - height / 2 : -0.97 + height / 2;
    panel.setPosition(x, y, width, height);
    // Text is placed by its top-left corner.
    text.setPosition(x - width / 2 + 0.03, y - height / 2 + 0.03);
    text.setStyle({ color: settings.get('color'), size });
    fold.setPosition(x + width / 2 - 0.045, y - height / 2 + 0.045);
    fold.setText(details ? '–' : '+');
    write();
  };
  place();
  settings.onChange(place);

  let frames = 0, since = 0, worst = 0;
  render.onFrame(({ time, dt }) => {
    frames++; worst = Math.max(worst, dt);
    if (time - since < 0.5) return;
    fps = frames / (time - since); slowest = worst;
    frames = 0; since = time; worst = 0;
    write();
  });
};
