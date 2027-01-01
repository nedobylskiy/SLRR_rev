import { gameVersionMatches, ENGINE_GAME_VERSION, type ModEntry, type ModRegistry, type ModSetting } from '../runtime/mod-settings';

/**
 * Every mod with its manifest details and the settings it declares, as controls. Used by the
 * settings window (`place: 'config'`) and the debug panel (`place: 'debug'`); a setting shows
 * in both unless it says `"show": "config"` or `"show": "debug"`. Returns a function that
 * removes the panel's subscription.
 */
export function mountModSettings(container: HTMLElement, registry: ModRegistry, place: 'config' | 'debug'): () => void {
  const root = document.createElement('div'); root.className = 'mod-settings'; container.append(root);
  // Controls are rebuilt only when the list of mods or settings changes, so a slider being dragged
  // keeps its focus while its value updates.
  let shape = '';
  const updaters: (() => void)[] = [];
  const open = new Set<string>();
  const draw = () => {
    const next = JSON.stringify(registry.mods.map(m => [m.manifest.id, m.state, m.error, registry.enabled(m.manifest.id), m.manifest.settings.map(s => s.key)]));
    if (next === shape) { for (const update of updaters) update(); return; }
    shape = next; updaters.length = 0;
    for (const details of root.querySelectorAll<HTMLDetailsElement>('details[data-mod]')) if (details.open) open.add(details.dataset.mod!); else open.delete(details.dataset.mod!);
    root.replaceChildren(element('strong', 'Mods'));
    if (!registry.mods.length) root.append(element('span', 'No mods loaded. Put a mod folder with mod.json into mods/ and start the game.', 'mod-settings-empty'));
    for (const mod of registry.mods) root.append(modBlock(mod));
  };
  const modBlock = (mod: ModEntry) => {
    const { manifest } = mod, details = document.createElement('details');
    details.className = 'mod-settings-mod'; details.dataset.mod = manifest.id; details.open = open.has(manifest.id);
    const summary = document.createElement('summary');
    summary.append(element('b', manifest.name), element('span', manifest.version ? `v${manifest.version}` : '', 'mod-settings-meta'));
    const state = registry.enabled(manifest.id) ? mod.state : 'disabled';
    const badge = element('span', state === 'loaded' ? 'on' : state, 'mod-settings-state'); badge.dataset.state = state; summary.append(badge);
    details.append(summary);
    const meta = [manifest.author && `by ${manifest.author}`, manifest.gameVersion && `for game ${manifest.gameVersion}`, `folder mods/${manifest.id}`].filter(Boolean).join(' · ');
    details.append(element('div', meta, 'mod-settings-meta'));
    if (manifest.description) details.append(element('p', manifest.description, 'mod-settings-description'));
    if (manifest.gameVersion && !gameVersionMatches(manifest.gameVersion))
      details.append(element('div', `Made for game ${manifest.gameVersion}; this engine plays ${ENGINE_GAME_VERSION}.`, 'mod-settings-warning'));
    for (const warning of mod.warnings) details.append(element('div', warning, 'mod-settings-warning'));
    if (mod.error) details.append(element('div', mod.error, 'mod-settings-error'));
    const enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.checked = registry.enabled(manifest.id);
    enabled.onchange = () => registry.setEnabled(manifest.id, enabled.checked);
    const enabledRow = row('Enabled', 'Takes effect the next time the game starts');
    enabledRow.append(enabled); details.append(enabledRow);
    const shown = manifest.settings.filter(s => s.show === 'both' || s.show === place || s.show === undefined);
    for (const setting of shown) details.append(control(mod, setting));
    if (shown.length) {
      const actions = element('div', '', 'mod-settings-actions'), reset = document.createElement('button');
      reset.type = 'button'; reset.textContent = 'Defaults'; reset.onclick = () => registry.resetSettings(manifest.id);
      actions.append(reset); details.append(actions);
    }
    return details;
  };
  const control = (mod: ModEntry, setting: ModSetting) => {
    const id = mod.manifest.id, line = row(setting.label ?? setting.key, setting.description);
    const set = (value: unknown) => registry.set(id, setting.key, value);
    const current = () => registry.value(id, setting.key);
    if (setting.type === 'boolean') {
      const input = document.createElement('input'); input.type = 'checkbox'; input.onchange = () => set(input.checked);
      updaters.push(() => { input.checked = current() === true; }); line.append(input);
    } else if (setting.type === 'number') {
      const input = document.createElement('input'), output = document.createElement('output');
      Object.assign(input, { type: 'range', min: String(setting.min), max: String(setting.max), step: String(setting.step ?? (setting.max - setting.min) / 100) });
      input.setAttribute('aria-label', setting.label ?? setting.key);
      input.oninput = () => set(Number(input.value));
      const digits = Math.max(0, Math.min(4, -Math.floor(Math.log10(setting.step ?? (setting.max - setting.min) / 100))));
      updaters.push(() => { const value = Number(current()); input.value = String(value); output.textContent = value.toFixed(digits); });
      line.append(input, output);
    } else if (setting.type === 'select') {
      const select = document.createElement('select');
      for (const option of setting.options) select.append(Object.assign(document.createElement('option'), { value: option.value, textContent: option.label }));
      select.onchange = () => set(select.value);
      updaters.push(() => { select.value = String(current()); }); line.append(select);
    } else if (setting.type === 'color') {
      const input = document.createElement('input'); input.type = 'color'; input.oninput = () => set(input.value);
      updaters.push(() => { input.value = String(current()); }); line.append(input);
    } else {
      const input = document.createElement('input'); input.type = 'text'; input.onchange = () => set(input.value);
      updaters.push(() => { if (document.activeElement !== input) input.value = String(current()); }); line.append(input);
    }
    updaters.at(-1)!();
    return line;
  };
  draw();
  const unsubscribe = registry.subscribe(draw);
  return () => { unsubscribe(); root.remove(); };
}

function row(label: string, title?: string) {
  const line = element('label', '', 'mod-settings-row'); line.append(element('span', label));
  if (title) line.title = title;
  return line;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, className?: string) {
  const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node;
}
