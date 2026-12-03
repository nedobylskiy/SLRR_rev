// World editor: place the game's own objects and cars in the loaded map, move and turn them with
// handles or numbers, keep them in a tree of groups, and save, import and export the layout.
// Everything here goes through the engine's mod API (docs/script-mods.md): `world` places and edits,
// `osd.element()` holds the panels, `storage` keeps one layout per map.
//
// A layout file:
//   { "format": "slrr-world-layout", "version": 1, "map": "maps/city.rpk", "nodes": [
//       { "type": "group", "id": "…", "name": "Cones", "open": true, "visible": true, "children": [ … ] },
//       { "type": "object", "id": "…", "name": "kuka_a", "item": "objects.rpk:0x175",
//         "position": [x, y, z], "rotation": [pitch, yaw, roll], "physics": false, "collision": true, "visible": true } ] }
// Position is in metres, rotation in degrees. `item` is a key of world.catalog(). `physics` on an object
// lets hits move it; on a car it keeps the car awake from the start instead of asleep until something hits it.

const FORMAT = 'slrr-world-layout';
const VERSION = 1;

export default ({ world, osd, storage, settings, render, three, log }) => {
  const root = osd.element();
  root.classList.add('world-editor');
  const style = document.createElement('style');
  style.textContent = CSS;
  root.append(style);

  // ---- state -------------------------------------------------------------------------------
  let mapPack;                 // the map whose layout is open
  let layout = { nodes: [] };  // { nodes: Node[] }
  const objects = new Map();   // node id -> WorldObject
  const errors = new Map();    // node id -> why it could not be placed
  let selectedId;
  let armed;                   // a catalogue item waiting for a click in the world
  let catalog;                 // Promise of world.catalog()
  let open = false;
  let loadRun = 0;
  let snapping = false;
  let counter = 0;
  const newId = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`;

  // ---- layout tree helpers -------------------------------------------------------------------
  const walk = (nodes, visit, parent) => { for (const node of nodes) { visit(node, parent); if (node.type === 'group') walk(node.children, visit, node); } };
  const locate = (id, nodes = layout.nodes, parent) => {
    for (const [index, node] of nodes.entries()) {
      if (node.id === id) return { node, list: nodes, index, parent };
      if (node.type === 'group') { const found = locate(id, node.children, node); if (found) return found; }
    }
  };
  const ancestorsVisible = id => {
    const chain = [];
    const find = (nodes, path) => { for (const node of nodes) { if (node.id === id) { chain.push(...path); return true; } if (node.type === 'group' && find(node.children, [...path, node])) return true; } return false; };
    find(layout.nodes, []);
    return chain.every(group => group.visible !== false);
  };
  const shown = node => settings.get('show') !== false && node.visible !== false && ancestorsVisible(node.id);
  const objectNodes = (nodes = layout.nodes) => { const list = []; walk(nodes, node => { if (node.type === 'object') list.push(node); }); return list; };
  const nodeOf = object => objectNodes().find(node => objects.get(node.id) === object);
  const selected = () => selectedId ? locate(selectedId)?.node : undefined;
  const save = () => { if (!mapPack) return; try { storage.set(`layout:${mapPack}`, layout); } catch (error) { status(String(error.message ?? error), true); } };

  const sanitize = (nodes, problems) => {
    const out = [];
    for (const raw of Array.isArray(nodes) ? nodes : []) {
      if (!raw || typeof raw !== 'object') { problems.push('an entry is not an object'); continue; }
      const name = typeof raw.name === 'string' ? raw.name.slice(0, 120) : '';
      if (raw.type === 'group') out.push({ type: 'group', id: newId(), name: name || 'Group', open: raw.open !== false, visible: raw.visible !== false, children: sanitize(raw.children, problems) });
      else if (raw.type === 'object' && typeof raw.item === 'string') {
        const vector = (value, fallback) => Array.isArray(value) && value.length === 3 && value.every(n => Number.isFinite(Number(n))) ? value.map(Number) : fallback;
        out.push({ type: 'object', id: newId(), name: name || raw.item, item: raw.item, position: vector(raw.position, [0, 0, 0]), rotation: vector(raw.rotation, [0, 0, 0]),
          physics: raw.physics === true, collision: raw.collision !== false, visible: raw.visible !== false,
          ...(raw.animation && typeof raw.animation === 'object' ? { animation: cleanAnimation(raw.animation) } : {}),
          ...(raw.ragdoll === false ? { ragdoll: false } : {}) });
      } else problems.push(`unknown entry ${JSON.stringify(raw).slice(0, 60)}`);
    }
    return out;
  };

  // ---- placing -------------------------------------------------------------------------------
  const place = async node => {
    errors.delete(node.id);
    try {
      const object = await world.spawn(node.item, { position: node.position, rotation: node.rotation, physics: node.physics, collision: node.collision,
        animation: node.animation, ragdoll: node.ragdoll !== false });
      if (!locate(node.id) || objects.has(node.id)) { object.remove(); return; } // deleted or replaced meanwhile
      objects.set(node.id, object);
      if (!shown(node)) object.setVisible(false);
      return object;
    } catch (error) {
      errors.set(node.id, String(error.message ?? error));
      log(`${node.name}: ${errors.get(node.id)}`);
    }
  };
  const unplace = id => { objects.get(id)?.remove(); objects.delete(id); errors.delete(id); };
  const applyVisibility = () => { for (const node of objectNodes()) objects.get(node.id)?.setVisible(shown(node)); };

  const loadLayout = async pack => {
    const run = ++loadRun;
    for (const id of [...objects.keys()]) unplace(id);
    mapPack = pack; selectedId = undefined; armed = undefined;
    const saved = storage.get(`layout:${pack}`);
    const problems = [];
    layout = { nodes: saved && Array.isArray(saved.nodes) ? sanitize(saved.nodes, problems) : [] };
    // sanitize() gives fresh ids; keep them stable from now on.
    save();
    refresh();
    const nodes = objectNodes();
    if (nodes.length) status(`Placing ${nodes.length} saved object${nodes.length === 1 ? '' : 's'}…`);
    await Promise.all(nodes.map(node => place(node)));
    if (run !== loadRun) return;
    status(errors.size ? `${errors.size} object(s) could not be placed` : nodes.length ? `Placed ${nodes.length} object(s)` : '', errors.size > 0);
    refresh();
  };

  world.onMap(map => {
    catalog = undefined;
    void loadLayout(map.pack);
    toggle.disabled = false;
  });

  // ---- UI: toggle button -----------------------------------------------------------------------
  const toggle = button('World editor', 'we-toggle', () => setOpen(!open));
  toggle.disabled = !world.map();
  toggle.title = 'Place objects and cars in the map';
  root.append(toggle);
  const placeToggle = () => {
    const corner = settings.get('button');
    toggle.hidden = corner === 'hidden' && !open;
    toggle.dataset.corner = corner === 'hidden' ? 'top' : corner;
  };
  placeToggle();

  // ---- UI: panel ---------------------------------------------------------------------------------
  const panel = el('div', 'we-panel'); panel.hidden = true;
  const title = el('div', 'we-title');
  const mapName = el('span', 'we-map');
  title.append(el('strong', '', 'World editor'), mapName, button('×', 'we-close', () => setOpen(false), 'Close the editor (the layout stays)'));

  const addButton = button('+ Add…', 'we-primary', () => openCatalog(), 'Choose an object or car to place (A)');
  const groupButton = button('+ Group', '', () => addGroup(), 'New group in the tree');
  const duplicateButton = button('Duplicate', '', () => duplicate(), 'Copy the selected object (Ctrl+D)');
  const deleteButton = button('Delete', 'we-danger', () => removeSelected(), 'Delete the selection (Del)');
  const actions = el('div', 'we-row-buttons'); actions.append(addButton, groupButton, duplicateButton, deleteButton);

  const moveMode = button('Move', 'we-seg', () => setMode('translate'), 'Move handles (W)');
  const turnMode = button('Turn', 'we-seg', () => setMode('rotate'), 'Turn handles (E)');
  const spaceButton = button('World axes', 'we-seg', () => setSpace(space === 'world' ? 'local' : 'world'), 'Handles along the world or the object axes');
  const snapBox = checkbox('Snap', false, value => { snapping = value; applySnap(); });
  snapBox.title = 'Snap the handles to the steps in the mod settings';
  const modes = el('div', 'we-row-buttons'); modes.append(moveMode, turnMode, spaceButton, snapBox);

  // Time of day: a preview of the picture only (night buildings, lamps, car lights); the game clock stays.
  const clockSlider = document.createElement('input'); clockSlider.type = 'range'; clockSlider.className = 'we-wide';
  clockSlider.min = '0'; clockSlider.max = '1440'; clockSlider.step = '5';
  clockSlider.title = 'See the world at another time of day. Only the picture changes: the game clock stays, and closing the editor goes back to it.';
  const clockLabel = el('span', 'we-clock');
  const clockReset = button('Game clock', '', () => setClock(undefined), 'Back to the game clock');
  const clockRow = el('div', 'we-row-buttons'); clockRow.append(el('span', 'we-label', 'Time'), clockSlider, clockLabel, clockReset);
  let previewing = false;
  function showClock() {
    const minutes = Math.round(world.timeOfDay() / 60) % 1440, hour = Math.floor(minutes / 60);
    if (document.activeElement !== clockSlider) clockSlider.value = String(minutes);
    const night = hour < 6 || hour >= 18;
    clockLabel.textContent = `${String(hour).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')} ${night ? '☾' : '☀'}`;
    clockLabel.title = night ? 'Night: lit windows, street lamps and car lights; no pedestrians' : 'Day';
    clockReset.disabled = !previewing;
  }
  function setClock(minutes) {
    previewing = minutes !== undefined;
    world.previewTimeOfDay(previewing ? minutes * 60 : undefined);
    showClock();
  }
  clockSlider.oninput = () => setClock(Number(clockSlider.value));

  const tree = el('div', 'we-tree');
  const inspector = el('div', 'we-inspector');
  const statusLine = el('div', 'we-status');
  const fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = '.json,application/json'; fileInput.hidden = true;
  const footer = el('div', 'we-row-buttons we-footer');
  footer.append(button('Import…', '', () => fileInput.click(), 'Load a layout file into this map'),
    button('Export', '', () => exportLayout(), 'Save this map\'s layout as a file'),
    button('Clear all', 'we-danger', () => clearAll(), 'Delete every placed object of this map'), fileInput);
  panel.append(title, actions, modes, clockRow, tree, inspector, statusLine, footer);
  root.append(panel);

  let mode = 'translate', space = 'world';
  const setMode = next => { mode = next; world.gizmo.setMode(next); moveMode.classList.toggle('on', next === 'translate'); turnMode.classList.toggle('on', next === 'rotate'); };
  const setSpace = next => { space = next; world.gizmo.setSpace(next); spaceButton.textContent = next === 'world' ? 'World axes' : 'Object axes'; };
  const applySnap = () => world.gizmo.setSnap(snapping ? settings.get('snapMove') : 0, snapping ? settings.get('snapTurn') : 0);
  setMode('translate');

  let statusTimer;
  function status(text, bad = false) {
    statusLine.textContent = text; statusLine.classList.toggle('bad', bad);
    clearTimeout(statusTimer);
    if (text && !armed) statusTimer = setTimeout(() => { if (!armed) statusLine.textContent = ''; }, 6000);
  }

  function setOpen(next) {
    if (next && !world.map()) { status('Load a map first', true); return; }
    open = next;
    panel.hidden = !next;
    toggle.classList.toggle('on', next);
    placeToggle();
    if (next) {
      const surface = world.setEditing(true);
      if (surface && !surface.dataset.worldEditor) {
        surface.dataset.worldEditor = '1';
        surface.addEventListener('keydown', shortcut);
      }
      applySnap(); setMode(mode); setSpace(space);
      showClock();
      select(selectedId);
    } else {
      armed = undefined; closeCatalog();
      world.setEditing(false);
      if (previewing) setClock(undefined);
    }
    refresh();
  }

  // ---- tree --------------------------------------------------------------------------------------
  let dragId;
  function renderTree() {
    tree.replaceChildren();
    mapName.textContent = mapPack ? ` · ${mapPack.replace(/^maps\//, '').replace(/\.rpk$/, '')}` : '';
    if (!layout.nodes.length) { tree.append(el('div', 'we-empty', 'Nothing placed yet. Press “+ Add…” to choose an object or car.')); }
    const rows = (nodes, depth) => {
      for (const node of nodes) {
        const row = el('div', 'we-node');
        row.dataset.id = node.id; row.draggable = true;
        row.style.paddingLeft = `${4 + depth * 14}px`;
        row.classList.toggle('selected', node.id === selectedId);
        row.classList.toggle('hidden-node', !shown(node));
        const caret = el('span', 'we-caret', node.type === 'group' ? (node.open ? '▾' : '▸') : '');
        caret.onclick = event => { event.stopPropagation(); if (node.type === 'group') { node.open = !node.open; save(); renderTree(); } };
        const eye = el('span', 'we-eye', node.visible === false ? '◌' : '●');
        eye.title = node.visible === false ? 'Show' : 'Hide';
        eye.onclick = event => { event.stopPropagation(); node.visible = node.visible === false; applyVisibility(); save(); refresh(); };
        const icon = el('span', 'we-icon', node.type === 'group' ? '▣' : kindIcon(node.item));
        const name = el('span', 'we-name', node.name);
        if (node.type === 'group') name.append(el('span', 'we-count', ` ${objectNodes(node.children).length}`));
        const placed = node.type === 'object' && objects.get(node.id);
        if (placed?.npc) {
          const state = placed.npc.animation();
          name.append(el('span', placed.npc.fallen ? 'we-tag' : 'we-tag we-asleep', placed.npc.fallen ? 'fallen' : state.id === null ? 'rest pose' : state.playing ? state.name : `${state.name} · pose`));
        } else if (placed && node.item.startsWith('cars/')) name.append(el('span', placed.asleep ? 'we-tag we-asleep' : 'we-tag', placed.asleep ? 'asleep' : 'awake'));
        else if (placed?.physics) name.append(el('span', 'we-tag', 'physics'));
        if (errors.has(node.id)) { row.classList.add('failed'); row.title = errors.get(node.id); }
        name.ondblclick = event => { event.stopPropagation(); rename(node, name); };
        row.append(caret, eye, icon, name);
        row.onclick = () => select(node.id, true);
        row.ondragstart = event => { dragId = node.id; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', node.id); };
        row.ondragover = event => {
          if (!dragId || dragId === node.id) return;
          event.preventDefault();
          const box = row.getBoundingClientRect(), into = node.type === 'group' && event.clientY > box.top + box.height * 0.3 && event.clientY < box.bottom - box.height * 0.3;
          row.dataset.drop = into ? 'into' : event.clientY < box.top + box.height / 2 ? 'before' : 'after';
        };
        row.ondragleave = () => { delete row.dataset.drop; };
        row.ondrop = event => { event.preventDefault(); const where = row.dataset.drop; delete row.dataset.drop; if (dragId && where) moveNode(dragId, node.id, where); dragId = undefined; };
        tree.append(row);
        if (node.type === 'group' && node.open) rows(node.children, depth + 1);
      }
    };
    rows(layout.nodes, 0);
    const tail = el('div', 'we-drop-tail');
    tail.ondragover = event => { if (dragId) { event.preventDefault(); tail.classList.add('over'); } };
    tail.ondragleave = () => tail.classList.remove('over');
    tail.ondrop = event => { event.preventDefault(); tail.classList.remove('over'); if (dragId) moveNode(dragId, undefined, 'end'); dragId = undefined; };
    tree.append(tail);
  }

  function moveNode(id, targetId, where) {
    const from = locate(id);
    if (!from) return;
    if (targetId) {
      // A group cannot go inside itself.
      let inside = false;
      if (from.node.type === 'group') walk(from.node.children, node => { if (node.id === targetId) inside = true; });
      if (inside || targetId === id) return;
    }
    from.list.splice(from.index, 1);
    if (!targetId) layout.nodes.push(from.node);
    else {
      const to = locate(targetId);
      if (where === 'into') { to.node.children.push(from.node); to.node.open = true; }
      else to.list.splice(to.index + (where === 'after' ? 1 : 0), 0, from.node);
    }
    applyVisibility(); save(); refresh();
  }

  function rename(node, label) {
    const input = document.createElement('input');
    input.className = 'we-rename'; input.value = node.name;
    label.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = commit => {
      if (done) return; done = true;
      if (commit && input.value.trim()) { node.name = input.value.trim().slice(0, 120); save(); }
      refresh();
    };
    input.onkeydown = event => { if (event.key === 'Enter') finish(true); if (event.key === 'Escape') finish(false); };
    input.onblur = () => finish(true);
  }

  // Where new things go: into the selected group, or next to the selected object.
  function targetList() {
    const current = selectedId && locate(selectedId);
    if (!current) return layout.nodes;
    if (current.node.type === 'group') { current.node.open = true; return current.node.children; }
    return current.list;
  }

  function addGroup() {
    const group = { type: 'group', id: newId(), name: 'Group', open: true, visible: true, children: [] };
    targetList().push(group); save(); select(group.id); refresh();
    const label = tree.querySelector(`[data-id="${group.id}"] .we-name`);
    if (label) rename(group, label);
  }

  // ---- selection and inspector -----------------------------------------------------------------------
  function select(id, fromTree = false) {
    selectedId = id && locate(id) ? id : undefined;
    const node = selected(), object = node?.type === 'object' ? objects.get(node.id) : undefined;
    if (object && world.editing) world.gizmo.attach(object); else world.gizmo.detach();
    if (object && fromTree && world.editing) {
      // Bring a far object into view; a near one stays where the camera is.
      const box = object.bounds(), center = box.getCenter(new three.Vector3());
      if (center.distanceTo(world.viewTarget()) > 60) world.focus(center, Math.max(8, box.getSize(new three.Vector3()).length() * 1.8));
    }
    refresh();
  }

  const fields = {};
  function renderInspector() {
    inspector.replaceChildren();
    npcTime = undefined;
    const node = selected();
    if (!node) { inspector.append(el('div', 'we-hint', 'Click an object in the world or in the tree. Left drag turns the camera, right drag pans, the wheel zooms.')); return; }
    const name = document.createElement('input'); name.className = 'we-input we-wide'; name.value = node.name;
    name.onchange = () => { node.name = name.value.trim().slice(0, 120) || node.name; save(); renderTree(); };
    inspector.append(labelled('Name', name));
    if (node.type === 'group') {
      inspector.append(el('div', 'we-hint', `${objectNodes(node.children).length} object(s). Drag rows onto the group to move them in; new objects go into the selected group.`));
      const actions = el('div', 'we-row-buttons');
      actions.append(button('Drop all to ground', '', () => { for (const child of objectNodes(node.children)) { const object = objects.get(child.id); if (object) { object.settle(); Object.assign(child, object.pose()); } } save(); refresh(); }));
      inspector.append(actions);
      return;
    }
    const object = objects.get(node.id);
    inspector.append(el('div', 'we-item', node.item));
    if (errors.has(node.id)) inspector.append(el('div', 'we-error', errors.get(node.id)));
    const pose = object ? object.pose() : { position: node.position, rotation: node.rotation };
    const grid = el('div', 'we-grid');
    grid.append(el('span'), el('span', 'we-axis', 'X'), el('span', 'we-axis', 'Y'), el('span', 'we-axis', 'Z'));
    const row = (label, key, step, tips) => {
      grid.append(el('span', 'we-label', label));
      fields[key] = pose[key].map((value, axis) => {
        const input = document.createElement('input');
        input.type = 'number'; input.step = String(step); input.className = 'we-input'; input.value = String(value); input.title = tips[axis];
        input.oninput = () => edit(true);
        input.onchange = () => edit(false);
        grid.append(input);
        return input;
      });
    };
    row('Position', 'position', 0.1, ['X (m)', 'Y, height (m)', 'Z (m)']);
    row('Rotation', 'rotation', 1, ['Pitch (°)', 'Yaw, heading (°)', 'Roll (°)']);
    inspector.append(grid);
    if (object?.npc) { renderNpc(node, object); return; }
    const car = node.item.startsWith('cars/');
    const physicsOn = object ? object.physics : !!node.physics;
    // Cars are always whole cars; the box says whether one waits asleep until it is hit.
    const physics = car
      ? checkbox('Asleep until hit', !physicsOn, value => setPhysics(!value))
      : checkbox('Physics', physicsOn, value => setPhysics(value));
    physics.title = car ? 'On: the car stands still and costs nothing until a car hits it, then drives on its own physics and falls asleep again once still. Off: simulated all the time.'
      : 'A body that wakes and moves when a car hits it';
    function setPhysics(value) { node.physics = value; object?.setPhysics(value); if (object) Object.assign(node, object.pose()); save(); refresh(); }
    const flags = el('div', 'we-row-buttons'); flags.append(physics);
    if (!car) {
      const collision = checkbox('Collision', node.collision, value => { node.collision = value; object?.setCollision(value); save(); });
      collision.querySelector('input').disabled = !!object?.physics;
      flags.append(collision);
    } else if (object) {
      flags.append(el('span', 'we-hint we-car-state', object.asleep ? 'now asleep' : 'now awake'));
    }
    inspector.append(flags);
    const tools = el('div', 'we-row-buttons');
    tools.append(button('To ground', '', () => settle(), 'Drop onto the ground (G)'),
      button('Level', '', () => { if (object) { const p = object.pose(); object.setPose({ rotation: [0, p.rotation[1], 0] }); commitPose(node, object); } }, 'Keep the heading, clear pitch and roll'),
      button('Focus', '', () => focusSelected(), 'Point the camera at it (F)'));
    if (!object && errors.has(node.id)) tools.append(button('Retry', '', async () => { await place(node); select(node.id); }));
    inspector.append(tools);
  }

  // ---- NPC: animation, speed, loop, a held pose, falling over ------------------------------------------
  let npcTime;   // { slider, number } of the selected NPC, kept current while it plays
  async function renderNpc(node, object) {
    const npc = object.npc, state = npc.animation();
    const animationSelect = document.createElement('select'); animationSelect.className = 'we-input we-wide';
    animationSelect.append(new Option('None (rest pose)', ''));
    inspector.append(labelled('Animation', animationSelect));
    const speed = document.createElement('input'); speed.type = 'number'; speed.className = 'we-input we-time'; speed.min = '0'; speed.max = '10'; speed.step = '0.1'; speed.value = String(state.speed);
    speed.title = '1 is the original speed';
    const loop = checkbox('Loop', state.loop, value => change({ loop: value }));
    const play = button(state.playing ? 'Pause' : 'Play', '', () => change({ playing: !npc.animation().playing, time: npc.animation().time }), 'Play the animation, or hold the current frame as a pose');
    const playback = el('div', 'we-row-buttons'); playback.append(el('span', 'we-label', 'Speed'), speed, loop, play);
    inspector.append(playback);
    const slider = document.createElement('input'); slider.type = 'range'; slider.className = 'we-wide'; slider.min = '0'; slider.step = '0.01';
    const number = document.createElement('input'); number.type = 'number'; number.className = 'we-input we-time'; number.min = '0'; number.step = '0.05';
    slider.title = number.title = 'Time in the animation (s). Moving it holds that frame: a fixed pose.';
    const timeRow = el('div', 'we-row-buttons'); timeRow.append(el('span', 'we-label', 'Time'), slider, number, el('span', 'we-hint we-duration'));
    inspector.append(timeRow);
    const showTime = () => {
      const now = npc.animation();
      slider.max = String(Math.max(0.01, now.duration)); slider.value = String(now.time);
      if (document.activeElement !== number) number.value = now.time.toFixed(2);
      timeRow.querySelector('.we-duration').textContent = now.id === null ? '' : `of ${now.duration.toFixed(2)} s`;
      for (const control of [slider, number, speed, loop.querySelector('input'), play]) control.disabled = now.id === null;
      play.textContent = now.playing ? 'Pause' : 'Play';
    };
    npcTime = { node, object, show: showTime };
    showTime();
    const flags = el('div', 'we-row-buttons');
    flags.append(checkbox('Falls when hit', npc.ragdoll, value => { npc.setRagdoll(value); node.ragdoll = value; save(); }));
    if (npc.fallen) flags.append(button('Stand up', '', () => { npc.standUp(); refresh(); }));
    inspector.append(flags);
    const tools = el('div', 'we-row-buttons');
    tools.append(button('To ground', '', () => settle(), 'Drop onto the ground (G)'), button('Focus', '', () => focusSelected(), 'Point the camera at it (F)'));
    inspector.append(tools);

    async function change(next) {
      try { await npc.setAnimation(next); } catch (error) { status(String(error.message ?? error), true); }
      const now = npc.animation();
      node.animation = { id: now.id, speed: now.speed, time: Number(now.time.toFixed(3)), playing: now.playing, loop: now.loop };
      save(); showTime(); renderTree();
    }
    speed.onchange = () => change({ speed: Number(speed.value) });
    const hold = value => change({ time: Number(value), playing: false });
    slider.oninput = () => { number.value = Number(slider.value).toFixed(2); void npc.setAnimation({ time: Number(slider.value), playing: false }).then(showTime); };
    slider.onchange = () => hold(slider.value);
    number.onchange = () => hold(number.value);
    animationSelect.onchange = () => change({ id: animationSelect.value === '' ? null : Number(animationSelect.value), time: 0 });
    // The list needs the game's catalogue; fill it when it arrives.
    try {
      const list = await npc.animations();
      if (npcTime?.object !== object) return;
      for (const animation of list) animationSelect.append(new Option(`${animation.own ? '★ ' : ''}${animation.name}`, String(animation.id)));
      animationSelect.value = state.id === null ? '' : String(state.id);
      if (!list.length) animationSelect.title = 'No animation fits this model: it stands in its rest pose';
    } catch (error) { status(String(error.message ?? error), true); }
  }

  function edit(live) {
    const node = selected(), object = node && objects.get(node.id);
    if (!object) return;
    const read = key => fields[key].map(input => Number(input.value)).map((value, axis) => Number.isFinite(value) ? value : object.pose()[key][axis]);
    object.setPose({ position: read('position'), rotation: read('rotation') }, live);
    if (!live) commitPose(node, object, false);
  }

  function commitPose(node, object, redraw = true) {
    const pose = object.pose();
    node.position = pose.position; node.rotation = pose.rotation;
    save();
    if (redraw) showPose(object);
  }

  function showPose(object) {
    if (!fields.position) return;
    const pose = object.pose();
    for (const key of ['position', 'rotation']) fields[key]?.forEach((input, axis) => { if (document.activeElement !== input) input.value = String(pose[key][axis]); });
  }

  world.gizmo.onChange((object, done) => {
    const node = nodeOf(object);
    if (!node) return;
    if (done) commitPose(node, object); else showPose(object);
  });

  function settle() {
    const node = selected();
    if (node?.type !== 'object') return;
    const object = objects.get(node.id);
    if (object) { object.settle(); commitPose(node, object); }
  }
  function focusSelected() {
    const object = selected() && objects.get(selectedId);
    if (object) { const box = object.bounds(); world.focus(box.getCenter(new three.Vector3()), Math.max(6, box.getSize(new three.Vector3()).length() * 1.8)); }
  }

  async function duplicate() {
    const node = selected();
    if (node?.type !== 'object') return;
    const object = objects.get(node.id);
    const pose = object ? object.pose() : node;
    const copy = { ...node, id: newId(), position: [pose.position[0] + 1, pose.position[1], pose.position[2] + 1], rotation: [...pose.rotation] };
    const at = locate(node.id);
    at.list.splice(at.index + 1, 0, copy);
    save(); refresh();
    await place(copy);
    select(copy.id);
  }

  function removeSelected() {
    const at = selectedId && locate(selectedId);
    if (!at) return;
    const ids = [];
    walk([at.node], node => ids.push(node.id));
    for (const id of ids) unplace(id);
    at.list.splice(at.index, 1);
    selectedId = undefined; world.gizmo.detach();
    save(); refresh();
  }

  function clearAll() {
    if (!layout.nodes.length) return;
    choose(`Delete all ${objectNodes().length} placed object(s) of this map?`, [
      ['Delete all', 'we-danger', () => { for (const id of [...objects.keys()]) unplace(id); layout.nodes = []; selectedId = undefined; world.gizmo.detach(); save(); refresh(); }],
      ['Cancel', '', () => {}],
    ]);
  }

  // ---- clicks in the world ------------------------------------------------------------------------------
  world.onClick(async (hit, event) => {
    if (!open) return;
    if (armed) {
      if (!hit) { status('Click on the ground', true); return; }
      const item = armed.item, physics = armed.physics;
      if (!event.shiftKey) disarm();
      await addObject(item, { position: hit.point.toArray(), physics, onGround: true });
      return;
    }
    const node = hit?.object && nodeOf(hit.object);
    select(node?.id);
  });

  async function addObject(item, { position, physics, onGround }) {
    const node = { type: 'object', id: newId(), name: item.name, item: item.key, position: position.map(n => Number(n.toFixed(3))), rotation: [0, 0, 0],
      physics: item.kind === 'car' ? !!physics : undefined, collision: true, visible: true };
    if (item.kind === 'npc') {
      // A person starts with its own first animation (its idle "jitter" or walk), if it has one.
      const own = (await world.animations(item).catch(() => [])).find(animation => animation.own);
      node.animation = { id: own ? own.id : null, speed: 1, time: 0, playing: true, loop: true };
    }
    const list = targetList();
    list.push(node);
    refresh();
    status(`Loading ${item.name}…`);
    try {
      const object = await world.spawn(item, { position: node.position, rotation: node.rotation, physics: node.physics, onGround, animation: node.animation });
      if (!locate(node.id)) { object.remove(); return; }
      objects.set(node.id, object);
      Object.assign(node, object.pose());
      node.physics = object.physics;
      if (!shown(node)) object.setVisible(false);
      status(`Placed ${item.name}`);
    } catch (error) {
      errors.set(node.id, String(error.message ?? error));
      status(`${item.name}: ${errors.get(node.id)}`, true);
    }
    save();
    select(node.id);
  }

  function arm(item, physics) {
    armed = { item, physics };
    closeCatalog();
    clearTimeout(statusTimer);
    statusLine.classList.remove('bad');
    statusLine.textContent = `Click the ground to place ${item.name} · Shift+click places more · Esc cancels`;
    root.classList.add('placing');
  }
  function disarm() { armed = undefined; root.classList.remove('placing'); status(''); }

  // ---- catalogue modal ------------------------------------------------------------------------------------
  const backdrop = el('div', 'we-backdrop'); backdrop.hidden = true;
  const modal = el('div', 'we-modal');
  const search = document.createElement('input'); search.className = 'we-input we-search'; search.placeholder = 'Search objects and cars…'; search.type = 'search';
  const categorySelect = document.createElement('select'); categorySelect.className = 'we-input';
  const carPhysics = checkbox('Cars awake', false, () => {});
  carPhysics.title = 'Off (usual): placed cars sleep until a car hits them. On: they are simulated from the start.';
  const list = el('div', 'we-list');
  const countLine = el('div', 'we-hint');
  const modalHead = el('div', 'we-modal-head');
  modalHead.append(el('strong', '', 'Add to the world'), button('×', 'we-close', () => closeCatalog()));
  const filters = el('div', 'we-row-buttons'); filters.append(search, categorySelect, carPhysics);
  modal.append(modalHead, filters, list, countLine);
  backdrop.append(modal);
  backdrop.onclick = event => { if (event.target === backdrop) closeCatalog(); };
  root.append(backdrop);
  let items = [];

  async function openCatalog() {
    if (!world.map()) return;
    backdrop.hidden = false;
    search.focus(); search.select();
    if (!items.length) {
      list.replaceChildren(el('div', 'we-hint', 'Reading the game\'s objects and cars…'));
      try {
        catalog ??= world.catalog();
        items = [...await catalog];
        const categories = [...new Set(items.map(item => item.category))];
        categorySelect.replaceChildren(new Option('All kinds', ''), ...categories.map(category => new Option(category, category)));
      } catch (error) { list.replaceChildren(el('div', 'we-error', String(error.message ?? error))); return; }
    }
    renderList();
  }
  function closeCatalog() { backdrop.hidden = true; }

  function renderList() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean), category = categorySelect.value;
    const matches = items.filter(item => (!category || item.category === category)
      && words.every(word => item.name.toLowerCase().includes(word) || item.category.toLowerCase().includes(word) || item.key.toLowerCase().includes(word)));
    list.replaceChildren();
    let group;
    for (const item of matches.slice(0, 400)) {
      if (item.category !== group) { group = item.category; list.append(el('div', 'we-list-head', group)); }
      const row = el('button', 'we-list-item');
      row.type = 'button';
      row.append(el('span', 'we-icon', kindIcon(item.key)), el('span', 'we-name', item.name), el('span', 'we-key', item.key));
      row.title = 'Click, then click the ground to place it. Double-click places it in front of the camera.';
      row.onclick = () => arm(item, carPhysics.querySelector('input').checked);
      row.ondblclick = () => { disarm(); closeCatalog(); void addObject(item, { position: world.viewTarget().toArray(), physics: carPhysics.querySelector('input').checked, onGround: true }); };
      list.append(row);
    }
    countLine.textContent = matches.length > 400 ? `${matches.length} found, showing 400 — type more to narrow down` : `${matches.length} found`;
    if (!matches.length) list.append(el('div', 'we-hint', 'Nothing matches.'));
  }
  search.oninput = renderList;
  categorySelect.onchange = renderList;
  search.onkeydown = event => {
    if (event.key === 'Enter') list.querySelector('.we-list-item')?.click();
    if (event.key === 'Escape') closeCatalog();
  };

  // ---- small dialogs --------------------------------------------------------------------------------------------
  function choose(text, choices, extra) {
    const shade = el('div', 'we-backdrop');
    const box = el('div', 'we-modal we-dialog');
    box.append(el('div', '', text));
    if (extra) box.append(el('div', 'we-hint', extra));
    const row = el('div', 'we-row-buttons');
    for (const [label, kind, action] of choices) row.append(button(label, kind, () => { shade.remove(); action(); }));
    box.append(row);
    shade.append(box);
    root.append(shade);
  }

  // ---- import / export ----------------------------------------------------------------------------------------------
  function exportLayout() {
    if (!mapPack) return;
    // Write the poses objects have now (a pushed physics object keeps its authored pose).
    const data = { format: FORMAT, version: VERSION, map: mapPack, exported: new Date().toISOString(), nodes: strip(layout.nodes) };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `world-layout-${mapPack.split('/').at(-1).replace(/\.rpk$/, '')}.json`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    status(`Exported ${objectNodes().length} object(s)`);
  }
  const strip = nodes => nodes.map(node => node.type === 'group'
    ? { type: 'group', name: node.name, open: node.open, visible: node.visible, children: strip(node.children) }
    : { type: 'object', name: node.name, item: node.item, position: node.position, rotation: node.rotation, physics: !!node.physics, collision: node.collision, visible: node.visible,
      ...(node.animation ? { animation: node.animation } : {}), ...(node.ragdoll === false ? { ragdoll: false } : {}) });

  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch (error) { status(`${file.name} is not JSON: ${error.message}`, true); return; }
    if (!data || data.format !== FORMAT || !Array.isArray(data.nodes)) { status(`${file.name} is not a world layout`, true); return; }
    const problems = [], nodes = sanitize(data.nodes, problems);
    const count = objectNodes(nodes).length;
    const notes = [data.map && data.map !== mapPack ? `It was made for ${data.map}; this map is ${mapPack}.` : '', problems.length ? `${problems.length} entr${problems.length === 1 ? 'y' : 'ies'} skipped.` : ''].filter(Boolean).join(' ');
    const apply = async replace => {
      if (replace) { for (const id of [...objects.keys()]) unplace(id); layout.nodes = []; selectedId = undefined; world.gizmo.detach(); }
      const group = { type: 'group', id: newId(), name: file.name.replace(/\.json$/i, ''), open: true, visible: true, children: nodes };
      if (replace) layout.nodes = nodes; else layout.nodes.push(group);
      save(); refresh();
      status(`Placing ${count} object(s)…`);
      await Promise.all(objectNodes(nodes).map(node => place(node)));
      status(errors.size ? `${errors.size} object(s) could not be placed` : `Imported ${count} object(s)`, errors.size > 0);
      refresh();
    };
    choose(`Import ${count} object(s) from ${file.name}?`, [
      ['Add as a group', 'we-primary', () => void apply(false)],
      ['Replace this map\'s layout', 'we-danger', () => void apply(true)],
      ['Cancel', '', () => {}],
    ], notes);
  };

  // ---- keys --------------------------------------------------------------------------------------------------------
  function shortcut(event) {
    if (!open || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    const key = event.key.toLowerCase();
    if (key === 'escape') { if (armed) disarm(); else if (!backdrop.hidden) closeCatalog(); else select(undefined); }
    else if (key === 'delete') removeSelected();
    else if (key === 'w') setMode('translate');
    else if (key === 'e') setMode('rotate');
    else if (key === 'f') focusSelected();
    else if (key === 'g') settle();
    else if (key === 'a') void openCatalog();
    else if (key === 'd' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void duplicate(); }
    else return;
    event.preventDefault();
  }
  root.addEventListener('keydown', shortcut);

  // ---- selection box -----------------------------------------------------------------------------------------------
  // A box in the object's own axes: a group carries the object's pose, the helper its local bounds.
  const box = new three.Box3(), helper = new three.Box3Helper(box, 0xffc23d), frame = new three.Group();
  frame.name = 'World editor selection'; frame.matrixAutoUpdate = false; frame.add(helper);
  render.onFrame(({ scene }) => {
    const object = open && selected()?.type === 'object' ? objects.get(selectedId) : undefined;
    if (!object || object.removed || !object.visible) { frame.visible = false; return; }
    if (frame.parent !== scene) scene.add(frame);
    frame.matrix.copy(object.object3d.matrix); frame.matrixWorldNeedsUpdate = true;
    box.copy(object.localBounds()); frame.visible = true;
  });

  // ---- settings -----------------------------------------------------------------------------------------------------
  settings.onChange(key => {
    if (key === 'button') placeToggle();
    if (key === 'snapMove' || key === 'snapTurn') applySnap();
    if (key === 'show') { applyVisibility(); refresh(); }
  });

  // Cars wake and sleep on their own: keep the tree's asleep/awake tags current while the editor is open.
  let carStates = '';
  setInterval(() => {
    if (!open) return;
    if (npcTime && npcTime.object.npc.animation().playing) npcTime.show();
    if (open && !previewing) showClock();
    const states = objectNodes().map(node => { const object = objects.get(node.id); return object?.npc ? (object.npc.fallen ? 'f' : 'n') : object?.asleep ? 1 : 0; }).join('');
    if (states === carStates) return;
    carStates = states;
    renderTree();
    const node = selected(), state = inspector.querySelector('.we-car-state');
    if (state && node) state.textContent = objects.get(node.id)?.asleep ? 'now asleep' : 'now awake';
  }, 150);

  function refresh() {
    renderTree();
    renderInspector();
    const node = selected();
    duplicateButton.disabled = node?.type !== 'object';
    deleteButton.disabled = !node;
    if (node && !objects.has(node.id) && node.type === 'object') world.gizmo.detach();
  }
  refresh();
};

// ---- tiny DOM helpers --------------------------------------------------------------------------------------------------
function kindIcon(key) { return key.startsWith('cars/') ? '🚗' : key.startsWith('humans.rpk') ? '👤' : '◆'; }
function cleanAnimation(raw) {
  const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  return { id: raw.id === null || raw.id === undefined ? null : number(raw.id, null), speed: Math.max(0, Math.min(10, number(raw.speed, 1))),
    time: Math.max(0, number(raw.time, 0)), playing: raw.playing !== false, loop: raw.loop !== false };
}
function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, className, onClick, title) {
  const node = el('button', `we-button ${className}`.trim(), label);
  node.type = 'button';
  if (title) node.title = title;
  node.addEventListener('click', event => { event.stopPropagation(); onClick(event); });
  return node;
}
function checkbox(label, checked, onChange) {
  const wrap = el('label', 'we-check');
  const input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!checked;
  input.onchange = () => onChange(input.checked);
  wrap.append(input, document.createTextNode(` ${label}`));
  return wrap;
}
function labelled(label, control) {
  const wrap = el('label', 'we-field');
  wrap.append(el('span', 'we-label', label), control);
  return wrap;
}

const CSS = `
.world-editor .we-button{font:inherit;color:#e8eef2;background:#1b252c;border:1px solid #3a4a55;border-radius:4px;padding:3px 8px;cursor:pointer}
.world-editor .we-button:hover:not(:disabled){background:#26343d}
.world-editor .we-button:disabled{opacity:.45;cursor:default}
.world-editor .we-button.on,.world-editor .we-primary{background:#24597a;border-color:#3a8cc0}
.world-editor .we-danger{border-color:#7a3a3a}
.world-editor .we-danger:hover:not(:disabled){background:#4a2323}
.world-editor .we-toggle{position:absolute;padding:6px 12px;background:#0b1014d9;box-shadow:0 2px 8px #0008}
.world-editor .we-toggle[data-corner=top]{left:50%;top:12px;transform:translateX(-50%)}
.world-editor .we-toggle[data-corner=top-left]{left:12px;top:12px}
.world-editor .we-toggle[data-corner=bottom-left]{left:12px;bottom:12px}
.world-editor .we-toggle[data-corner=bottom-right]{right:12px;bottom:12px}
.world-editor .we-toggle.on{background:#24597a}
.world-editor .we-panel{position:absolute;right:10px;top:10px;bottom:10px;width:330px;max-width:calc(100% - 20px);display:flex;flex-direction:column;gap:6px;padding:8px;box-sizing:border-box;background:#0d1418ee;border:1px solid #2c3a44;border-radius:6px;box-shadow:0 4px 18px #000a}
.world-editor .we-panel[hidden],.world-editor .we-backdrop[hidden]{display:none}
.world-editor .we-title{display:flex;align-items:center;gap:4px}
.world-editor .we-map{color:#8fa3b0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.world-editor .we-close{padding:0 7px;font-size:16px;line-height:20px}
.world-editor .we-row-buttons{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.world-editor .we-seg{padding:3px 7px}
.world-editor .we-check{display:inline-flex;align-items:center;gap:2px;white-space:nowrap;cursor:pointer;margin-left:4px}
.world-editor .we-tree{flex:1 1 40%;min-height:80px;overflow:auto;background:#081014;border:1px solid #22303a;border-radius:4px;padding:2px 0}
.world-editor .we-node{display:flex;align-items:center;gap:4px;padding:2px 4px;cursor:pointer;white-space:nowrap;border-top:2px solid transparent;border-bottom:2px solid transparent}
.world-editor .we-node:hover{background:#15222a}
.world-editor .we-node.selected{background:#1f4660}
.world-editor .we-node.failed .we-name{color:#ff8a80}
.world-editor .we-node.hidden-node{opacity:.5}
.world-editor .we-node[data-drop=before]{border-top-color:#3a8cc0}
.world-editor .we-node[data-drop=after]{border-bottom-color:#3a8cc0}
.world-editor .we-node[data-drop=into]{background:#24597a}
.world-editor .we-caret{width:10px;color:#8fa3b0}
.world-editor .we-eye{width:12px;color:#8fa3b0;font-size:10px}
.world-editor .we-icon{width:16px;text-align:center;font-size:11px;color:#9fd1ff}
.world-editor .we-name{overflow:hidden;text-overflow:ellipsis}
.world-editor .we-count{color:#7d909c}
.world-editor .we-tag{margin-left:6px;font-size:10px;padding:0 4px;border-radius:3px;background:#3b2f12;color:#ffc23d}
.world-editor .we-time{width:64px}
.world-editor .we-clock{min-width:52px;font-variant-numeric:tabular-nums}
.world-editor input[type=range].we-wide{flex:1;min-width:80px}
.world-editor .we-asleep{background:#1d2b36;color:#8fb7d4}
.world-editor .we-drop-tail{min-height:18px}
.world-editor .we-drop-tail.over{border-top:2px solid #3a8cc0}
.world-editor .we-empty,.world-editor .we-hint{color:#8fa3b0;padding:6px}
.world-editor .we-inspector{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;border-top:1px solid #22303a;padding-top:6px}
.world-editor .we-field{display:flex;align-items:center;gap:6px}
.world-editor .we-label{color:#8fa3b0;min-width:56px}
.world-editor .we-input{font:inherit;color:#e8eef2;background:#081014;border:1px solid #33434e;border-radius:3px;padding:2px 4px;min-width:0;box-sizing:border-box}
.world-editor .we-wide{flex:1}
.world-editor .we-grid{display:grid;grid-template-columns:62px 1fr 1fr 1fr;gap:3px;align-items:center}
.world-editor .we-axis{text-align:center;color:#7d909c;font-size:11px}
.world-editor .we-item{color:#7d909c;font-size:11px;word-break:break-all}
.world-editor .we-error{color:#ff8a80}
.world-editor .we-status{min-height:16px;color:#9fd1ff;font-size:12px}
.world-editor .we-status.bad{color:#ff8a80}
.world-editor .we-footer{border-top:1px solid #22303a;padding-top:6px}
.world-editor .we-rename{font:inherit;color:#e8eef2;background:#081014;border:1px solid #3a8cc0;padding:0 3px;width:150px}
.world-editor .we-backdrop{position:absolute;inset:0;background:#0007;display:flex;align-items:center;justify-content:center}
.world-editor .we-modal{width:min(640px,calc(100% - 40px));max-height:calc(100% - 60px);display:flex;flex-direction:column;gap:8px;padding:12px;background:#0d1418;border:1px solid #2c3a44;border-radius:8px;box-shadow:0 8px 30px #000c}
.world-editor .we-dialog{width:min(420px,calc(100% - 40px))}
.world-editor .we-modal-head{display:flex;align-items:center;justify-content:space-between}
.world-editor .we-search{flex:1;min-width:180px;padding:5px 8px}
.world-editor .we-list{flex:1;overflow:auto;min-height:200px;border:1px solid #22303a;border-radius:4px;background:#081014}
.world-editor .we-list-head{position:sticky;top:0;padding:3px 8px;background:#15222a;color:#8fa3b0;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
.world-editor .we-list-item{display:flex;width:100%;align-items:center;gap:6px;padding:4px 8px;font:inherit;color:#e8eef2;background:none;border:0;text-align:left;cursor:pointer}
.world-editor .we-list-item:hover,.world-editor .we-list-item:focus-visible{background:#1f4660;outline:0}
.world-editor .we-key{margin-left:auto;color:#5f727e;font-size:11px}
.world-editor.placing .we-status{color:#ffc23d}
`;
