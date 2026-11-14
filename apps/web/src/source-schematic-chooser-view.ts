import type {
  SourceSchematicOriginGroup,
  SourceSchematicOriginLookup,
  SourceSchematicOriginMatch,
} from './source-schematic-navigation.js';
import type { SourceEditorSelection } from './code-editor.js';

export const SOURCE_SCHEMATIC_GROUP_PAGE_SIZE = 12;
export const SOURCE_SCHEMATIC_MEMBER_PAGE_SIZE = 50;
const LABEL_LIMIT = 108;

export interface SourceSchematicChooserElements {
  readonly panel: HTMLElement;
  readonly summary: HTMLElement;
  readonly filter: HTMLInputElement;
  readonly status: HTMLOutputElement;
  readonly groupsView: HTMLElement;
  readonly groups: HTMLUListElement;
  readonly groupPrevious: HTMLButtonElement;
  readonly groupNext: HTMLButtonElement;
  readonly groupPage: HTMLOutputElement;
  readonly membersView: HTMLElement;
  readonly memberHeading: HTMLHeadingElement;
  readonly backToGroups: HTMLButtonElement;
  readonly members: HTMLUListElement;
  readonly memberPrevious: HTMLButtonElement;
  readonly memberNext: HTMLButtonElement;
  readonly memberPage: HTMLOutputElement;
  readonly close: HTMLButtonElement;
}

export interface SourceSchematicChooserView {
  show(
    lookup: SourceSchematicOriginLookup,
    sourceText: string,
    selection: SourceEditorSelection,
  ): void;
  clear(): void;
  focus(): void;
}

function bounded(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length <= LABEL_LIMIT ? normalized : `${normalized.slice(0, LABEL_LIMIT - 1)}…`;
}

function boundedPath(path: readonly string[]): string {
  const visible = path.slice(-6).map(bounded);
  const omitted = path.length - visible.length;
  return bounded(
    `${omitted > 0 ? `… → ${omitted} earlier → ` : ''}${visible.join(' → ') || 'not recorded'}`,
  );
}

function expressionText(group: SourceSchematicOriginGroup, sourceText: string): string {
  return bounded(sourceText.slice(group.source.start, group.source.end));
}

function matchSearchText(match: SourceSchematicOriginMatch): string {
  return [
    match.id,
    match.kind,
    match.label,
    ...match.origins.flatMap(({ context, instancePath }) => [context, ...instancePath]),
  ]
    .join('\n')
    .toLocaleLowerCase();
}

function appendDetail(list: HTMLDListElement, label: string, value: string): void {
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  description.textContent = value;
  list.append(term, description);
}

/** Bounded, keyboard-usable chooser for multiple recorded source-origin matches. */
export function createSourceSchematicChooserView(
  elements: SourceSchematicChooserElements,
  onSelectNode: (nodeId: string) => void,
  onClose: () => void,
): SourceSchematicChooserView {
  let lookup: SourceSchematicOriginLookup | undefined;
  let sourceText = '';
  let filterText = '';
  let groupPage = 0;
  let memberPage = 0;
  let selectedGroupId: string | undefined;
  let groupSearchTextById = new Map<string, string>();
  let matchSearchTextById = new Map<string, string>();

  const filteredGroups = (): readonly SourceSchematicOriginGroup[] => {
    const query = filterText.trim().toLocaleLowerCase();
    return (lookup?.groups ?? []).filter(
      (group) => query.length === 0 || (groupSearchTextById.get(group.id) ?? '').includes(query),
    );
  };

  const renderGroups = (): void => {
    const groups = filteredGroups();
    const pageCount = Math.ceil(groups.length / SOURCE_SCHEMATIC_GROUP_PAGE_SIZE);
    groupPage = Math.min(groupPage, Math.max(0, pageCount - 1));
    const visible = groups.slice(
      groupPage * SOURCE_SCHEMATIC_GROUP_PAGE_SIZE,
      (groupPage + 1) * SOURCE_SCHEMATIC_GROUP_PAGE_SIZE,
    );
    elements.groupsView.hidden = false;
    elements.membersView.hidden = true;
    elements.groups.replaceChildren(
      ...visible.map((group) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.sourceGroupId = group.id;
        button.textContent = `${expressionText(group, sourceText) || 'Recorded source expression'} · ${group.matches.length} instance${group.matches.length === 1 ? '' : 's'}`;
        button.title = `Source UTF-16 range ${group.source.start}–${group.source.end}`;
        button.addEventListener('click', () => {
          selectedGroupId = group.id;
          memberPage = 0;
          renderMembers();
          elements.memberHeading.focus();
        });
        const metadata = document.createElement('p');
        metadata.textContent = bounded(
          [
            `Origin: ${group.originContexts.join(', ') || 'recorded source'}`,
            `Instance path prefix: ${boundedPath(group.instancePathPrefix)}`,
          ].join(' · '),
        );
        item.append(button, metadata);
        return item;
      }),
    );
    if (groups.length === 0) {
      const empty = document.createElement('li');
      empty.textContent = 'No source-expression groups match this filter.';
      elements.groups.append(empty);
    }
    elements.groupPage.textContent =
      pageCount === 0 ? '0 of 0' : `${groupPage + 1} of ${pageCount}`;
    elements.groupPrevious.disabled = groupPage <= 0;
    elements.groupNext.disabled = groupPage + 1 >= pageCount;
    elements.status.textContent = `${groups.length} matching source-expression groups; ${lookup?.matches.length ?? 0} distinct objects.`;
  };

  const renderMembers = (): void => {
    const group = lookup?.groups.find(({ id }) => id === selectedGroupId);
    if (group === undefined) {
      selectedGroupId = undefined;
      renderGroups();
      return;
    }
    const query = filterText.trim().toLocaleLowerCase();
    const matches = group.matches.filter(
      (match) => query.length === 0 || (matchSearchTextById.get(match.id) ?? '').includes(query),
    );
    const pageCount = Math.ceil(matches.length / SOURCE_SCHEMATIC_MEMBER_PAGE_SIZE);
    memberPage = Math.min(memberPage, Math.max(0, pageCount - 1));
    const visible = matches.slice(
      memberPage * SOURCE_SCHEMATIC_MEMBER_PAGE_SIZE,
      (memberPage + 1) * SOURCE_SCHEMATIC_MEMBER_PAGE_SIZE,
    );
    elements.groupsView.hidden = true;
    elements.membersView.hidden = false;
    elements.memberHeading.textContent = `${expressionText(group, sourceText) || 'Recorded source expression'} · ${matches.length} of ${group.matches.length} instances`;
    elements.members.replaceChildren(
      ...visible.map((match) => {
        const item = document.createElement('li');
        const row = document.createElement('div');
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.dataset.sourceMatchNodeId = match.nodeId;
        choose.textContent = `${match.kind} · ${bounded(match.label)}`;
        choose.title = `Reveal exact object ${match.id}`;
        choose.addEventListener('click', () => onSelectNode(match.nodeId));
        row.append(choose);
        const path = match.primaryOrigin.instancePath;
        const pathText = document.createElement('small');
        pathText.textContent = `Instance path: ${boundedPath(path)}`;
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Origin details';
        const fields = document.createElement('dl');
        appendDetail(fields, 'Identity', match.id);
        appendDetail(
          fields,
          'Matching origins',
          match.origins
            .map(
              ({ context, source, instancePath }) =>
                `${context} · ${source.fileId}:${source.start}-${source.end} · ${instancePath.join(' → ') || 'no instance path'}`,
            )
            .join('\n'),
        );
        details.append(summary, fields);
        item.append(row, pathText, details);
        return item;
      }),
    );
    if (matches.length === 0) {
      const empty = document.createElement('li');
      empty.textContent = 'No instances in this source group match the filter.';
      elements.members.append(empty);
    }
    elements.memberPage.textContent =
      pageCount === 0 ? '0 of 0' : `${memberPage + 1} of ${pageCount}`;
    elements.memberPrevious.disabled = memberPage <= 0;
    elements.memberNext.disabled = memberPage + 1 >= pageCount;
    elements.status.textContent = `${matches.length} matching instances in this source-expression group.`;
  };

  const render = (): void => {
    if (selectedGroupId === undefined) renderGroups();
    else renderMembers();
  };

  elements.filter.addEventListener('input', () => {
    filterText = elements.filter.value;
    groupPage = 0;
    memberPage = 0;
    render();
  });
  elements.groupPrevious.addEventListener('click', () => {
    groupPage = Math.max(0, groupPage - 1);
    renderGroups();
  });
  elements.groupNext.addEventListener('click', () => {
    groupPage += 1;
    renderGroups();
  });
  elements.memberPrevious.addEventListener('click', () => {
    memberPage = Math.max(0, memberPage - 1);
    renderMembers();
  });
  elements.memberNext.addEventListener('click', () => {
    memberPage += 1;
    renderMembers();
  });
  elements.backToGroups.addEventListener('click', () => {
    selectedGroupId = undefined;
    groupPage = 0;
    renderGroups();
    elements.filter.focus();
  });
  elements.close.addEventListener('click', onClose);

  return {
    show(nextLookup, nextSourceText, selection) {
      lookup = nextLookup;
      sourceText = nextSourceText;
      filterText = '';
      groupPage = 0;
      memberPage = 0;
      selectedGroupId = undefined;
      groupSearchTextById = new Map(
        lookup.groups.map((group) => [
          group.id,
          [
            expressionText(group, sourceText),
            ...group.originContexts,
            ...group.instancePathPrefix,
            ...group.matches.map(matchSearchText),
          ]
            .join('\n')
            .toLocaleLowerCase(),
        ]),
      );
      matchSearchTextById = new Map(
        lookup.matches.map((match) => [match.id, matchSearchText(match)]),
      );
      elements.filter.value = '';
      elements.summary.textContent = `Source selection [${selection.start}, ${selection.end}) · ${lookup.matches.length} distinct objects.`;
      elements.panel.hidden = false;
      renderGroups();
    },
    clear() {
      lookup = undefined;
      sourceText = '';
      filterText = '';
      groupPage = 0;
      memberPage = 0;
      selectedGroupId = undefined;
      groupSearchTextById.clear();
      matchSearchTextById.clear();
      elements.filter.value = '';
      elements.summary.textContent = '';
      elements.status.textContent = '';
      elements.groups.replaceChildren();
      elements.members.replaceChildren();
      elements.groupPage.textContent = '0 of 0';
      elements.memberPage.textContent = '0 of 0';
      elements.panel.hidden = true;
    },
    focus() {
      elements.filter.focus();
    },
  };
}
