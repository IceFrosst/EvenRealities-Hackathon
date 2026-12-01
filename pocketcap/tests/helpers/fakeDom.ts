/**
 * A very small stand-in for the DOM, for the one component that is tested as a mounted tree without a browser (the
 * handoff panel, src/app/handoffPanel.ts). It implements only what that component uses: elements with attributes, text,
 * children, `hidden`, `dataset`, listeners, focus (refused on hidden, detached or inert elements, as in a browser) and a
 * `[data-testid="…"]` query. The live, rendered checks run in a real browser; this keeps the wiring honest in vitest.
 */
export interface FakeEvent {
  readonly type: string;
  readonly key?: string;
  defaultPrevented: boolean;
  preventDefault(): void;
}

const kebab = (k: string): string => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export class FakeElement {
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  hidden = false;
  value = '';
  type = '';
  readOnly = false;
  rows = 0;
  tabIndex = 0;
  /** How many times `select()` was called (the read-only link field selects itself on focus). */
  selections = 0;
  selection: [number, number] | null = null;
  private readonly attrs = new Map<string, string>();
  private text = '';
  private readonly listeners = new Map<string, Array<(e: FakeEvent) => void>>();
  readonly dataset: Record<string, string | undefined>;

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly tagName: string,
  ) {
    const attrs = this.attrs;
    this.dataset = new Proxy({} as Record<string, string | undefined>, {
      get: (_t, k) => (typeof k === 'string' ? attrs.get(`data-${kebab(k)}`) : undefined),
      set: (_t, k, v) => {
        if (typeof k === 'string') attrs.set(`data-${kebab(k)}`, String(v));
        return true;
      },
      deleteProperty: (_t, k) => {
        if (typeof k === 'string') attrs.delete(`data-${kebab(k)}`);
        return true;
      },
    });
  }

  private reflect(name: string): string {
    return this.attrs.get(name) ?? '';
  }
  get className(): string {
    return this.reflect('class');
  }
  set className(v: string) {
    this.attrs.set('class', v);
  }
  get id(): string {
    return this.reflect('id');
  }
  set id(v: string) {
    this.attrs.set('id', v);
  }
  get target(): string {
    return this.reflect('target');
  }
  set target(v: string) {
    this.attrs.set('target', v);
  }
  get rel(): string {
    return this.reflect('rel');
  }
  set rel(v: string) {
    this.attrs.set('rel', v);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
  attributeNames(): string[] {
    return [...this.attrs.keys()];
  }

  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    for (const c of this.children) c.parentElement = null;
    this.children.length = 0;
    this.text = v;
  }

  append(...nodes: FakeElement[]): void {
    for (const n of nodes) {
      n.remove();
      n.parentElement = this;
      this.children.push(n);
    }
  }
  remove(): void {
    const p = this.parentElement;
    if (p === null) return;
    p.children.splice(p.children.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(other: FakeElement | null): boolean {
    for (let n: FakeElement | null = other; n !== null; n = n.parentElement) if (n === this) return true;
    return false;
  }
  get isConnected(): boolean {
    return this.ownerDocument.body.contains(this);
  }

  addEventListener(type: string, fn: (e: FakeEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  dispatch(type: string, init: { key?: string } = {}): FakeEvent {
    const e: FakeEvent = {
      type,
      ...(init.key !== undefined ? { key: init.key } : {}),
      defaultPrevented: false,
      preventDefault() {
        e.defaultPrevented = true;
      },
    };
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(e);
    return e;
  }
  click(): void {
    this.dispatch('click');
  }

  /** Hidden itself or inside something hidden. */
  get shown(): boolean {
    for (let n: FakeElement | null = this; n !== null; n = n.parentElement) if (n.hidden) return false;
    return true;
  }
  private get inert(): boolean {
    for (let n: FakeElement | null = this; n !== null; n = n.parentElement) if (n.hasAttribute('inert')) return true;
    return false;
  }
  focus(): void {
    if (!this.isConnected || !this.shown || this.inert) return;
    this.ownerDocument.activeElement = this;
    this.dispatch('focus');
  }
  select(): void {
    this.selections += 1;
  }
  setSelectionRange(start: number, end: number): void {
    this.selection = [start, end];
  }

  /** Only `[data-testid="…"]`, which is all the panel (and its tests) ask for. */
  querySelector(selector: string): FakeElement | null {
    const m = /^\[data-testid="([^"]+)"\]$/.exec(selector);
    if (!m) throw new Error(`fake DOM: unsupported selector ${selector}`);
    const walk = (n: FakeElement): FakeElement | null => {
      for (const c of n.children) {
        if (c.getAttribute('data-testid') === m[1]) return c;
        const hit = walk(c);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this);
  }

  /** Everything a person or a script could read from this subtree: tags, attributes, values and text. */
  serialize(): string {
    const attrs = [...this.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
    return `<${this.tagName}${attrs}${this.hidden ? ' hidden' : ''}${this.value ? ` value="${this.value}"` : ''}>${this.text}${this.children.map((c) => c.serialize()).join('')}</${this.tagName}>`;
  }
}

export class FakeDocument {
  readonly body: FakeElement;
  activeElement: FakeElement | null;

  constructor() {
    this.body = new FakeElement(this, 'body');
    this.activeElement = this.body;
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
}

/** A document with a root element in its body (the phone app's root) and one focusable control inside it. */
export function fakePage(): { doc: FakeDocument; root: FakeElement; opener: FakeElement; screen: FakeElement } {
  const doc = new FakeDocument();
  const root = doc.createElement('div');
  const screen = doc.createElement('section');
  const opener = doc.createElement('button');
  opener.setAttribute('data-testid', 'etherfi-connect');
  screen.append(opener);
  root.append(screen);
  doc.body.append(root);
  return { doc, root, opener, screen };
}
