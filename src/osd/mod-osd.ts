import { osdBounds, type OsdAlign } from './osd-layer';

/**
 * A small OSD for engine mods: text, rectangles, images and buttons drawn over the game in the
 * game's own OSD space (x and y from -1 to 1 across a 16:9 screen, y down, 0 0 is the centre).
 * It is separate from the Java OSD: the game never sees or removes these items, and every mod
 * has its own set that goes away when the game restarts.
 */
export interface ModOsdStyle {
  /** CSS colour of text, or the fill of a rectangle or button. */
  color?: string;
  /** Text colour of a button (its fill is `color`). */
  textColor?: string;
  /** Text size as a fraction of the screen height (0.03 = 3 %). */
  size?: number;
  align?: OsdAlign;
  opacity?: number;
  /** Drawn above lower values; 0..100. */
  depth?: number;
  /** An image file of the mod (`path('icon.png')`) drawn in a rectangle or button. */
  image?: string;
}

export interface ModOsdItem {
  readonly node: HTMLElement;
  setText(value: string): void;
  /** Move (and, for rectangles and buttons, resize) in OSD space. */
  setPosition(x: number, y: number, width?: number, height?: number): void;
  setStyle(style: ModOsdStyle): void;
  show(): void;
  hide(): void;
  readonly visible: boolean;
  remove(): void;
}

export interface ModOsd {
  text(value: string, x: number, y: number, style?: ModOsdStyle): ModOsdItem;
  rect(x: number, y: number, width: number, height: number, style?: ModOsdStyle): ModOsdItem;
  button(label: string, x: number, y: number, width: number, height: number, onClick: () => void, style?: ModOsdStyle): ModOsdItem;
  /**
   * A free-form element over the whole game view for UI of your own (panels, dialogs, forms). It lets
   * the mouse through except where your elements are, and keeps keys typed into it from the game.
   */
  element(): HTMLElement;
  /** Remove every item of this mod. */
  clear(): void;
  /** Hide or show all items of this mod at once. */
  show(): void;
  hide(): void;
}

/** The page-wide layer that holds every mod's items. */
export class ModOsdHost {
  private root?: HTMLElement;
  private stage?: HTMLElement;
  private observer?: ResizeObserver;
  private groups = new Set<HTMLElement>();
  private free = new Set<HTMLElement>();
  private urls = new Set<string>();

  constructor(private readFile: (path: string) => Promise<Uint8Array> = async path => { throw new Error(`No file reader for ${path}`); }) {}

  /** Put the layer over `viewport` (the element the game draws in). */
  attach(viewport: HTMLElement) {
    if (this.root?.parentElement === viewport) return;
    if (!this.root) {
      this.root = document.createElement('div'); this.root.className = 'mod-osd-layer';
      this.stage = document.createElement('div'); this.stage.className = 'mod-osd-stage';
      this.root.append(this.stage);
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(this.root);
    }
    viewport.append(this.root);
    for (const element of this.free) if (!element.parentElement) this.root.append(element);
    this.resize();
  }

  setFileReader(read: (path: string) => Promise<Uint8Array>) { this.readFile = read; }

  /** Drop every mod's items (a new game start). */
  clear() {
    for (const group of this.groups) group.remove();
    this.groups.clear();
    for (const element of this.free) element.remove();
    this.free.clear();
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  private resize() {
    if (!this.root || !this.stage) return;
    const width = Math.min(this.root.clientWidth, this.root.clientHeight * 16 / 9);
    this.stage.style.width = `${width}px`; this.stage.style.height = `${width * 9 / 16}px`;
    this.stage.style.setProperty('--mod-osd-unit', `${width * 9 / 1600}px`);
  }

  /** The OSD of one mod. Items are created even before the layer is attached and appear with it. */
  forMod(name: string): ModOsd {
    if (typeof document === 'undefined') return unavailableOsd;
    const group = document.createElement('div'); group.className = 'mod-osd-group'; group.dataset.mod = name;
    this.groups.add(group);
    const ensure = () => { if (!group.parentElement && this.groups.has(group)) this.stage?.append(group); };
    const item = (node: HTMLElement, x: number, y: number, width: number, height: number, style: ModOsdStyle, kind: 'text' | 'box'): ModOsdItem => {
      node.classList.add('mod-osd-item');
      let imageRequest = 0;
      const handle: ModOsdItem = {
        node,
        setText: value => {
          const label = node.querySelector('.mod-osd-label') ?? node;
          label.textContent = value;
        },
        setPosition: (nx, ny, nw = width, nh = height) => {
          x = nx; y = ny; width = nw; height = nh;
          const b = osdBounds(x, y, kind === 'text' ? 0 : width, kind === 'text' ? 0 : height);
          node.style.left = `${b.left}%`; node.style.top = `${b.top}%`;
          if (kind === 'box') { node.style.width = `${b.width}%`; node.style.height = `${b.height}%`; }
        },
        setStyle: next => {
          style = { ...style, ...next };
          if (kind === 'text') node.style.color = style.color ?? '';
          else node.style.background = style.color ?? '';
          if (style.textColor !== undefined) node.style.color = style.textColor;
          // Text size follows the screen: a fraction of the 16:9 stage height.
          node.style.fontSize = `calc(${(style.size ?? 0.03) * 100} * var(--mod-osd-unit, 1vh))`;
          node.style.opacity = style.opacity === undefined ? '' : String(Math.min(1, Math.max(0, style.opacity)));
          node.style.zIndex = String(Math.round(Math.min(100, Math.max(0, style.depth ?? 0))));
          if (kind === 'text') node.dataset.align = style.align ?? 'left';
          if (style.image !== undefined) {
            const request = ++imageRequest;
            let image = node.querySelector('img');
            if (!style.image) { image?.remove(); return; }
            if (!image) { image = document.createElement('img'); image.alt = ''; node.prepend(image); }
            const target = image;
            void this.readFile(style.image).then(bytes => {
              if (request !== imageRequest) return;
              const type = /\.png$/i.test(style.image!) ? 'image/png' : /\.svg$/i.test(style.image!) ? 'image/svg+xml' : 'image/jpeg';
              const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type }));
              this.urls.add(url); target.src = url;
            }).catch(error => console.warn(`Mod ${name} OSD image ${style.image}:`, error));
          }
        },
        show: () => { node.hidden = false; },
        hide: () => { node.hidden = true; },
        get visible() { return !node.hidden; },
        remove: () => { node.remove(); },
      };
      handle.setPosition(x, y, width, height); handle.setStyle({});
      group.append(node); ensure();
      return handle;
    };
    return {
      text: (value, x, y, style = {}) => {
        const node = document.createElement('span'); node.classList.add('mod-osd-text'); node.textContent = value;
        return item(node, x, y, 0, 0, style, 'text');
      },
      rect: (x, y, width, height, style = {}) => item(document.createElement('div'), x, y, width, height, style, 'box'),
      button: (label, x, y, width, height, onClick, style = {}) => {
        const node = document.createElement('button'); node.type = 'button'; node.classList.add('mod-osd-button');
        const text = document.createElement('span'); text.className = 'mod-osd-label'; text.textContent = label; node.append(text);
        node.setAttribute('aria-label', label);
        node.addEventListener('click', event => {
          event.stopPropagation();
          try { onClick(); } catch (error) { console.error(`Mod ${name} OSD button "${label}":`, error); }
        });
        // Keep the click from steering the game camera or reaching the Java OSD under it.
        node.addEventListener('pointerdown', event => event.stopPropagation());
        return item(node, x, y, width, height, style, 'box');
      },
      element: () => {
        let element = [...this.free].find(node => node.dataset.mod === name);
        if (element) return element;
        element = document.createElement('div'); element.className = 'mod-ui-root'; element.dataset.mod = name;
        // The game listens on the page: keep typing, clicks and wheel in a mod's form away from it.
        for (const type of ['keydown', 'keyup', 'keypress', 'pointerdown', 'wheel', 'contextmenu'])
          element.addEventListener(type, event => { if (event.target !== element) event.stopPropagation(); });
        this.free.add(element);
        this.root?.append(element);
        return element;
      },
      clear: () => { group.replaceChildren(); },
      show: () => { group.hidden = false; },
      hide: () => { group.hidden = true; },
    };
  }
}

const unavailableOsd: ModOsd = new Proxy({} as ModOsd, { get: () => () => { throw new Error('The mod OSD needs a page'); } });
