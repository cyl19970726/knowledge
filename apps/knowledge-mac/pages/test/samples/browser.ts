// Copied from apps/knowledge-web/test/driver-map-samples/browser.ts, which goes away with the web pages.
// As much of a browser as React and this page ask for, so that a test can press a button and see what comes of it. It lays nothing out and draws nothing.
type Heard = { type: string; run: (event: any) => void; capture: boolean; once: boolean };
class Target {
  heard: Heard[] = [];
  addEventListener(type: string, run: Heard['run'], how: boolean | { capture?: boolean; once?: boolean } = false) {
    const { capture = false, once = false } = typeof how === 'boolean' ? { capture: how } : how;
    if (!this.heard.some(one => one.type === type && one.run === run && one.capture === capture)) this.heard.push({ type, run, capture, once });
  }
  removeEventListener(type: string, run: Heard['run'], how: boolean | { capture?: boolean } = false) {
    const capture = typeof how === 'boolean' ? how : how.capture ?? false;
    this.heard = this.heard.filter(one => !(one.type === type && one.run === run && one.capture === capture));
  }
  hear(event: any, capture: boolean) {
    for (const one of [...this.heard]) if (one.type === event.type && one.capture === capture) { if (one.once) this.removeEventListener(one.type, one.run, capture); one.run.call(this, event); }
  }
}
export class Item extends Target {
  nodeName: string; namespaceURI = 'http://www.w3.org/1999/xhtml'; parentNode: Item | null = null; childNodes: Item[] = []; nodeValue: string | null = null; named = new Map<string, string>(); tabIndex = -1; scrollTop = 0; scrollLeft = 0; clientHeight = 0; clientWidth = 0; offsetTop = 0; offsetHeight = 0;
  style: Record<string, unknown> = { setProperty(name: string, value: string) { this[name] = value; } };
  constructor(readonly nodeType: number, name: string) { super(); this.nodeName = name; }
  get tagName() { return this.nodeName; }
  get ownerDocument() { return page; }
  get parentElement(): Item | null { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get firstChild(): Item | null { return this.childNodes[0] ?? null; }
  get lastChild(): Item | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): Item | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get previousElementSibling(): Item | null { const all = (this.parentNode?.childNodes ?? []).filter(item => item.nodeType === 1); return all[all.indexOf(this) - 1] ?? null; }
  get isConnected(): boolean { return this === page.root || (this.parentNode?.isConnected ?? false); }
  get type() { return this.named.get('type') ?? ''; }
  set type(kind: string) { this.named.set('type', kind); }
  get dataset() { return Object.fromEntries([...this.named].flatMap(([name, value]) => name.startsWith('data-') ? [[name.slice(5), value]] : [])); }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue! : this.childNodes.map(child => child.textContent).join(''); }
  set textContent(text: string) { for (const child of [...this.childNodes]) this.removeChild(child); if (text) this.appendChild(page.createTextNode(text)); }
  insertBefore(child: Item, before: Item | null) { child.parentNode?.removeChild(child); this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child); child.parentNode = this; return child; }
  appendChild(child: Item) { return this.insertBefore(child, null); }
  removeChild(child: Item) { this.childNodes = this.childNodes.filter(one => one !== child); child.parentNode = null; return child; }
  setAttribute(name: string, value: unknown) { this.named.set(name, String(value)); if (name === 'tabindex') this.tabIndex = Number(value); }
  setAttributeNS(_: string, name: string, value: unknown) { this.setAttribute(name, value); }
  getAttribute(name: string) { return this.named.get(name) ?? null; }
  hasAttribute(name: string) { return this.named.has(name); }
  removeAttribute(name: string) { this.named.delete(name); }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() { page.focused = this; }
  holds: number | null = null;
  setPointerCapture(pointer: number) { this.holds = pointer; }
  hasPointerCapture(pointer: number) { return this.holds === pointer; }
  releasePointerCapture() { this.holds = null; }
  click() { fire(this, 'click', { button: 0, detail: 1 }); }
  /** Tags, classes and attributes, one inside or right inside another: what the page looks for. */
  matches(css: string): boolean { return css.split(/, */).some(one => fits(this, one.split(/ +/))); }
  closest(css: string): Item | null { return this.matches(css) ? this : this.parentElement?.closest(css) ?? null; }
  querySelectorAll(css: string): Item[] { return this.childNodes.flatMap(child => child.nodeType === 1 ? [...child.matches(css) ? [child] : [], ...child.querySelectorAll(css)] : []); }
  querySelector(css: string): Item | null { return this.querySelectorAll(css)[0] ?? null; }
}
function fits(item: Item | null, way: string[]): boolean {
  if (!item) return false;
  const parts = way.at(-1)!.match(/^\w+|\.[\w-]+|\[[^\]]+\]/g)!, before = way.slice(0, -1);
  const own = parts.every(part => {
    if (part.startsWith('.')) return (item.getAttribute('class') ?? '').split(' ').includes(part.slice(1));
    if (!part.startsWith('[')) return item.nodeName.toLowerCase() === part;
    const [, name, , value] = part.match(/^\[([\w-]+)(="([^"]*)")?\]$/)!;
    return value === undefined ? item.hasAttribute(name!) : item.getAttribute(name!) === value;
  });
  if (!own || !before.length) return own;
  if (before.at(-1) === '>') return fits(item.parentElement, before.slice(0, -1));
  for (let up = item.parentElement; up; up = up.parentElement) if (fits(up, before)) return true;
  return false;
}
const root = new Item(1, 'HTML'), body = new Item(1, 'BODY');
class Page extends Target {
  nodeType = 9; nodeName = '#document'; title = ''; root = root; documentElement = root; body = body; focused: Item | null = null;
  get defaultView() { return globalThis; }
  /** What is taken off the page takes the focus with it. */
  get activeElement() { return this.focused?.isConnected ? this.focused : body; }
  createElement(name: string) { return new Item(1, name.toUpperCase()); }
  createElementNS(space: string, name: string) { const item = new Item(1, name); item.namespaceURI = space; return item; }
  createTextNode(text: string) { const item = new Item(3, '#text'); item.nodeValue = String(text); return item; }
  createComment(text: string) { const item = new Item(8, '#comment'); item.nodeValue = text; return item; }
  getElementById(id: string) { return root.querySelector(`[id="${id}"]`); }
  querySelector(css: string) { return root.querySelector(css); }
  querySelectorAll(css: string) { return root.querySelectorAll(css); }
}
export const page = new Page();
root.appendChild(body);
const frame = new Target();
/** Something the reader does to it. It is heard on the way in, then on the way out. */
export function fire(item: Item, type: string, more: object = {}): void {
  const path: Target[] = [];
  for (let up: Item | null = item; up; up = up.parentNode) path.push(up);
  path.push(page, frame);
  const event = { type, target: item, bubbles: true, timeStamp: performance.now(), preventDefault() {}, stopPropagation() {}, ...more };
  (globalThis as { event?: unknown }).event = event;
  for (const one of [...path].reverse()) one.hear(event, true);
  for (const one of path) one.hear(event, false);
  (globalThis as { event?: unknown }).event = undefined;
}
/** Has to come before React is loaded: it looks for a page only once. */
export function openPage(address: string): void {
  Object.assign(globalThis, { window: globalThis, document: page, location: new URL(address), HTMLElement: Item, HTMLIFrameElement: class {}, addEventListener: frame.addEventListener.bind(frame), removeEventListener: frame.removeEventListener.bind(frame) });
}
