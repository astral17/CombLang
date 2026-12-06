import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import ts from 'typescript';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
const editorTabDrag = readFileSync(
  new URL('./workbench-editor-tab-drag.ts', import.meta.url),
  'utf8',
);
const codeEditor = readFileSync(new URL('./code-editor.ts', import.meta.url), 'utf8');
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const desktopCss = readFileSync(new URL('./desktop-workbench.css', import.meta.url), 'utf8');
const placementEdit = readFileSync(new URL('./placement-edit.ts', import.meta.url), 'utf8');
const schematicView = readFileSync(
  new URL('./physical-blueprint-schematic-view.ts', import.meta.url),
  'utf8',
);

describe('wide debugging workspace structure', () => {
  test('renders independent, keyboard-scoped file tab strips for both editor groups', () => {
    expect(html).toContain('id="project-editor-tabs"');
    expect(html).toContain('id="secondary-project-editor-tabs"');
    expect(html).toContain('id="desktop-secondary-project-group"');
    expect(html).toContain('id="editor-secondary-drop-target"');
    expect(html).toContain('class="editor-secondary-drop-target"');
    expect(html).toContain('aria-label="Open project files"');
    expect(html).toContain('aria-label="Sidecar editor files"');
    expect(main).toMatch(/renderTabStrip\(\s*projectEditorTabs,\s*'primary'/);
    expect(main).toMatch(/renderTabStrip\(\s*secondaryProjectEditorTabs,\s*'secondary'/);
    expect(main).toMatch(/bindTabList\(\s*strip,\s*'\[role="tab"\]'/);
    expect(main).toContain("tab.setAttribute('aria-selected', String(selected))");
    expect(main).toContain(
      "projectEditorTabs.dataset.focused = String(workbenchEditorGroups.focusedGroup === 'primary')",
    );
    expect(main).toContain('secondaryProjectEditorTabs.dataset.focused = String(');
    expect(main).toContain('moveWorkbenchProjectFile(path, targetGroup)');
    expect(main).toContain("actions.className = 'project-file-tab-actions'");
    expect(main).toContain('restoreKeyboardFocus = false');
    expect(main).toContain('if (next.isConnected) next.focus();');
    expect(css).toContain('.project-file-tab');
    expect(css).toContain(".project-editor-tabs button[aria-selected='true']");
    expect(css).toContain(
      ".secondary-project-group:has(.secondary-project-editor-tabs[data-focused='true'])",
    );
    expect(css).toContain('.mobile-document-slot .project-file-tab-actions');
    expect(css).toContain('.project-document-group > .project-editor-tabs');
    expect(css).toContain(".secondary-project-group .project-file-tab > [role='tab']");
    expect(desktopCss).toContain(
      '.project-document-strip:not(:has(.secondary-project-group:not([hidden])))',
    );
    const header = html.slice(
      html.indexOf('<div class="project-document-strip">'),
      html.indexOf('<section class="document-views"'),
    );
    expect(header.indexOf('id="project-editor-tabs"')).toBeLessThan(
      header.indexOf('id="secondary-project-editor-tabs"'),
    );
    expect(header).not.toContain('schematic-sidecar-title');
    expect(header).toContain('id="desktop-schematic-close"');
    expect(header).toContain('id="schematic-sidecar-go-to-definition"');
    expect(css).toMatch(/\.secondary-project-group\s*\{[^}]*justify-content:\s*flex-end;/);
  });

  test('limits editor tab drag and drop to current desktop groups and reuses the Move transition', () => {
    expect(editorTabDrag).toContain("'application/x-comblang-editor-tab'");
    expect(editorTabDrag).toContain('canShowWorkbenchEditorSecondaryDropTarget');
    expect(main).toContain('button.draggable = desktopLayout.matches');
    expect(main).toContain('encodeWorkbenchEditorTabDrag(drag)');
    expect(main).toContain('decodeWorkbenchEditorTabDrag(');
    expect(main).toContain('canDropWorkbenchEditorTab(');
    expect(main).toContain(
      'editorSecondaryDropTarget.hidden = !canShowWorkbenchEditorSecondaryDropTarget(',
    );
    expect(main).toContain('editorSecondaryDropTarget.hidden = true;');
    expect(main).toContain('event.clientX >= bounds.left');
    expect(main).toContain('event.clientY <= bounds.bottom');
    expect(main).toContain('event.dataTransfer?.types.includes(WORKBENCH_EDITOR_TAB_DRAG_TYPE)');
    expect(main).toContain('moveWorkbenchProjectFile(drag.path, surface.group)');
    expect(main).toContain(
      "move.addEventListener('click', () => moveWorkbenchProjectFile(path, targetGroup))",
    );
    expect(main).toContain("surface.element.dataset.editorTabDropTarget = ''");
    expect(main).toContain("button.addEventListener('dragend', clearWorkbenchEditorTabDrag)");
    expect(main).toContain("window.addEventListener('blur', clearWorkbenchEditorTabDrag)");
    expect(main).toContain('clearWorkbenchEditorTabDrag();\n  workbenchProjectGeneration += 1;');
    expect(main).toContain('if (!desktopLayout.matches) {\n    clearWorkbenchEditorTabDrag();');
    expect(main).toContain("schematicSidecar.dataset.editorGroup = 'secondary'");
    expect(desktopCss).toContain('.project-editor-tabs[data-editor-tab-drop-target]');
    expect(desktopCss).toContain('.document-view[data-editor-tab-drop-target]');
    expect(desktopCss).toContain('.editor-secondary-drop-target[data-editor-tab-drop-target]');
  });

  test('keeps one schematic instance beside editable documents and restores the central/mobile flow', () => {
    expect(html).toContain('id="desktop-schematic-open-beside"');
    expect(html).toContain('id="desktop-schematic-close"');
    expect(html).toContain('class="document-views"');
    expect(html).toContain('id="schematic-sidecar"');
    expect(html).toContain('id="secondary-editor-document"');
    expect(html).toContain('id="secondary-editor"');
    expect(html).toContain('id="schematic-sidecar-go-to-definition"');
    expect(html.match(/id="schematic-document"/g)).toHaveLength(1);
    const documentViewsStart = html.indexOf('<section class="document-views"');
    const outputDockStart = html.indexOf('<section class="output-dock"');
    expect(documentViewsStart).toBeGreaterThanOrEqual(0);
    expect(outputDockStart).toBeGreaterThan(documentViewsStart);
    expect(html.slice(documentViewsStart, outputDockStart)).toMatch(
      /id="schematic-sidecar"[\s\S]*<\/section>[\s\S]*id="secondary-editor-document"[\s\S]*id="editor-secondary-drop-target"[\s\S]*<\/section>\s*$/,
    );
    expect(main).toContain('schematicSidecar.append(visibleDocument)');
    expect(main).toContain('schematicDocumentPosition.after(panel)');
    expect(main).toContain('sourceDocumentPosition.after(panel)');
    expect(main).toContain('testsDocumentPosition.after(panel)');
    expect(main).toContain('const remainsVisibleBesideEditor =');
    expect(main).toContain('collapseWorkbenchEditorGroupsToFile(workbenchEditorGroups)');
    expect(main).toContain('requestProjectDefinition(path, editor, editor.getSelection().head)');
    expect(main).toContain("openBeside.setAttribute('aria-label', `Open ${file.path} beside`)");
    expect(main).toContain("secondaryEditorDocument.addEventListener('focusin'");
    expect(css).toContain(".document-views[data-schematic-split='true']");
    expect(css).toContain('.project-document-strip');
    expect(css).toContain(
      ".document-views > .document-view[data-editor-group='primary'][data-focused='true']",
    );
  });

  test('provides every required bootstrap ID exactly once before creating the editors', () => {
    const source = ts.createSourceFile('main.ts', main, ts.ScriptTarget.Latest, true);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!);
    const requiredIds = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'requiredElement'
      ) {
        const selector = node.arguments[0];
        if (
          selector !== undefined &&
          ts.isStringLiteral(selector) &&
          /^#[\w-]+$/.test(selector.text)
        )
          requiredIds.add(selector.text.slice(1));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(requiredIds.has('source-editor')).toBe(true);
    expect(requiredIds.has('source-go-to-definition')).toBe(true);
    expect(requiredIds.has('test-go-to-definition')).toBe(true);
    expect(requiredIds.has('source-explain-operator')).toBe(true);
    expect(requiredIds.has('test-explain-operator')).toBe(true);
    expect(requiredIds.has('source-operator-explanation')).toBe(true);
    expect(requiredIds.has('test-operator-explanation')).toBe(true);
    expect(requiredIds.has('debug-workspace-header')).toBe(true);
    const invalid = [...requiredIds].filter(
      (id) => ids.filter((candidate) => candidate === id).length !== 1,
    );
    expect(
      invalid,
      'Missing or duplicate required bootstrap IDs prevent editor initialization',
    ).toEqual([]);
  });

  test('provides dismissible caret actions and non-layout-shifting CodeMirror operator hovers', () => {
    for (const id of ['source', 'test']) {
      expect(html).toContain(`id="${id}-explain-operator"`);
      expect(html).toContain(`id="${id}-operator-explanation"`);
    }
    expect(html.match(/aria-label="Dismiss operator explanation"/g)).toHaveLength(2);
    expect(css).toContain('.operator-explanation {\n  position: absolute;');
    expect(codeEditor).toContain('hoverTooltip(');
    expect(codeEditor).toContain("view.dom.addEventListener('pointerleave'");
    expect(codeEditor).toContain(
      'autocompletion({ activateOnTyping: inputPolicy.activateOnTyping })',
    );
    expect(main).toContain("'No statically classifiable operator at the caret.'");
    expect(main).toContain('completedProjectOperatorQueries.size > 128');
    expect(main).toContain("'hover',\n    'exact',");
    expect(main).toContain("'caret', 'left'");
  });

  test('gives every static form field an identity and disables autocomplete for filters', () => {
    const fields = [...html.matchAll(/<(input|select|textarea)\b([^>]*)>/g)];
    const missingIdentity = fields
      .filter(([, , attributes]) => !/\b(?:id|name)="[^"]+"/.test(attributes!))
      .map(([tag]) => tag);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!);
    const duplicateIds = [...new Set(ids)].filter(
      (id) => ids.filter((candidate) => candidate === id).length > 1,
    );
    expect(missingIdentity).toEqual([]);
    expect(duplicateIds).toEqual([]);
    for (const id of ['source-origin-filter', 'selected-network-filter', 'test-network-filter']) {
      const field = fields.find(([, , attributes]) => attributes?.includes(`id="${id}"`));
      expect(field?.[2]).toContain('autocomplete="off"');
    }
  });

  test('moves existing single-instance inspectors below the document and keeps compact properties', () => {
    expect(html).toContain('<aside id="inspector-panel"');
    expect(html).toContain('<section id="debug-workspace"');
    expect(html).toContain('id="properties-panel"');
    expect(main).toContain('propertiesPanel.append(schematicSelectionPanel)');
    expect(html).toContain('class="debug-workspace-context"');
    expect(html).toContain('class="debug-workspace-output-controls"');
    expect(main).toContain('debugWorkspaceContext.append(inspectorTabs)');
    expect(main).toContain(
      'debugWorkspaceContent.append(inspectorViews.workspace, inspectorViews.test, outputDock)',
    );
    expect(html.match(/id="live-inspector"/g)).toHaveLength(1);
    expect(html.match(/id="test-inspector"/g)).toHaveLength(1);
  });

  test('keeps exports and test output out of the central editor rows and provides reachable panel toggles', () => {
    const tabs = html.match(/<nav class="document-tabs"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    expect(tabs).toBeDefined();
    expect(tabs).not.toContain('blueprint');
    const mobileFileActions = html.match(/<div class="mobile-file-actions">([\s\S]*?)<\/div>/)?.[1];
    expect(mobileFileActions).toContain('class="mobile-blueprint-export"');
    expect(mobileFileActions).toContain('data-blueprint-tool="export"');
    expect(html.match(/data-blueprint-tool="export"/g) ?? []).toHaveLength(2);
    const projectActions = html.match(
      /<details class="project-explorer-actions">([\s\S]*?)<\/details>/,
    )?.[1];
    expect(projectActions).toContain('data-blueprint-tool="export"');
    expect(html).toContain('data-blueprint-tool="import"');
    expect(main).toContain('outputDock.replaceChildren(...Object.values(outputPanels))');
    expect(main).toContain('blueprintToolHost.append(...Object.values(blueprintToolPanels))');
    expect(main).toContain(
      "requestAnimationFrame(() => blueprintToolHost.scrollIntoView({ block: 'start' }))",
    );
    const mobileCss = css.slice(css.lastIndexOf('/* Mobile workbench:'));
    expect(mobileCss).toMatch(
      /\.mobile-file-panel-heading\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s,
    );
    expect(mobileCss).toMatch(
      /\.mobile-file-actions \.mobile-blueprint-export\s*\{[^}]*min-width:\s*68px;/s,
    );
    expect(mobileCss).toContain('scroll-margin-top: 68px;');
    for (const panel of ['explorer', 'properties', 'debug']) {
      expect(html).toContain(`data-panel-toggle="${panel}"`);
      expect(css).toContain(`[data-${panel}-visible='false']`);
    }
  });

  test('keeps the compact brand, document tabs, and environment controls aligned in one header', () => {
    expect(html).not.toContain('class="app-header"');
    expect(css).not.toContain('.app-header');
    const header = html.match(/<header class="workspace-header">([\s\S]*?)<\/header>/)?.[1];
    if (header === undefined) throw new Error('Expected the compact workspace header.');
    expect(header).toContain('<h1 class="workspace-brand">CombLang</h1>');
    expect(header).toContain('class="document-tabs"');
    expect(header).toContain('id="prototype-profile-title"');
    expect(header).toContain('id="prototype-profile-version"');
    expect(header).toContain('id="prototype-profile-state"');
    expect(header).toContain('Load prototype JSON');
    expect(header).toContain('id="prototype-profile-load-more"');
    expect(header).not.toMatch(/\b(?:digest|sha256)\b/i);
    expect(header).not.toContain('Ready');
    expect(header.indexOf('class="prototype-profile-load"')).toBeLessThan(
      header.indexOf('<details class="prototype-settings">'),
    );
    expect(header).toContain('<details class="technical-settings">');
    expect(header).toContain('<details class="advanced-settings">');
    expect(header).toContain('id="editor-input-diagnostics"');
    expect(header).toContain('id="each-concrete-copy-hint"');
    expect(header).toContain('Show the Each-to-concrete copy hint');
    expect(header).toContain('Shows only this hint. Other diagnostics are unchanged;');
    expect(main).toContain('function setPrototypeProfileStatus(');
    expect(main).toContain(
      "prototypeProfileLoadMore.addEventListener('click', () => prototypeProfileFile.click())",
    );
    expect(main).toContain('workerPrototypeFactorioVersion.toLowerCase()');
    expect(main).toContain('prototypeProfileTitle.textContent = builtinPrototypeAsset.name');
    expect(css).toContain(
      'grid-template-columns: var(--workspace-explorer-width) minmax(0, 1fr) auto',
    );
    expect(css).toContain('--explorer-width: var(--workspace-explorer-width)');
  });

  test('toggles only the Each hint from current diagnostics without recompiling the workbench', () => {
    expect(main).toContain('loadEachConcreteCopyHintPreference(workbenchStorage)');
    expect(main).toContain('bindEachConcreteCopyHintPreference(');
    const preferenceBinding = main.slice(
      main.indexOf('bindEachConcreteCopyHintPreference('),
      main.indexOf('bindEachConcreteCopyHintPreference(') + 620,
    );
    expect(preferenceBinding).toContain('applyCurrentProjectDiagnostics(visibleDiagnostics)');
    expect(preferenceBinding).not.toContain('scheduleRender');
    expect(preferenceBinding).not.toContain('currentRevision');
    expect(preferenceBinding).not.toContain('persistWorkbenchProject');
    expect(preferenceBinding).not.toContain('mountWorkbenchProjectFile');

    const applyDiagnostics = main.slice(
      main.indexOf('function applyCurrentProjectDiagnostics('),
      main.indexOf('function setCurrentProjectDiagnostics('),
    );
    expect(applyDiagnostics).toContain('visibleWorkbenchDiagnostics(');
    expect(applyDiagnostics).toContain('currentProjectDiagnostics');
    expect(main).toContain('workbenchDiagnosticPolicy()');
    expect(main).toContain('sourcePipelineDiagnostics = parsed.pipelineDiagnostics');
    expect(main).toContain('if (event.data.revision !== currentRevision)');
  });

  test('routes the Each code action through the owning primary or secondary source editor', () => {
    const applyDiagnostics = main.slice(
      main.indexOf('function applyCurrentProjectDiagnostics('),
      main.indexOf('function setCurrentProjectDiagnostics('),
    );
    expect(applyDiagnostics).toContain(
      'eachConcreteCopyActionProviderForEditor(sourceEditorPath, sourceEditor)',
    );
    expect(applyDiagnostics).toContain(
      'eachConcreteCopyActionProviderForEditor(secondaryEditorPath, secondaryEditor)',
    );

    const action = main.slice(
      main.indexOf('function eachConcreteCopyActionProviderForEditor('),
      main.indexOf('function applyCurrentProjectDiagnostics('),
    );
    expect(action).toContain('editor.getValue() !== projectFileText(path)');
    expect(action).toContain('createEachConcreteCopyEditPlanner(path, sourceText)');
    expect(action).toContain('currentProjectDiagnostics.includes(diagnostic)');
    expect(action).toContain('projectEditorForPath(path) === editor');
    expect(action).toContain('isWorkbenchEditorVisible(path, editor)');
    expect(action).toContain(
      'editor.replaceRanges([{ from: edit.from, to: edit.to, insert: edit.insert }])',
    );
    expect(action).not.toContain('editWorkbenchProjectFile(');
    expect(action).not.toContain('persistWorkbenchProject(');
  });

  test('moves the rarely used prototype loader into More on narrow screens', () => {
    expect(html).toContain(
      '<button id="prototype-profile-load-more" type="button">Load prototype JSON</button>',
    );
    expect(main).toContain(
      "prototypeProfileLoadMore.addEventListener('click', () => prototypeProfileFile.click())",
    );
    expect(css).toMatch(/\.prototype-profile-load\s*\{\s*display:\s*none;/);
    expect(css).toContain('grid-template-columns: minmax(0, 1fr) 48px;');
    expect(css).toContain('width: min(320px, calc(100vw - 16px));');
  });

  test('keeps the debug header grouped and the source chooser hidden until requested', () => {
    expect(css).not.toMatch(/\.debug-workspace-header\s*\{[^}]*flex-wrap:\s*wrap/s);
    expect(css).toContain('.debug-workspace-context .inspector-tabs');
    expect(css).not.toContain('.dock-tabs');
    expect(css).toContain('.source-origin-chooser[hidden]');
    expect(html).toContain('Find generated objects');
    expect(schematicView).toContain('function isCameraControlTarget');
    expect(schematicView).toContain('if (isCameraControlTarget(event.target)) return');
    expect(schematicView).toContain("pin.setAttribute('width', String(markerHalfSize * 2))");
    expect(schematicView).toContain('physical-port');
    expect(schematicView).toContain('physical-port-chevron');
    expect(css).toContain('.physical-port-red');
    expect(css).toContain('.physical-port-green');
    expect(css).toMatch(/\.physical-blueprint-node:focus\s*\{\s*outline:\s*none;/);
    expect(css).toContain('user-select: none');
    expect(css).toContain('-webkit-user-select: none');
  });

  test('uses consistent readable defaults without adding font-size controls', () => {
    expect(html).not.toContain('appearance-settings');
    expect(html).not.toContain('interface-text-size');
    expect(html).not.toContain('editor-text-size');
    expect(css).not.toContain('.appearance-range');
    expect(main).not.toContain('workbench-appearance');
    expect(css).toContain('--ui-font-size: 14px;');
    expect(css).toContain("14px / 1.65 'Cascadia Code'");
    expect(css).toContain('font-size: 14px;');
    expect(css).toContain('var(--ui-meta-font-size)');
    expect(css).toContain('max(16px, var(--ui-font-size))');
  });

  test('uses solid colored lines for red and green circuit wires', () => {
    const green = css.match(/\.physical-wire-green\s*\{([^}]*)\}/)?.[1] ?? '';
    const red = css.match(/\.physical-wire-red\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(green).toContain('stroke: #63ad76');
    expect(red).toContain('stroke: #d76c58');
    expect(green).not.toContain('stroke-dasharray');
    expect(red).not.toContain('stroke-dasharray');
    expect(css).toMatch(/\.physical-wire-mandatory-circuit\s*\{[^}]*stroke-dasharray:/s);
    expect(css).toMatch(
      /\.physical-wire-mandatory-circuit\.physical-wire-(?:red|green)[^{]*\{[^}]*stroke-dasharray:\s*none/s,
    );
  });

  test('provides bounded pointer and keyboard resizing for desktop workbench panels', () => {
    for (const [panel, axis] of [
      ['explorer', 'vertical'],
      ['properties', 'vertical'],
      ['debug', 'horizontal'],
    ]) {
      const handle = html.match(
        new RegExp(`<div\\s+class="workbench-resizer[^>]*data-panel-resizer="${panel}"[^>]*>`),
      );
      expect(handle).toBeDefined();
      expect(handle?.[0]).toContain('role="separator"');
      expect(handle?.[0]).toContain(`aria-orientation="${axis}"`);
    }
    expect(html).toMatch(/aria-valuemax="460"[^>]*data-panel-resizer="explorer"/);
    expect(html).toMatch(/aria-valuemax="540"[^>]*data-panel-resizer="properties"/);
    expect(main).toContain("addEventListener('pointerdown'");
    expect(main).toContain("addEventListener('pointermove'");
    expect(main).toContain("addEventListener('pointercancel'");
    expect(main).toContain("addEventListener('keydown'");
    expect(main).toContain("'--workspace-explorer-width'");
    expect(main).toContain("'--workspace-properties-width'");
    expect(main).toContain("'--workspace-debug-height'");
    expect(css).toContain('.workbench-resizer-vertical');
    expect(css).toContain('.workbench-resizer-horizontal');
    expect(css).toContain('touch-action: none');
    expect(css).toContain('right: var(--workspace-shell-padding);');
    expect(css).toContain('.workbench-resizer {\n    display: none;');
    const normalizedCss = css.replace(/\s+/g, ' ');
    for (const panel of ['explorer', 'properties', 'debug']) {
      expect(normalizedCss).toContain(
        `data-${panel}-visible='false'] > .workbench-resizer[data-panel-resizer='${panel}']`,
      );
    }
  });

  test('keeps document tabs above a persistent mobile workbench navigation bar', () => {
    const mobileCss = css.slice(css.lastIndexOf('/* Mobile workbench:'));
    expect(mobileCss).toContain('grid-template-rows: 48px minmax(0, 1fr)');
    expect(mobileCss).toContain('grid-row: 3;');
    expect(mobileCss).toContain('grid-template-columns: repeat(4, minmax(0, 1fr));');
    expect(mobileCss).toMatch(
      /\.mobile-document-slot \.project-editor-tabs\s*\{[^}]*overflow-x:\s*auto;/s,
    );
    expect(mobileCss).toMatch(
      /\.mobile-document-slot \.project-editor-tabs button\s*\{[^}]*font-size:\s*15px;/s,
    );
    expect(main).toContain('mobileDocumentSlot.prepend(projectEditorTabs)');
    expect(main).toContain('desktopSchematicView.before(projectEditorTabs)');
    expect(main).toContain('mobileEditorModeSlot.append(editorMode)');
    expect(mobileCss).toMatch(/#source-document \.editor-meta\s*\{[^}]*flex-wrap:\s*nowrap;/s);
    expect(mobileCss).toMatch(/\.mobile-panel-switcher button\s*\{[^}]*min-height:\s*48px;/s);
    expect(html).toMatch(
      /data-mobile-action="files"[\s\S]*data-mobile-action="editor"[\s\S]*data-mobile-action="schematic"[\s\S]*data-mobile-action="debug"/,
    );
    expect(html).toContain('id="mobile-workbench-shade"');
    expect(main).toContain('workbenchShell.dataset.mobilePage =');
  });

  test('shows live values from the Network filter and keeps port details in the Properties scroll area', () => {
    expect(html).toContain('aria-label="Filter the Network values and timeline"');
    expect(html).toContain('id="live-values-table"');
    expect(main).toContain('function renderLiveValuesSnapshot(): void');
    expect(main).toContain("kind: 'values'");
    expect(main).toContain("kind: 'schematic-values'");
    expect(main).toContain('waveformNetwork.value');
    expect(main).not.toContain('Select a Network in schematic to inspect its current values.');
    expect(css).toContain('.schematic-selection-fields > dd.schematic-port-window');
    expect(css).toMatch(/\.schematic-port-window\s*\{[^}]*overflow:\s*visible;/s);
    expect(css).not.toMatch(/\.schematic-port-window\s*\{[^}]*overflow:\s*auto;/s);
  });

  test('keeps debugger controls outside one shared live-data viewport', () => {
    expect(html).toMatch(
      /class="simulation-toolbar"[\s\S]*id="live-data-viewport" class="debug-data-viewport"[\s\S]*id="live-history-view"/,
    );
    expect(html).toMatch(
      /id="test-trace"[\s\S]*class="trace-controls"[\s\S]*id="test-trace-data" class="debug-data-viewport"/,
    );
    expect(css).toMatch(
      /\.debug-workspace-content\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\);[^}]*overflow:\s*hidden;/s,
    );
    expect(css).toMatch(/\.debug-data-viewport\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto;/s);
    expect(css).toMatch(/#live-data-viewport\s*\{[^}]*overflow:\s*auto;/s);
    expect(css).toMatch(
      /#live-inspector \.waveform\s*\{[^}]*max-height:\s*none;[^}]*overflow:\s*visible;/s,
    );
    expect(css).toMatch(
      /#live-inspector \.waveform\.debug-data-viewport\s*\{[^}]*overflow:\s*auto;/s,
    );
    expect(html).toMatch(
      /id="live-values-table"\s+class="waveform debug-data-viewport"\s+role="region"\s+aria-label="Current Network values"\s+tabindex="0"/,
    );
    expect(main).toContain(
      "timelineTable(['Signal', ...snapshot.networks.map(liveNetworkColumn)])",
    );
    expect(main).toContain("timelineTable(['Tick', ...model.networks.map(liveNetworkColumn)])");
    expect(html).toMatch(
      /id="waveform"\s+class="waveform debug-data-viewport"\s+role="region"\s+aria-label="Current circuit timeline"\s+tabindex="0"/,
    );
    expect(html).not.toContain('schematic-selection-config');
    expect(html).not.toContain('Simulation details');
    expect(html).not.toContain('live-circuit-details');
    expect(main).not.toContain("'#proof-description'");
    expect(main).not.toContain("'#network-colors'");
    expect(main).toContain('graphMetrics: currentDemo?.graphMetrics');
    expect(html).toContain('id="schematic-technical-details"');
    expect(html).toContain('Source &amp; technical details');
    expect(html).toContain('aria-describedby="schematic-source-reason"');
    expect(html).toContain('aria-describedby="schematic-placement-reason"');
    expect(main).toContain("appendSchematicDetail('Configuration', node.configuration, true)");
    expect(main).toContain("term.className = 'schematic-field-wide'");
    const normalizedCss = css.replace(/\s+/g, ' ');
    expect(normalizedCss).toContain('.debug-workspace-header .simulation-toolbar {');
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header \.live-view-tabs \{[^}]*height: var\(--control-height\);[^}]*padding: 0;[^}]*box-shadow: inset 0 0 0 1px var\(--control-border\);/,
    );
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header \.live-view-tabs button \{[^}]*height: var\(--control-height\);[^}]*min-height: var\(--control-height\);/,
    );
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header \.waveform-head select \{[^}]*height: var\(--control-height\);[^}]*min-height: var\(--control-height\);/,
    );
    expect(normalizedCss).toContain(
      '.debug-workspace-header .waveform-head select, .debug-workspace-header .live-view-tabs, .debug-workspace-header .live-view-tabs button, .debug-workspace-header .waveform-head label > span { height: 44px; min-height: 44px; }',
    );
    expect(normalizedCss).not.toContain(
      '@container debug-workspace (max-width: 1100px) { .debug-workspace-header { grid-template-columns: max-content minmax(0, 1fr); grid-template-rows: auto auto;',
    );
    expect(normalizedCss).toContain('@container debug-workspace (max-width: 1100px)');
    expect(normalizedCss).toContain(
      '.debug-workspace-context .inspector-tabs button { min-width: 44px;',
    );
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header \.simulation-toolbar\s*\{[^}]*flex-wrap:\s*wrap;/,
    );
    expect(normalizedCss).toContain(
      '.debug-workspace-header .simulation-toolbar { grid-column: 2; display: flex; width: 100%; min-width: 0; max-width: 100%; flex: 0 1 auto; flex-wrap: wrap; align-items: center;',
    );
    expect(normalizedCss).toContain(
      '.debug-workspace-header .simulation-transport-cell > output { align-self: center; }',
    );
    expect(normalizedCss).toContain('.debug-workspace-header .simulation-control-pair {');
    expect(css).toMatch(
      /\.timeline-table th:first-child,\s*\.timeline-table td:first-child\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0;/s,
    );
    expect(main).toContain('simulationStop.hidden = simulationStop.disabled');
    expect(main).toContain('networkOptionsPaging.hidden = page.total <= page.networks.length');
    expect(main).toContain(
      'overviewNetworkPaging.hidden = model.networkTotal <= model.networks.length',
    );
    expect(normalizedCss).toContain(
      '.debug-workspace-header .simulation-transport-controls { display: flex; flex: 0 0 auto; flex-wrap: nowrap; align-items: center;',
    );
    expect(normalizedCss).not.toContain('.dock-tabs');
  });

  test('mounts live controls in the shared header and preserves mode context', () => {
    const normalizedCss = css.replace(/\s+/g, ' ');
    const debugTabs = html.match(/<nav class="inspector-tabs"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    expect(debugTabs).toBeDefined();
    expect(debugTabs).toMatch(
      /data-debug-view="live"[\s\S]*data-debug-view="test"[\s\S]*data-debug-view="output"/,
    );
    expect(debugTabs).not.toContain('id="test-status"');
    expect(html).not.toContain('class="dock-tabs"');
    expect(html).not.toContain('id="inspector-context"');
    expect(html).toMatch(
      /class="debug-workspace-output-controls"[^>]*>[\s\S]*id="test-status"[\s\S]*id="test-stop"/,
    );
    expect(html).toContain('id="inspector-live-tab"');
    expect(html).toContain('id="inspector-test-tab"');
    expect(html).toContain('id="inspector-output-tab"');
    expect(html).toContain('id="live-values-tab"');
    expect(html).toContain('id="live-history-tab"');
    expect(html).not.toContain('T0 · paused');
    expect(main).not.toContain(' · paused');
    expect(main).not.toContain('No simulation');
    expect(main).not.toContain('Compile a circuit to inspect its Network timeline.');
    expect(
      main.includes(
        "const simulationToolbar = requiredElement<HTMLElement>('.simulation-toolbar')",
      ),
    ).toBe(true);
    expect(
      main.includes(
        'debugWorkspaceHeader.insertBefore(simulationToolbar, debugWorkspaceOutputControls)',
      ),
    ).toBe(true);
    expect(main.includes('simulationToolbar.hidden = showingOutput || inTestContext')).toBe(true);
    expect(main).toContain('debugWorkspaceOutputControls.hidden = !showingOutput');
    expect(main).toContain('outputDock.hidden = !showingOutput');
    expect(main).toContain("bindTabList(inspectorTabs, '[data-debug-view]', activateDebugView)");
    expect(main).toContain('selectedWorkbenchDockView(workbenchViewState)');
    expect(main).not.toContain("bindTabList(requiredElement<HTMLElement>('.dock-tabs')");
    expect(main).not.toContain('[data-inspector-context]');
    expect(main).not.toContain('[data-output-panel]');
    expect(main).toContain('nextEnabledTabIndex(');
    expect(
      normalizedCss.includes(
        '.debug-workspace-header { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; min-width: 0; align-items: center;',
      ),
    ).toBe(true);
    expect(normalizedCss.includes('.debug-workspace-header .simulation-toolbar {')).toBe(true);
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header #simulation-status \{[^}]*width: 56px;[^}]*white-space: normal;/,
    );
    expect(normalizedCss.includes('.debug-workspace-header .simulation-buttons')).toBe(true);
    expect(normalizedCss.includes('.debug-workspace-header .waveform-head')).toBe(true);
    const mobileCss = css.slice(css.lastIndexOf('/* Mobile workbench:')).replace(/\s+/g, ' ');
    expect(mobileCss).toContain(
      'grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 2fr) var(--debug-menu-width);',
    );
    expect(mobileCss).toContain(
      '.debug-workspace-header .waveform-head { display: grid; grid-template-columns: minmax(0, 1fr) auto;',
    );
    expect(mobileCss).toContain(
      '.debug-workspace-header .waveform-network select { width: 100%; max-width: 220px;',
    );
    expect(main).toContain('debugWorkspaceOutputControls.hidden = !showingOutput');
    expect(main).toContain('simulationToolbar.hidden = showingOutput || inTestContext');
    expect(html).not.toContain('Test snapshot ·');
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header \[hidden\]\s*\{[^}]*display:\s*none !important;/,
    );
    expect(normalizedCss).toMatch(
      /\.debug-workspace-content \[hidden\][^}]*display:\s*none !important;/,
    );
    expect(normalizedCss).toMatch(
      /#live-inspector \.waveform-card\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\);[^}]*gap:\s*0;/,
    );
    expect(normalizedCss).toMatch(
      /#test-inspector \.test-panel-header > div \{[^}]*display: flex;[^}]*align-items: center;/,
    );
    expect(normalizedCss).toMatch(
      /#test-inspector \.trace-controls \{[^}]*display: flex;[^}]*flex-wrap: wrap;/,
    );
    expect(normalizedCss).toMatch(
      /\.debug-workspace-header \.simulation-buttons label \{[^}]*display: flex;[^}]*align-items: center;/,
    );
    expect(normalizedCss).toMatch(
      /\.debug-workspace-output-controls #test-status \{[^}]*max-width: 180px;[^}]*text-overflow: ellipsis;/,
    );
  });

  test('keeps the state editor collapsed and shows a compact selection card on mobile schematic', () => {
    const mobileCss = css.slice(css.lastIndexOf('/* Mobile workbench:'));
    const stateEditor = html.match(
      /<details id="state-editor-details" class="state-editor-details">([\s\S]*?)<\/details>/,
    )?.[1];
    expect(stateEditor).toContain('id="state-editor"');
    expect(stateEditor).not.toMatch(/^\s*open(?:\s|>|$)/m);
    expect(css).toMatch(
      /\.debug-workspace\s*\{[^}]*grid-column:\s*2\s*\/\s*4;[^}]*grid-row:\s*2;/s,
    );
    expect(html).toContain('id="schematic-selection-details"');
    expect(main).toContain(
      "workbenchShell.dataset.schematicSelection = node === undefined ? 'none' : 'selected';",
    );
    expect(html).toContain('data-schematic-selection="none"');
    expect(mobileCss).toContain(
      ".workbench-shell[data-mobile-page='schematic'][data-schematic-selection='selected']",
    );
    expect(mobileCss).toContain('> .inspector-panel');
    expect(mobileCss).toMatch(
      /> \.inspector-panel\s*\{[^}]*max-height:\s*min\(34%,\s*260px\);[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/s,
    );
    expect(mobileCss).toMatch(
      /> \.inspector-panel\s*>\s*\.properties-panel\s*\{[^}]*overflow:\s*visible;/s,
    );
    expect(mobileCss).toContain('#schematic-source-jump');
    expect(mobileCss).toContain('#schematic-placement-jump');
    expect(html).toContain('aria-label="Close object properties"');
    expect(mobileCss).toContain("[data-mobile-properties-dismissed='true']");
    expect(main).toContain(
      "if (node === undefined || reason === 'explicit') mobilePropertiesDismissed = false;",
    );
    expect(main).toContain("workbenchShell.dataset.mobilePropertiesDismissed = 'true'");
  });

  test('uses the mobile workbench shell and keeps transport actions safe for historical ticks', () => {
    const mobileCss = css.slice(css.lastIndexOf('/* Mobile workbench:'));
    for (const id of [
      'simulation-reset',
      'simulation-play',
      'simulation-step',
      'simulation-run',
      'simulation-step-count',
      'simulation-latest',
      'simulation-confirmation',
      'live-history-tab',
      'test-inspector',
    ])
      expect(html).toContain(`id="${id}"`);

    expect(mobileCss).toContain(
      ".workbench-shell[data-mobile-files-open='true'] > .explorer-panel",
    );
    expect(mobileCss).toContain(
      ".workbench-shell[data-mobile-debug-open='true'] > .debug-workspace",
    );
    expect(mobileCss).toContain("body > .workbench-shell[data-mobile-debug-open='true']");
    expect(html).toMatch(
      /id="debug-workspace-content"[^>]*><\/div>\s*<div\s+id="mobile-simulation-footer"/,
    );
    expect(main).toContain('[simulationLatest, mobileTickControls]');
    expect(main).toContain('[simulationStop, mobileTickControls]');
    expect(mobileCss).toContain("#live-values-tab[aria-selected='true']");
    expect(mobileCss).toContain('min-height: 48px;');
    expect(html).toContain('aria-label="Advance simulation by one tick"');
    expect(main).toContain('void simulationTransport.run(1)');
    expect(main).toContain(
      'void simulationTransport.run(boundedInputValue(simulationStepCount, 10, 10_000))',
    );
    expect(main).toContain('void simulationTransport.editAtSelectedTick');
    expect(main).toContain("simulationLatest.addEventListener('click'");
  });

  test('lets pointer and keyboard select captured history without replacing selection on tab changes', () => {
    const rowSelection = main.slice(
      main.indexOf('function makeTimelineRowSelectable('),
      main.indexOf('function renderTimeline('),
    );
    const viewSelection = main.slice(
      main.indexOf('function selectLiveInspectorView('),
      main.indexOf("liveValuesTab.addEventListener('click'"),
    );
    expect(rowSelection).toContain('element.tabIndex = 0');
    expect(rowSelection).toContain("element.addEventListener('click', select)");
    expect(rowSelection).toContain("element.addEventListener('keydown'");
    expect(rowSelection).toContain("event.key !== 'Enter' && event.key !== ' '");
    expect(viewSelection).not.toContain('selectSimulationTick(');
    expect(main).toContain('currentLiveValuesPage = response.view.view');
    expect(main).toContain('simulationWorkerClient.selectTick(tick)');
  });
});

describe('multi-file workbench write ownership', () => {
  test('keeps legacy drafts read-only after project storage takes ownership', () => {
    expect(main).not.toContain('saveSourceDraft(');
    expect(main).not.toContain('saveTestDraft(');
  });

  test('binds every editor edit to its current path and resets the sidecar on replacement', () => {
    const sourceChange = main.slice(
      main.indexOf('function onSourceChanged('),
      main.indexOf('function onTestChanged('),
    );
    const testChange = main.slice(
      main.indexOf('function onTestChanged('),
      main.indexOf('function onSecondaryEditorChanged('),
    );
    const secondaryChange = main.slice(
      main.indexOf('function onSecondaryEditorChanged('),
      main.indexOf('function clearSecondaryEditorState('),
    );
    const replacement = main.slice(
      main.indexOf('function applyWorkbenchProjectImport('),
      main.indexOf('function openWorkbenchProjectFile('),
    );

    for (const change of [sourceChange, testChange, secondaryChange]) {
      expect(change).toContain('workbenchEditorBindingOwnsFile(');
      expect(change).toContain('editWorkbenchProjectFile(workbenchProject');
      expect(change).toContain('scheduleRender(false)');
    }
    expect(replacement).toContain('clearSecondaryEditorState()');
    expect(replacement).toContain('createWorkbenchEditorGroups(workbenchProject.activeFile)');
    expect(replacement).toContain('desktopSidecarKind = undefined');
    expect(main).toContain('refreshSecondaryEditorForCurrentPath(true)');
    expect(main).toContain('if (path === sourceEditorPath) return sourceDocument');
    expect(main).toContain('if (path === testEditorPath) return testsDocument');
    expect(main).toContain('createBoundSourceEditor(path, projectFileText(path), kind)');
    expect(main).toContain('createBoundTestEditor(path, projectFileText(path), kind)');
  });

  test('routes linked placement edits to their owner and preserves previews when files open', () => {
    const context = main.slice(
      main.indexOf('function currentPlacementEditContext()'),
      main.indexOf('function renderPlacementEditState('),
    );
    const mount = main.slice(
      main.indexOf('function mountWorkbenchProjectFile('),
      main.indexOf('function mountWorkbenchProjectState('),
    );
    const activate = main.slice(
      main.indexOf('function activateDocument('),
      main.indexOf('function activateOutput('),
    );
    const editorAdapter = main.slice(
      main.indexOf('placementEditController = createPlacementEditController('),
      main.indexOf('bindPlacementEditControls('),
    );

    expect(context).toContain('placementOwner?.fileId ?? sourceFileId(sourceEditorPath)');
    expect(context).toContain('projectSnapshot: workbenchProject.snapshot');
    expect(main).not.toContain('sourceEditorOwnsCircuitEntry');
    expect(mount).not.toContain('placementEditController?.sourceChanged();');
    expect(activate).not.toContain('placementEditController?.sourceChanged();');
    expect(editorAdapter).toContain('projectPathForFileId(context.sourceFileId)');
    expect(editorAdapter).toContain('revealWorkbenchSourceSpan(ownerSpan)');
    expect(editorAdapter).toContain('editor.replaceRanges(ranges)');
    expect(placementEdit).toContain('current.sourceFileId === captured.sourceFileId');
    expect(placementEdit).toContain('current.sourceFileId !== undo.sourceFileId');
    expect(placementEdit).toContain(
      'sameProjectSnapshot(current.projectSnapshot, captured.projectSnapshot)',
    );
  });
});

describe('selection-bound editor activation', () => {
  test('uses the application mount transition from Files, source jumps, and both tab strips', () => {
    const activateSecondary = main.slice(
      main.indexOf('function activateSecondaryWorkbenchProjectFile('),
      main.indexOf('function openWorkbenchProjectFile('),
    );
    const openPrimary = main.slice(
      main.indexOf('function openWorkbenchProjectFile('),
      main.indexOf('function openWorkbenchProjectFileBeside('),
    );
    const openBeside = main.slice(
      main.indexOf('function openWorkbenchProjectFileBeside('),
      main.indexOf('function moveWorkbenchProjectFile('),
    );
    const move = main.slice(
      main.indexOf('function moveWorkbenchProjectFile('),
      main.indexOf('function closeDesktopSidecar('),
    );
    expect(activateSecondary).toContain('selectWorkbenchEditorApplicationFile(');
    expect(activateSecondary).toContain('refreshSecondaryEditorForCurrentPath()');
    expect(activateSecondary).toContain('syncWorkbenchEditorMountDraft(mount.path, mount)');
    expect(openPrimary).toContain("activateSecondaryWorkbenchProjectFile(path, 'primary')");
    expect(openBeside).toContain("activateSecondaryWorkbenchProjectFile(path, 'secondary')");
    expect(main).toContain('openWorkbenchProjectFile(file.path)');
    expect(main).toContain('openWorkbenchProjectFileBeside(file.path)');
    expect(main).toContain("if (group === 'primary') openWorkbenchProjectFile(path)");
    expect(main).toContain('else openWorkbenchProjectFileBeside(path)');
    expect(move).toContain("desktopSidecarKind = 'editor'");
  });

  test('folds right tabs when Schematic takes the sidecar and rejects stale async editor replies', () => {
    const activate = main.slice(
      main.indexOf('function activateDocument('),
      main.indexOf('function activateOutput('),
    );
    const visibility = main.slice(
      main.indexOf('function updateWorkbenchEditorVisibilityRevision('),
      main.indexOf('function focusWorkbenchEditor('),
    );
    const responses = main.slice(
      main.indexOf('function handleWorkerMessage('),
      main.indexOf("if (event.data.kind === 'ready')"),
    );
    const schematicNavigation = main.slice(
      main.indexOf("desktopSchematicView.addEventListener('click'"),
      main.indexOf("desktopSchematicView.addEventListener('click'") + 300,
    );
    expect(activate).toContain('foldSecondaryEditorTabsIntoPrimary()');
    expect(schematicNavigation).toMatch(
      /desktopSidecarKind === 'editor'[\s\S]*activateDocument\('schematic'\);[\s\S]*return;[\s\S]*setDesktopSchematicSplit\(false\)/,
    );
    expect(visibility).toContain('visibleWorkbenchEditorIdentity(');
    expect(visibility).toContain('clearPendingProjectOperatorQueries()');
    expect(responses).toContain('sameWorkbenchEditorVisibilityIdentity(');
    expect(responses).toContain('editor === pending.editor');
    expect(responses).toContain('if (matches) {');
  });
});
