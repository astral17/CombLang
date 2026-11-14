import { afterEach, describe, expect, test, vi } from 'vitest';
import { sourceFileId } from '@comblang/shared';

import type { CircuitCatalogEntry } from './circuit-schematic-catalog.js';
import { sourceSelectionFromCodeMirror } from './code-editor.js';
import { querySourceSchematicOrigins } from './source-schematic-navigation.js';
import { createSourceSchematicChooserView } from './source-schematic-chooser-view.js';

class FakeElement {
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  hidden = false;
  disabled = false;
  value = '';
  title = '';
  textValue = '';

  constructor(
    readonly tagName: string,
    private readonly owner: FakeDocument,
  ) {}

  set textContent(value: string) {
    this.children.length = 0;
    this.textValue = value;
  }

  get textContent(): string {
    return this.textValue + this.children.map((child) => child.textContent).join('');
  }

  append(...children: FakeElement[]): void {
    this.textValue = '';
    this.children.push(...children);
  }

  replaceChildren(...children: FakeElement[]): void {
    if (
      this.owner.activeElement !== null &&
      this.children.some((child) => child.contains(this.owner.activeElement!))
    )
      this.owner.activeElement = null;
    this.children.length = 0;
    this.textValue = '';
    this.append(...children);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const values = this.listeners.get(type) ?? [];
    values.push(listener);
    this.listeners.set(type, values);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({});
  }

  click(): void {
    if (!this.disabled && !this.hidden) this.dispatch('click');
  }

  focus(): void {
    this.owner.activeElement = this;
  }

  contains(target: FakeElement): boolean {
    return this === target || this.children.some((child) => child.contains(target));
  }

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
}

afterEach(() => vi.unstubAllGlobals());

function findElement(root: FakeElement, predicate: (element: FakeElement) => boolean) {
  return [root, ...root.descendants()].find(predicate);
}

function sourceEntry(index: number, start: number, end: number): CircuitCatalogEntry {
  const id = `entity:device-${index}`;
  return {
    id,
    nodeId: id,
    category: 'device',
    kind: 'entity',
    label: `device-${index}`,
    colors: [],
    aliases: [],
    facetKinds: [],
    originRecords: [
      {
        context: 'Entity',
        source: { fileId: sourceFileId('main.factorio.ts'), start, end },
        instancePath: ['Build', `Loop iteration ${index}`],
      },
    ],
    ordinal: index,
    searchText: id,
  };
}

function chooserElements(owner: FakeDocument) {
  return {
    panel: owner.createElement('section'),
    summary: owner.createElement('p'),
    filter: owner.createElement('input'),
    status: owner.createElement('output'),
    groupsView: owner.createElement('section'),
    groups: owner.createElement('ul'),
    groupPrevious: owner.createElement('button'),
    groupNext: owner.createElement('button'),
    groupPage: owner.createElement('output'),
    membersView: owner.createElement('section'),
    memberHeading: owner.createElement('h3'),
    backToGroups: owner.createElement('button'),
    members: owner.createElement('ul'),
    memberPrevious: owner.createElement('button'),
    memberNext: owner.createElement('button'),
    memberPage: owner.createElement('output'),
    close: owner.createElement('button'),
  };
}

describe('source schematic chooser view', () => {
  test('pages recorded expression groups and preserves filter focus', () => {
    const owner = new FakeDocument();
    vi.stubGlobal('document', owner);
    const text = '0123456789abcdefghijABCDEFGHIJ';
    const catalog = Array.from({ length: 13 }, (_, index) =>
      sourceEntry(index, index * 2, index * 2 + 1),
    );
    const lookup = querySourceSchematicOrigins(
      catalog,
      text,
      sourceFileId('main.factorio.ts'),
      sourceSelectionFromCodeMirror(0, text.length),
    );
    const elements = chooserElements(owner);
    const view = createSourceSchematicChooserView(
      elements as never,
      () => {},
      () => {},
    );
    view.show(lookup, text, sourceSelectionFromCodeMirror(0, text.length));
    view.focus();
    expect(owner.activeElement).toBe(elements.filter);

    expect(elements.groups.children).toHaveLength(12);
    expect(elements.groupPage.textContent).toBe('1 of 2');
    elements.groupNext.focus();
    elements.groupNext.click();
    expect(elements.groupPage.textContent).toBe('2 of 2');
    expect(owner.activeElement).toBe(elements.groupNext);

    elements.filter.value = 'device-12';
    elements.filter.focus();
    elements.filter.dispatch('input');
    expect(owner.activeElement).toBe(elements.filter);
    expect(elements.groups.children).toHaveLength(1);
    expect(elements.groups.textContent).toContain('Loop iteration 12');
    expect(elements.groupPage.textContent).toBe('1 of 1');
  });

  test('pages exact instances and reveals a member beyond the first page', () => {
    const owner = new FakeDocument();
    vi.stubGlobal('document', owner);
    const text = 'build();';
    const catalog = Array.from({ length: 60 }, (_, index) => sourceEntry(index, 0, 7));
    const lookup = querySourceSchematicOrigins(
      catalog,
      text,
      sourceFileId('main.factorio.ts'),
      sourceSelectionFromCodeMirror(2, 2),
    );
    const elements = chooserElements(owner);
    const revealed: string[] = [];
    const view = createSourceSchematicChooserView(
      elements as never,
      (nodeId) => revealed.push(nodeId),
      () => {},
    );
    view.show(lookup, text, sourceSelectionFromCodeMirror(2, 2));

    const group = findElement(
      elements.groups,
      (candidate) => candidate.dataset.sourceGroupId !== undefined,
    );
    if (group === undefined) throw new Error('Expected the source expression group button.');
    group.click();
    expect(elements.members.children).toHaveLength(50);
    expect(elements.memberPage.textContent).toBe('1 of 2');

    elements.filter.value = 'device-59';
    elements.filter.focus();
    elements.filter.dispatch('input');
    expect(owner.activeElement).toBe(elements.filter);
    expect(elements.members.children).toHaveLength(1);
    expect(elements.members.textContent).toContain('Loop iteration 59');

    elements.filter.value = '';
    elements.filter.dispatch('input');
    elements.memberNext.focus();
    elements.memberNext.click();
    expect(elements.memberPage.textContent).toBe('2 of 2');
    expect(owner.activeElement).toBe(elements.memberNext);
    const finalMatch = findElement(
      elements.members,
      (candidate) => candidate.dataset.sourceMatchNodeId === 'entity:device-59',
    );
    if (finalMatch === undefined) throw new Error('Expected the final exact instance link.');
    finalMatch.click();
    expect(revealed).toEqual(['entity:device-59']);
  });
});
