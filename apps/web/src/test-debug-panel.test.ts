import { afterEach, describe, expect, test, vi } from 'vitest';
import { TestDebugPanel } from './test-debug-panel.js';
import type { WebTestResult } from './web-test-runner.js';

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, (() => void)[]>();
  name = '';
  value = '';
  open = false;
  textContent = '';

  constructor(readonly tagName: string) {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...children: FakeElement[]): void {
    this.children.push(...children);
  }

  add(child: FakeElement): void {
    this.append(child);
  }

  replaceChildren(...children: FakeElement[]): void {
    this.children.length = 0;
    this.append(...children);
  }

  addEventListener(type: string, listener: () => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName);
  }
}

class FakeOption extends FakeElement {
  constructor(text: string, value: string) {
    super('option');
    this.textContent = text;
    this.value = value;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe('test debug field identity', () => {
  test('renders a named scope selector inside its visible label and handles changes', () => {
    vi.stubGlobal('document', new FakeDocument());
    const host = new FakeElement('div');
    const panel = new TestDebugPanel(host as unknown as HTMLElement, () => undefined);
    panel.setResult({ debug: { scopes: [] } } as unknown as WebTestResult);

    const details = host.children[0]!;
    const label = details.children[1]!;
    const select = label.children[0]!;
    expect(select.tagName).toBe('select');
    expect(select.name).toBe('test-debug-scope');
    expect(select.getAttribute('aria-label')).toBe('Debug scope');
    expect(label.textContent).toBe('Debug scope');
    expect(label.children).toContain(select);
    expect(() => select.dispatch('change')).not.toThrow();
  });

  test('uses readable labels for compiler generated Network identities', () => {
    vi.stubGlobal('document', new FakeDocument());
    vi.stubGlobal('Option', FakeOption);
    const host = new FakeElement('div');
    const panel = new TestDebugPanel(host as unknown as HTMLElement, () => undefined);
    panel.setResult({
      debug: {
        scopes: [
          {
            path: [],
            networks: [
              {
                name: '$combinator:4:primary',
                moved: true,
                internal: true,
                instancePath: [],
                source: { fileId: 'main.factorio.ts' },
              },
            ],
            producers: [],
          },
        ],
      },
      debugScopePath: [],
    } as unknown as WebTestResult);

    const content = host.children[0]!.children[2]!;
    const networkButton = content.children[1]!.children[0]!;
    expect(networkButton.textContent).toBe(
      'Network Combinator 4 · primary · moved alias · internal · <root>',
    );
  });
});
