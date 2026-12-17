/** Post-processing settings shared by the debug panel, the mobile settings panel and the
 * viewer. Everything is off by default: the frame then looks and costs exactly as before. */
export interface PostFxSettings {
  /** Glow around light sources and bright highlights. */
  bloom: boolean;
  /** How much glow is added (0..4). */
  bloomStrength: number;
  /** Brightness (linear, before exposure) where the glow starts (0..2). */
  bloomThreshold: number;
  /** How far the glow spreads: weight of each coarser blur level (0..1). */
  bloomRadius: number;
  /** Light balance: slow automatic exposure towards a mid-grey average and a soft
   * highlight roll-off instead of hard clipping. */
  balance: boolean;
  /** How strongly the average is pulled towards mid-grey (0..1); also widens the
   * allowed exposure range. */
  balanceStrength: number;
  /** Manual exposure multiplier, applied whenever post-processing runs (0.25..4). */
  exposure: number;
}

export const DEFAULT_POST_FX: Readonly<PostFxSettings> = Object.freeze({
  bloom: false, bloomStrength: .8, bloomThreshold: .9, bloomRadius: .7,
  balance: false, balanceStrength: .5, exposure: 1,
});

export const POST_FX_STORAGE_KEY = 'slrr-post-fx';

const RANGES: Record<Exclude<keyof PostFxSettings, 'bloom' | 'balance'>, [number, number]> = {
  bloomStrength: [0, 4], bloomThreshold: [0, 2], bloomRadius: [0, 1], balanceStrength: [0, 1], exposure: [.25, 4],
};

/** Fill in defaults and clamp numbers; anything unreadable falls back to the default. */
export function normalizePostFx(value: unknown): PostFxSettings {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const result: PostFxSettings = { ...DEFAULT_POST_FX };
  for (const key of ['bloom', 'balance'] as const) if (typeof source[key] === 'boolean') result[key] = source[key] as boolean;
  for (const [key, [min, max]] of Object.entries(RANGES) as [keyof typeof RANGES, [number, number]][]) {
    const number = source[key];
    if (typeof number === 'number' && Number.isFinite(number)) result[key] = Math.min(max, Math.max(min, number));
  }
  return result;
}

export function parsePostFx(text: string | null | undefined): PostFxSettings {
  if (!text) return { ...DEFAULT_POST_FX };
  try { return normalizePostFx(JSON.parse(text)); } catch { return { ...DEFAULT_POST_FX }; }
}

/** True when the frame needs the off-screen pipeline at all. */
export function postFxActive(settings: PostFxSettings): boolean {
  return settings.bloom || settings.balance || settings.exposure !== 1;
}

/** Exposure range the light balance may use: up to 2.5× brighter and 2× darker at full strength. */
export function balanceExposureRange(strength: number): [number, number] {
  return [1 / (1 + strength), 1 + 1.5 * strength];
}

type Listener = (settings: PostFxSettings) => void;

/** One shared, persisted copy of the settings; every panel edits it and listens to it. */
export class PostFxStore {
  private value: PostFxSettings;
  private readonly listeners = new Set<Listener>();
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
    let text: string | null = null;
    try { text = storage?.getItem(POST_FX_STORAGE_KEY) ?? null; } catch { /* Storage unavailable: defaults. */ }
    this.value = parsePostFx(text);
  }
  get(): PostFxSettings { return { ...this.value }; }
  update(change: Partial<PostFxSettings>): void {
    this.value = normalizePostFx({ ...this.value, ...change });
    try { this.storage?.setItem(POST_FX_STORAGE_KEY, JSON.stringify(this.value)); } catch { /* Live setting still applies. */ }
    for (const listener of this.listeners) listener(this.get());
  }
  reset(): void { this.update({ ...DEFAULT_POST_FX }); }
  /** Calls the listener now and on every change; returns the unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener); listener(this.get());
    return () => this.listeners.delete(listener);
  }
}

let shared: PostFxStore | undefined;
export function postFxStore(): PostFxStore { return shared ??= new PostFxStore(); }
