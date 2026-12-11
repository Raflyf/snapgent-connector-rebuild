// DOM property compatibility for migrated content-script selectors where
// querySelector/Event.target returns Element/EventTarget for HTML controls.

interface Element {
  click(): void;
  focus(options?: FocusOptions): void;
  blur(): void;
  readonly dataset: DOMStringMap;
  readonly offsetParent: Element | null;
  innerText: string;
  style: CSSStyleDeclaration;
  disabled?: boolean;
  checked?: boolean;
  value?: string;
  placeholder?: string;
  files?: FileList | null;
  type?: string;
}

interface EventTarget {
  closest?(selectors: string): Element | null;
  contains?(other: Node | null): boolean;
}

interface Node {
  matches?(selectors: string): boolean;
  querySelector?(selectors: string): Element | null;
}

interface Event {
  detail?: any;
}
