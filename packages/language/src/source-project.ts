import ts from 'typescript';

import type { Diagnostic, SourceSpan } from '@comblang/shared';
import { sourceSpan } from '@comblang/shared';

import {
  parseFile,
  type ParsedSourceFile,
  type SourceFileSnapshot,
  type SourceProjectSnapshot,
} from './parser.js';

export const sourceProjectLimits = Object.freeze({
  files: 256,
  sourceBytes: 8 * 1024 * 1024,
  edges: 2048,
});

export interface LinkedImportBinding {
  readonly importedName: string;
  readonly localName: string;
  readonly declaration: SourceSpan;
  readonly declarationKind: 'const' | 'function';
}

export interface LinkedModuleImport {
  readonly statementStart: number;
  readonly targetPath: string;
  readonly bindings: readonly LinkedImportBinding[];
}

export interface LinkedModuleExport {
  readonly statementStart: number;
  readonly exportedName: string;
  readonly localName: string;
  readonly declarationKind: 'const' | 'function';
}

export interface LinkedSourceModule {
  readonly file: ParsedSourceFile;
  readonly imports: readonly LinkedModuleImport[];
  readonly exports: readonly LinkedModuleExport[];
  readonly importedFunctions: ReadonlyMap<string, ts.FunctionDeclaration>;
}

export interface LinkedSourceModuleGraph {
  readonly entryPath: string;
  /** Dependencies precede importers; each module appears once. */
  readonly modules: readonly LinkedSourceModule[];
  readonly diagnostics: readonly Diagnostic[];
}

export interface LinkedSourceProject {
  readonly snapshot: SourceProjectSnapshot;
  readonly files: ReadonlyMap<string, ParsedSourceFile>;
  readonly circuit: LinkedSourceModuleGraph;
  readonly test?: LinkedSourceModuleGraph;
  readonly diagnostics: readonly Diagnostic[];
}

export interface SourceProjectDefinition {
  readonly declaration: SourceSpan;
  readonly label: string;
}

export interface SourceProjectNormalization {
  readonly snapshot?: SourceProjectSnapshot;
  readonly diagnostics: readonly Diagnostic[];
}

export interface SourceProjectModuleReference {
  readonly importerPath: string;
  readonly kind:
    | 'import'
    | 're-export'
    | 'import-equals'
    | 'import-type'
    | 'dynamic-import'
    | 'require'
    | 'import-meta';
  readonly specifier?: string;
  readonly targetPath?: string;
  readonly safelyRewritable: boolean;
  /** Source offsets covering only the quoted module specifier contents. */
  readonly specifierStart?: number;
  readonly specifierEnd?: number;
}

function error(message: string, span?: SourceSpan): Diagnostic {
  return { code: 'CL2000', severity: 'error', message, ...(span === undefined ? {} : { span }) };
}

function canonicalRelativePath(path: string): string | undefined {
  if (
    path.length === 0 ||
    path.includes('\\') ||
    path.includes('\0') ||
    /[\r\n\u2028\u2029]/.test(path) ||
    path.startsWith('/') ||
    /^[A-Za-z]:/.test(path) ||
    /^[A-Za-z][A-Za-z\d+.-]*:/.test(path)
  ) {
    return undefined;
  }
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return undefined;
      parts.pop();
      continue;
    }
    if (part.includes(':')) return undefined;
    parts.push(part);
  }
  if (parts.length === 0) return undefined;
  const canonical = parts.join('/');
  return canonical.endsWith('.ts') ? canonical : undefined;
}

function sourceByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** Validates and canonicalizes a data-only project snapshot before parsing. */
export function normalizeSourceProjectSnapshot(input: unknown): SourceProjectNormalization {
  const diagnostics: Diagnostic[] = [];
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { diagnostics: [error('A project snapshot must be an object.')] };
  }
  const value = input as Record<string, unknown>;
  if (!Array.isArray(value.files) || typeof value.circuitEntry !== 'string') {
    return { diagnostics: [error('A project snapshot requires files and a circuitEntry path.')] };
  }
  if (value.testEntry !== undefined && typeof value.testEntry !== 'string') {
    return { diagnostics: [error('testEntry must be a project-relative TypeScript path.')] };
  }
  if (value.files.length === 0 || value.files.length > sourceProjectLimits.files) {
    return {
      diagnostics: [
        error(`A project must contain between 1 and ${sourceProjectLimits.files} files.`),
      ],
    };
  }

  const files: SourceFileSnapshot[] = [];
  const exactPaths = new Set<string>();
  const foldedPaths = new Set<string>();
  let totalBytes = 0;
  for (let index = 0; index < value.files.length; index += 1) {
    const candidate = value.files[index];
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      Array.isArray(candidate) ||
      typeof (candidate as Record<string, unknown>).path !== 'string' ||
      typeof (candidate as Record<string, unknown>).text !== 'string'
    ) {
      diagnostics.push(error(`files[${index}] must contain string path and text fields.`));
      continue;
    }
    const raw = candidate as SourceFileSnapshot;
    const path = canonicalRelativePath(raw.path);
    if (path === undefined) {
      diagnostics.push(
        error(
          `Invalid project path ${JSON.stringify(raw.path)}; use a contained, forward-slash .ts path.`,
        ),
      );
      continue;
    }
    const folded = path.toLocaleLowerCase('en-US');
    if (exactPaths.has(path)) {
      diagnostics.push(error(`Duplicate project path after normalization: ${path}.`));
      continue;
    }
    if (foldedPaths.has(folded)) {
      diagnostics.push(error(`Project paths collide under case folding: ${path}.`));
      continue;
    }
    exactPaths.add(path);
    foldedPaths.add(folded);
    totalBytes += sourceByteLength(raw.text);
    if (totalBytes > sourceProjectLimits.sourceBytes) {
      diagnostics.push(
        error(`Project source exceeds the ${sourceProjectLimits.sourceBytes}-byte limit.`),
      );
      break;
    }
    files.push(Object.freeze({ path, text: raw.text }));
  }

  const circuitEntry = canonicalRelativePath(value.circuitEntry);
  const testEntry =
    value.testEntry === undefined ? undefined : canonicalRelativePath(value.testEntry as string);
  if (circuitEntry === undefined)
    diagnostics.push(error('circuitEntry is not a valid project path.'));
  if (value.testEntry !== undefined && testEntry === undefined) {
    diagnostics.push(error('testEntry is not a valid project path.'));
  }
  if (circuitEntry !== undefined && testEntry === circuitEntry) {
    diagnostics.push(error('Circuit and test entrypoints must be different files.'));
  }
  const known = new Set(files.map(({ path }) => path));
  if (circuitEntry !== undefined && !known.has(circuitEntry)) {
    diagnostics.push(error(`Circuit entrypoint ${circuitEntry} is absent from files.`));
  }
  if (testEntry !== undefined && !known.has(testEntry)) {
    diagnostics.push(error(`Test entrypoint ${testEntry} is absent from files.`));
  }
  if (diagnostics.length > 0 || circuitEntry === undefined) {
    return { diagnostics: Object.freeze(diagnostics) };
  }
  return {
    snapshot: Object.freeze({
      files: Object.freeze(files),
      circuitEntry,
      ...(testEntry === undefined ? {} : { testEntry }),
    }),
    diagnostics: Object.freeze([]),
  };
}

interface ExportDeclaration {
  readonly exportedName: string;
  readonly localName: string;
  readonly declaration: ts.FunctionDeclaration | ts.VariableDeclaration;
  readonly declarationKind: 'const' | 'function';
  readonly statementStart: number;
}

export interface SourceProjectExportCompletion {
  readonly label: string;
  readonly declarationKind: 'const' | 'function';
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) === true
  );
}

function exportedDeclarations(
  file: ParsedSourceFile,
  diagnostics: Diagnostic[],
): Map<string, ExportDeclaration> {
  const topLevel = new Map<string, ts.FunctionDeclaration | ts.VariableDeclaration>();
  for (const statement of file.ast.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      topLevel.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) topLevel.set(declaration.name.text, declaration);
      }
    }
  }

  const result = new Map<string, ExportDeclaration>();
  const add = (
    exportedName: string,
    localName: string,
    declaration: ts.FunctionDeclaration | ts.VariableDeclaration | undefined,
    statement: ts.Statement,
  ): void => {
    const isFunction = declaration !== undefined && ts.isFunctionDeclaration(declaration);
    const isConst =
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      ts.isVariableDeclarationList(declaration.parent) &&
      (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
    if (declaration === undefined || (!isFunction && !isConst)) {
      diagnostics.push(
        error(
          `Export ${JSON.stringify(exportedName)} must refer to a top-level function or const.`,
          sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
        ),
      );
      return;
    }
    if (result.has(exportedName)) {
      diagnostics.push(
        error(
          `Duplicate exported name ${JSON.stringify(exportedName)}.`,
          sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
        ),
      );
      return;
    }
    result.set(exportedName, {
      exportedName,
      localName,
      declaration,
      declarationKind: isFunction ? 'function' : 'const',
      statementStart: statement.getStart(file.ast),
    });
  };

  for (const statement of file.ast.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (
        statement.moduleSpecifier !== undefined ||
        statement.isTypeOnly ||
        statement.exportClause === undefined ||
        !ts.isNamedExports(statement.exportClause)
      ) {
        diagnostics.push(
          error(
            'Re-exports, export-star, and type-only exports are not supported.',
            sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
          ),
        );
        continue;
      }
      for (const element of statement.exportClause.elements) {
        if (element.isTypeOnly) {
          diagnostics.push(
            error(
              'Type-only module syntax is not supported.',
              sourceSpan(file.id, element.getStart(file.ast), element.getEnd()),
            ),
          );
          continue;
        }
        const localName = element.propertyName?.text ?? element.name.text;
        add(element.name.text, localName, topLevel.get(localName), statement);
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      diagnostics.push(
        error(
          'Default exports are not supported in local project modules.',
          sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
        ),
      );
      continue;
    }
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue;
    if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
      diagnostics.push(
        error(
          'Default exports are not supported in local project modules.',
          sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
        ),
      );
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      add(statement.name.text, statement.name.text, statement, statement);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) {
          diagnostics.push(
            error(
              'Exported variables must have a single identifier binding.',
              sourceSpan(file.id, declaration.getStart(file.ast), declaration.getEnd()),
            ),
          );
          continue;
        }
        add(declaration.name.text, declaration.name.text, declaration, statement);
      }
      continue;
    }
    diagnostics.push(
      error(
        'Only function and const value exports are supported.',
        sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
      ),
    );
  }
  return result;
}

/** Returns only named exports accepted by the local project linker. */
export function sourceProjectExportCompletions(
  file: ParsedSourceFile,
): readonly SourceProjectExportCompletion[] {
  return Object.freeze(
    [...exportedDeclarations(file, []).values()].map(({ exportedName, declarationKind }) => ({
      label: exportedName,
      declarationKind,
    })),
  );
}

/** Resolves a supported relative import using the same path rules as the project linker. */
export function resolveSourceProjectImportTarget(
  importerPath: string,
  specifier: string,
): string | undefined {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined;
  if (specifier.includes('\\') || specifier.includes('?') || specifier.includes('#'))
    return undefined;
  const base = importerPath.split('/').slice(0, -1);
  const target = canonicalRelativePath([...base, specifier].join('/'));
  return target;
}

/** Finds module references in every file, including currently unreachable helpers. */
export function sourceProjectModuleReferences(
  input: unknown,
): readonly SourceProjectModuleReference[] | undefined {
  const normalized = normalizeSourceProjectSnapshot(input);
  if (normalized.snapshot === undefined) return undefined;
  const references: SourceProjectModuleReference[] = [];
  for (const snapshot of normalized.snapshot.files) {
    const file = parseFile(snapshot);
    const add = (
      kind: SourceProjectModuleReference['kind'],
      literal: ts.StringLiteralLike | undefined,
      safelyRewritable = false,
    ): void => {
      const specifier = literal?.text;
      const targetPath =
        specifier === undefined
          ? undefined
          : resolveSourceProjectImportTarget(snapshot.path, specifier);
      references.push({
        importerPath: snapshot.path,
        kind,
        ...(specifier === undefined ? {} : { specifier }),
        ...(targetPath === undefined ? {} : { targetPath }),
        safelyRewritable: safelyRewritable && literal !== undefined,
        ...(literal === undefined
          ? {}
          : {
              specifierStart: literal.getStart(file.ast) + 1,
              specifierEnd: literal.getEnd() - 1,
            }),
      });
    };

    for (const statement of file.ast.statements) {
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        const supported =
          clause !== undefined &&
          !clause.isTypeOnly &&
          clause.name === undefined &&
          clause.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.every((element) => !element.isTypeOnly) &&
          statement.attributes === undefined &&
          ts.isStringLiteral(statement.moduleSpecifier);
        add(
          'import',
          ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier : undefined,
          supported,
        );
      } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined) {
        add(
          're-export',
          ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier : undefined,
        );
      } else if (
        ts.isImportEqualsDeclaration(statement) &&
        ts.isExternalModuleReference(statement.moduleReference)
      ) {
        const expression = statement.moduleReference.expression;
        add(
          'import-equals',
          expression !== undefined && ts.isStringLiteral(expression) ? expression : undefined,
        );
      }
    }

    const inspect = (node: ts.Node): void => {
      if (ts.isImportTypeNode(node)) {
        const argument = node.argument;
        const literal =
          ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)
            ? argument.literal
            : undefined;
        add('import-type', literal);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        const argument = node.arguments[0];
        add(
          'dynamic-import',
          argument !== undefined && ts.isStringLiteralLike(argument) ? argument : undefined,
        );
      } else if (
        ts.isCallExpression(node) &&
        ((ts.isIdentifier(node.expression) && node.expression.text === 'require') ||
          (ts.isPropertyAccessExpression(node.expression) &&
            ((ts.isIdentifier(node.expression.expression) &&
              node.expression.expression.text === 'require' &&
              node.expression.name.text === 'resolve') ||
              (ts.isIdentifier(node.expression.expression) &&
                node.expression.expression.text === 'module' &&
                node.expression.name.text === 'require'))))
      ) {
        const argument = node.arguments[0];
        add(
          'require',
          argument !== undefined && ts.isStringLiteralLike(argument) ? argument : undefined,
        );
      } else if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
        add('import-meta', undefined);
      }
      node.forEachChild(inspect);
    };
    inspect(file.ast);
  }
  return Object.freeze(references);
}

interface MutableModule extends LinkedSourceModule {
  readonly exportsByName: ReadonlyMap<string, ExportDeclaration>;
}

function linkGraph(
  files: ReadonlyMap<string, ParsedSourceFile>,
  entryPath: string,
  otherEntry: string | undefined,
): LinkedSourceModuleGraph {
  const diagnostics: Diagnostic[] = [];
  const ordered: LinkedSourceModule[] = [];
  const visited = new Set<string>();
  const visiting: string[] = [];
  const moduleCache = new Map<string, MutableModule>();
  let edgeCount = 0;

  const getModule = (path: string): MutableModule => {
    const cached = moduleCache.get(path);
    if (cached !== undefined) return cached;
    const file = files.get(path)!;
    const localDiagnostics: Diagnostic[] = [...file.diagnostics];
    const exportsByName = exportedDeclarations(file, localDiagnostics);
    diagnostics.push(...localDiagnostics);
    const importedFunctions = new Map<string, ts.FunctionDeclaration>();
    const imports: LinkedModuleImport[] = [];
    const importsByLocalName = new Set<string>();
    const topLevelNames = new Set<string>();
    for (const statement of file.ast.statements) {
      if (
        (ts.isFunctionDeclaration(statement) ||
          ts.isClassDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) &&
        statement.name !== undefined
      ) {
        topLevelNames.add(statement.name.text);
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) topLevelNames.add(declaration.name.text);
        }
      }
    }
    const importsAndExports: MutableModule = {
      file,
      imports,
      exports: [...exportsByName.values()].map(
        ({ statementStart, exportedName, localName, declarationKind }) => ({
          statementStart,
          exportedName,
          localName,
          declarationKind,
        }),
      ),
      importedFunctions,
      exportsByName,
    };
    moduleCache.set(path, importsAndExports);

    for (const statement of file.ast.statements) {
      if (ts.isImportEqualsDeclaration(statement)) {
        diagnostics.push(
          error(
            'Import-equals syntax is not supported in local project modules.',
            sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd()),
          ),
        );
        continue;
      }
      if (!ts.isImportDeclaration(statement)) continue;
      const span = sourceSpan(file.id, statement.getStart(file.ast), statement.getEnd());
      const clause = statement.importClause;
      const source = statement.moduleSpecifier;
      if (
        clause === undefined ||
        clause.isTypeOnly ||
        clause.name !== undefined ||
        clause.namedBindings === undefined ||
        !ts.isNamedImports(clause.namedBindings) ||
        !ts.isStringLiteral(source) ||
        statement.attributes !== undefined
      ) {
        diagnostics.push(
          error(
            'Use named value imports from a relative TypeScript module; default, namespace, side-effect, type-only, and attributed imports are unsupported.',
            span,
          ),
        );
        continue;
      }
      const targetPath = resolveSourceProjectImportTarget(path, source.text);
      if (targetPath === undefined) {
        diagnostics.push(
          error(
            `Import ${JSON.stringify(source.text)} must be a contained relative path with an explicit .ts extension.`,
            sourceSpan(file.id, source.getStart(file.ast), source.getEnd()),
          ),
        );
        continue;
      }
      if (++edgeCount > sourceProjectLimits.edges) {
        diagnostics.push(
          error(`Project import graph exceeds the ${sourceProjectLimits.edges}-edge limit.`, span),
        );
        break;
      }
      if (targetPath === otherEntry) {
        diagnostics.push(
          error(`A project module cannot import the opposite entrypoint ${targetPath}.`, span),
        );
        continue;
      }
      const target = files.get(targetPath);
      if (target === undefined) {
        diagnostics.push(
          error(`Imported project file ${targetPath} does not exist with exact case.`, span),
        );
        continue;
      }
      const bindings: LinkedImportBinding[] = [];
      for (const element of clause.namedBindings.elements) {
        if (element.isTypeOnly) {
          diagnostics.push(
            error(
              'Type-only module syntax is not supported.',
              sourceSpan(file.id, element.getStart(file.ast), element.getEnd()),
            ),
          );
          continue;
        }
        const localName = element.name.text;
        if (topLevelNames.has(localName)) {
          diagnostics.push(
            error(
              `Imported binding ${JSON.stringify(localName)} conflicts with a local top-level declaration.`,
              sourceSpan(file.id, element.getStart(file.ast), element.getEnd()),
            ),
          );
          continue;
        }
        if (importsByLocalName.has(localName)) {
          diagnostics.push(
            error(
              `Duplicate imported binding ${JSON.stringify(localName)}.`,
              sourceSpan(file.id, element.getStart(file.ast), element.getEnd()),
            ),
          );
          continue;
        }
        importsByLocalName.add(localName);
        const dependency = getModule(targetPath);
        const exported = dependency.exportsByName.get(
          element.propertyName?.text ?? element.name.text,
        );
        if (exported === undefined) {
          diagnostics.push(
            error(
              `${targetPath} does not export ${JSON.stringify(element.propertyName?.text ?? element.name.text)}.`,
              sourceSpan(file.id, element.getStart(file.ast), element.getEnd()),
            ),
          );
          continue;
        }
        bindings.push({
          importedName: exported.exportedName,
          localName,
          declaration: sourceSpan(
            dependency.file.id,
            exported.declaration.name?.getStart(dependency.file.ast) ??
              exported.declaration.getStart(dependency.file.ast),
            exported.declaration.name?.getEnd() ?? exported.declaration.getEnd(),
          ),
          declarationKind: exported.declarationKind,
        });
        if (ts.isFunctionDeclaration(exported.declaration))
          importedFunctions.set(localName, exported.declaration);
      }
      imports.push({ statementStart: statement.getStart(file.ast), targetPath, bindings });
    }
    const inspectDynamicModules = (node: ts.Node): void => {
      if (
        (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) ||
        (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword)
      ) {
        diagnostics.push(
          error(
            'Dynamic import and import.meta are not supported in local project modules.',
            sourceSpan(file.id, node.getStart(file.ast), node.getEnd()),
          ),
        );
      }
      node.forEachChild(inspectDynamicModules);
    };
    inspectDynamicModules(file.ast);
    return importsAndExports;
  };

  const visit = (path: string, importSpan?: SourceSpan): void => {
    if (visiting.includes(path)) {
      const cycle = [...visiting.slice(visiting.indexOf(path)), path].join(' -> ');
      diagnostics.push(error(`Circular local module dependency: ${cycle}.`, importSpan));
      return;
    }
    if (visited.has(path)) return;
    const file = files.get(path);
    if (file === undefined) return;
    visiting.push(path);
    const linked = getModule(path);
    for (const dependency of linked.imports) {
      const node = file.ast.statements.find(
        (statement): statement is ts.ImportDeclaration =>
          ts.isImportDeclaration(statement) &&
          statement.getStart(file.ast) === dependency.statementStart,
      );
      visit(
        dependency.targetPath,
        node === undefined
          ? undefined
          : sourceSpan(file.id, node.getStart(file.ast), node.getEnd()),
      );
    }
    visiting.pop();
    visited.add(path);
    ordered.push(linked);
  };

  visit(entryPath);
  const unique = new Map<string, Diagnostic>();
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.code}:${diagnostic.message}:${diagnostic.span?.fileId ?? ''}:${diagnostic.span?.start ?? ''}:${diagnostic.span?.end ?? ''}`;
    unique.set(key, diagnostic);
  }
  return {
    entryPath,
    modules: Object.freeze(ordered),
    diagnostics: Object.freeze([...unique.values()]),
  };
}

/** Parses and links the selected entry graphs; unreachable files are not diagnosed or executed. */
export function linkSourceProject(input: unknown): LinkedSourceProject | undefined {
  const normalized = normalizeSourceProjectSnapshot(input);
  if (normalized.snapshot === undefined) return undefined;
  const files = new Map<string, ParsedSourceFile>();
  for (const file of normalized.snapshot.files) files.set(file.path, parseFile(file));
  const circuit = linkGraph(files, normalized.snapshot.circuitEntry, normalized.snapshot.testEntry);
  const test =
    normalized.snapshot.testEntry === undefined
      ? undefined
      : linkGraph(files, normalized.snapshot.testEntry, normalized.snapshot.circuitEntry);
  const diagnostics = [...circuit.diagnostics, ...(test?.diagnostics ?? [])];
  const unique = new Map<string, Diagnostic>();
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.code}:${diagnostic.message}:${diagnostic.span?.fileId ?? ''}:${diagnostic.span?.start ?? ''}:${diagnostic.span?.end ?? ''}`;
    unique.set(key, diagnostic);
  }
  return {
    snapshot: normalized.snapshot,
    files,
    circuit,
    ...(test === undefined ? {} : { test }),
    diagnostics: Object.freeze([...unique.values()]),
  };
}

function normalizedProjectPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function identifierAtOffset(source: ts.SourceFile, offset: number): ts.Identifier | undefined {
  const visit = (node: ts.Node): ts.Identifier | undefined => {
    const start = node.getStart(source);
    const end = node.getEnd();
    if (offset < start || offset > end) return undefined;
    if (ts.isIdentifier(node)) return node;
    let match: ts.Identifier | undefined;
    node.forEachChild((child) => {
      if (match !== undefined || offset < child.getFullStart() || offset > child.getEnd()) return;
      match = visit(child);
    });
    return match;
  };
  return visit(source);
}

function linkedImportForSpecifier(
  module: LinkedSourceModule,
  specifier: ts.ImportSpecifier,
): LinkedImportBinding | undefined {
  const namedImports = specifier.parent;
  if (!ts.isNamedImports(namedImports)) return undefined;
  const clause = namedImports.parent;
  if (!ts.isImportClause(clause)) return undefined;
  const declaration = clause.parent;
  if (!ts.isImportDeclaration(declaration)) return undefined;
  const linkedImport = module.imports.find(
    (candidate) => candidate.statementStart === declaration.getStart(module.file.ast),
  );
  if (linkedImport === undefined) return undefined;
  const importedName = specifier.propertyName?.text ?? specifier.name.text;
  const matches = linkedImport.bindings.filter(
    (binding) => binding.localName === specifier.name.text && binding.importedName === importedName,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function uniqueImportedDeclaration(
  project: LinkedSourceProject,
  checker: ts.TypeChecker,
  alias: ts.Symbol,
): SourceSpan | undefined {
  let target: ts.Symbol;
  try {
    target = checker.getAliasedSymbol(alias);
  } catch {
    return undefined;
  }
  const declarations = target.declarations ?? [];
  if (declarations.length !== 1) return undefined;
  const declaration = declarations[0]!;
  const file = [...project.files.values()].find(
    (candidate) => candidate.ast === declaration.getSourceFile(),
  );
  const name = (declaration as ts.NamedDeclaration).name;
  if (file === undefined || name === undefined || !ts.isIdentifier(name)) return undefined;
  return sourceSpan(file.id, name.getStart(file.ast), name.getEnd());
}

function sourceProjectTypeChecker(project: LinkedSourceProject): ts.TypeChecker {
  const files = new Map(project.files);
  const fileAt = (name: string): ParsedSourceFile | undefined =>
    files.get(normalizedProjectPath(name));
  const options: ts.CompilerOptions = {
    allowImportingTsExtensions: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    noLib: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.Latest,
    types: [],
  };
  const host: ts.CompilerHost = {
    getSourceFile(fileName) {
      return fileAt(fileName)?.ast;
    },
    getDefaultLibFileName: () => '',
    writeFile: () => undefined,
    getCurrentDirectory: () => '',
    getDirectories: () => [],
    fileExists: (fileName) => fileAt(fileName) !== undefined,
    readFile: (fileName) => fileAt(fileName)?.text,
    getCanonicalFileName: normalizedProjectPath,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    resolveModuleNames(moduleNames, containingFile) {
      const importer = normalizedProjectPath(containingFile);
      return moduleNames.map((specifier) => {
        const target = resolveSourceProjectImportTarget(importer, specifier);
        return target !== undefined && files.has(target)
          ? { resolvedFileName: target, extension: ts.Extension.Ts }
          : undefined;
      });
    },
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return program.getTypeChecker();
}

/** Resolves an import or reference only when the linked project proves one declaration. */
export function createSourceProjectDefinitionResolver(
  input: unknown,
): ((filePath: string, offset: number) => SourceProjectDefinition | undefined) | undefined {
  const project = linkSourceProject(input);
  if (project === undefined) return undefined;
  let checker: ts.TypeChecker;
  try {
    checker = sourceProjectTypeChecker(project);
  } catch {
    return undefined;
  }
  return (filePath, offset) =>
    sourceProjectDefinitionInLinkedProject(project, checker, filePath, offset);
}

function sourceProjectDefinitionInLinkedProject(
  project: LinkedSourceProject,
  checker: ts.TypeChecker,
  filePath: string,
  offset: number,
): SourceProjectDefinition | undefined {
  if (!Number.isSafeInteger(offset) || offset < 0) return undefined;
  const path = normalizedProjectPath(filePath);
  if (path !== filePath) return undefined;
  const file = project.files.get(path);
  if (file === undefined || offset > file.text.length) return undefined;
  const identifier = identifierAtOffset(file.ast, offset);
  if (identifier === undefined) return undefined;

  let specifier: ts.ImportSpecifier | undefined;
  if (ts.isImportSpecifier(identifier.parent)) {
    const candidate = identifier.parent;
    if (candidate.name === identifier || candidate.propertyName === identifier)
      specifier = candidate;
  }
  if (specifier === undefined) {
    const symbol = checker.getSymbolAtLocation(identifier);
    if (symbol === undefined || (symbol.flags & ts.SymbolFlags.Alias) === 0) return undefined;
    const declarations = symbol.declarations ?? [];
    if (declarations.length !== 1 || !ts.isImportSpecifier(declarations[0]!)) return undefined;
    specifier = declarations[0];
  }

  const alias = checker.getSymbolAtLocation(specifier.name);
  if (
    alias === undefined ||
    (alias.flags & ts.SymbolFlags.Alias) === 0 ||
    alias.declarations?.length !== 1 ||
    alias.declarations[0] !== specifier
  ) {
    return undefined;
  }
  const targetSpan = uniqueImportedDeclaration(project, checker, alias);
  if (targetSpan === undefined) return undefined;

  const candidates = new Map<string, SourceProjectDefinition>();
  for (const graph of [project.circuit, project.test]) {
    if (graph === undefined) continue;
    const module = graph.modules.find((candidate) => candidate.file.path === path);
    if (module === undefined) continue;
    const binding = linkedImportForSpecifier(module, specifier);
    if (binding === undefined) continue;
    const importStart = specifier.getStart(file.ast);
    const importEnd = specifier.getEnd();
    const hasImportDiagnostic = graph.diagnostics.some(
      (diagnostic) =>
        diagnostic.span?.fileId === file.id &&
        diagnostic.span.start <= importEnd &&
        diagnostic.span.end >= importStart,
    );
    const declarationFile = [...project.files.values()].find(
      (candidate) => candidate.id === binding.declaration.fileId,
    );
    const hasAmbiguousExport = graph.diagnostics.some(
      (diagnostic) =>
        diagnostic.span?.fileId === binding.declaration.fileId &&
        diagnostic.message === `Duplicate exported name ${JSON.stringify(binding.importedName)}.`,
    );
    if (
      hasImportDiagnostic ||
      hasAmbiguousExport ||
      binding.declaration.fileId !== targetSpan.fileId ||
      binding.declaration.start !== targetSpan.start ||
      binding.declaration.end !== targetSpan.end ||
      declarationFile === undefined ||
      binding.declaration.start < 0 ||
      binding.declaration.end <= binding.declaration.start ||
      binding.declaration.end > declarationFile.text.length
    ) {
      continue;
    }
    const definition = {
      declaration: binding.declaration,
      label: declarationFile.text.slice(binding.declaration.start, binding.declaration.end),
    };
    const key = `${binding.declaration.fileId}:${binding.declaration.start}:${binding.declaration.end}`;
    candidates.set(key, definition);
  }
  return candidates.size === 1 ? [...candidates.values()][0] : undefined;
}

/** Resolves an import or reference only when the linked project proves one declaration. */
export function sourceProjectDefinitionAt(
  input: unknown,
  filePath: string,
  offset: number,
): SourceProjectDefinition | undefined {
  if (!Number.isSafeInteger(offset) || offset < 0 || normalizedProjectPath(filePath) !== filePath) {
    return undefined;
  }
  return createSourceProjectDefinitionResolver(input)?.(filePath, offset);
}
