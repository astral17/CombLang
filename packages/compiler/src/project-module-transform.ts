import ts from 'typescript';

import { sourceSpan, type SourceSpan } from '@comblang/shared';
import type { LinkedSourceModule, ParsedSourceFile } from '@comblang/language';

export interface ProjectModuleJavaScript {
  readonly path: string;
  readonly fileId: ParsedSourceFile['id'];
  readonly code: string;
  readonly importsParameter: string;
  readonly exportsParameter: string;
  readonly dependencies: readonly string[];
  readonly mapGeneratedPosition: (line: number, column: number) => SourceSpan | undefined;
}

interface SourceMapSegment {
  readonly generatedColumn: number;
  readonly originalLine?: number;
  readonly originalColumn?: number;
}

const base64Digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeVlqSegment(segment: string): number[] {
  const values: number[] = [];
  let value = 0;
  let shift = 0;
  for (const character of segment) {
    const digit = base64Digits.indexOf(character);
    if (digit < 0) throw new TypeError('Invalid Base64 VLQ source map segment.');
    value += (digit & 31) * 2 ** shift;
    if ((digit & 32) !== 0) {
      shift += 5;
      continue;
    }
    const negative = (value & 1) !== 0;
    values.push((negative ? -1 : 1) * Math.floor(value / 2));
    value = 0;
    shift = 0;
  }
  if (shift !== 0) throw new TypeError('Incomplete Base64 VLQ source map segment.');
  return values;
}

function decodeSourceMapMappings(
  mappings: string,
): ReadonlyMap<number, readonly SourceMapSegment[]> {
  const byLine = new Map<number, SourceMapSegment[]>();
  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;
  const lines = mappings.split(';');
  for (let generatedLine = 0; generatedLine < lines.length; generatedLine += 1) {
    let generatedColumn = 0;
    const line = lines[generatedLine]!;
    if (line.length === 0) continue;
    for (const encoded of line.split(',')) {
      const values = decodeVlqSegment(encoded);
      if (values.length === 0) continue;
      generatedColumn += values[0]!;
      const segments = byLine.get(generatedLine) ?? [];
      if (values.length < 4) {
        segments.push({ generatedColumn });
        byLine.set(generatedLine, segments);
        continue;
      }
      sourceIndex += values[1]!;
      originalLine += values[2]!;
      originalColumn += values[3]!;
      segments.push(
        sourceIndex === 0 ? { generatedColumn, originalLine, originalColumn } : { generatedColumn },
      );
      byLine.set(generatedLine, segments);
    }
  }
  return byLine;
}

export interface ProjectModuleSyntaxTransform {
  readonly transformer: ts.TransformerFactory<ts.SourceFile>;
  readonly importsParameter: string;
  readonly exportsParameter: string;
}

export interface ProjectModuleSyntaxTransformOptions {
  readonly wrapExportedValue?: (factory: ts.NodeFactory, localName: string) => ts.Expression;
}

function uniqueIdentifier(file: ParsedSourceFile, base: string): string {
  const identifiers = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.add(node.text);
    node.forEachChild(collect);
  };
  collect(file.ast);
  if (!identifiers.has(base)) return base;
  for (let index = 1; ; index += 1) {
    const candidate = `${base}_${index}`;
    if (!identifiers.has(candidate)) return candidate;
  }
}

/** Replaces only linker-approved top-level import/export syntax with private module bindings. */
export function createProjectModuleSyntaxTransform(
  file: ParsedSourceFile,
  module: LinkedSourceModule,
  options: ProjectModuleSyntaxTransformOptions = {},
): ProjectModuleSyntaxTransform {
  const importsParameter = uniqueIdentifier(file, '__comblang_imports');
  const exportsParameter = uniqueIdentifier(file, '__comblang_exports');
  const importByStart = new Map(module.imports.map((item) => [item.statementStart, item]));
  const exportsByStart = new Map<number, typeof module.exports>();
  for (const item of module.exports) {
    exportsByStart.set(item.statementStart, [
      ...(exportsByStart.get(item.statementStart) ?? []),
      item,
    ]);
  }

  const transformer: ts.TransformerFactory<ts.SourceFile> = (context) => {
    const { factory } = context;
    const property = (target: ts.Expression, name: string): ts.Expression =>
      factory.createElementAccessExpression(target, factory.createStringLiteral(name));
    const exportAssignment = (localName: string, exportedName: string): ts.Statement =>
      factory.createExpressionStatement(
        factory.createAssignment(
          property(factory.createIdentifier(exportsParameter), exportedName),
          options.wrapExportedValue?.(factory, localName) ?? factory.createIdentifier(localName),
        ),
      );
    const imports = (item: LinkedSourceModule['imports'][number]): ts.Statement[] =>
      item.bindings.map((binding) =>
        factory.createVariableStatement(
          undefined,
          factory.createVariableDeclarationList(
            [
              factory.createVariableDeclaration(
                factory.createIdentifier(binding.localName),
                undefined,
                undefined,
                property(
                  property(factory.createIdentifier(importsParameter), item.targetPath),
                  binding.importedName,
                ),
              ),
            ],
            ts.NodeFlags.Const,
          ),
        ),
      );
    const withoutExportModifier = (node: ts.Statement): ts.Statement => {
      const modifiers = ts.canHaveModifiers(node)
        ? (ts.getModifiers(node) ?? []).filter(
            ({ kind }) =>
              kind !== ts.SyntaxKind.ExportKeyword && kind !== ts.SyntaxKind.DefaultKeyword,
          )
        : undefined;
      if (ts.isVariableStatement(node)) {
        return factory.updateVariableStatement(node, modifiers, node.declarationList);
      }
      if (ts.isFunctionDeclaration(node)) {
        return factory.updateFunctionDeclaration(
          node,
          modifiers,
          node.asteriskToken,
          node.name,
          node.typeParameters,
          node.parameters,
          node.type,
          node.body,
        );
      }
      return node;
    };

    return (source) => {
      const prologue: ts.Statement[] = [];
      const body: ts.Statement[] = [];
      const epilogue: ts.Statement[] = [];
      for (const statement of source.statements) {
        const start = statement.getStart(file.ast);
        if (ts.isImportDeclaration(statement)) {
          const linkedImport = importByStart.get(start);
          if (linkedImport !== undefined) prologue.push(...imports(linkedImport));
          continue;
        }
        if (ts.isExportDeclaration(statement)) {
          for (const exported of exportsByStart.get(start) ?? []) {
            epilogue.push(exportAssignment(exported.localName, exported.exportedName));
          }
          continue;
        }
        const linkedExports = exportsByStart.get(start) ?? [];
        body.push(hasExportModifier(statement) ? withoutExportModifier(statement) : statement);
        for (const exported of linkedExports) {
          epilogue.push(exportAssignment(exported.localName, exported.exportedName));
        }
      }
      return factory.updateSourceFile(source, [...prologue, ...body, ...epilogue]);
    };
  };

  return { transformer, importsParameter, exportsParameter };
}

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) === true
  );
}

/** Erases TypeScript in a test-side graph without applying circuit DSL transforms. */
export function transformProjectTestModule(
  file: ParsedSourceFile,
  module: LinkedSourceModule,
): ProjectModuleJavaScript {
  const syntax = createProjectModuleSyntaxTransform(file, module);
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    sourceMap: true,
  };
  const emitted = ts.transpileModule(file.text, {
    fileName: file.path,
    compilerOptions,
    transformers: { before: [syntax.transformer] },
  });
  if (emitted.sourceMapText === undefined) {
    throw new Error(`TypeScript did not emit a source map for project test module ${file.path}.`);
  }
  const sourceMap = JSON.parse(emitted.sourceMapText) as { readonly mappings?: unknown };
  if (typeof sourceMap.mappings !== 'string') {
    throw new TypeError(
      `TypeScript emitted an invalid source map for project test module ${file.path}.`,
    );
  }
  const mappings = decodeSourceMapMappings(sourceMap.mappings);
  const mapGeneratedPosition = (line: number, column: number): SourceSpan | undefined => {
    if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1)
      return undefined;
    const segments = mappings.get(line - 1);
    if (segments === undefined) return undefined;
    const generatedColumn = column - 1;
    let mapped: SourceMapSegment | undefined;
    for (const segment of segments) {
      if (segment.generatedColumn > generatedColumn) break;
      mapped = segment;
    }
    if (mapped?.originalLine === undefined || mapped.originalColumn === undefined) return undefined;
    let start: number;
    try {
      start = file.ast.getPositionOfLineAndCharacter(mapped.originalLine, mapped.originalColumn);
    } catch {
      return undefined;
    }
    const lineStart = file.ast.getPositionOfLineAndCharacter(mapped.originalLine, 0);
    const lineEnd = file.ast.getLineEndOfPosition(start);
    return sourceSpan(file.id, lineStart, Math.max(lineStart, lineEnd));
  };
  return {
    path: file.path,
    fileId: file.id,
    code: emitted.outputText
      .replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]*\s*$/, '')
      .replace(/\r?\nexport\s*\{\s*\};?\s*$/, ''),
    importsParameter: syntax.importsParameter,
    exportsParameter: syntax.exportsParameter,
    dependencies: module.imports.map(({ targetPath }) => targetPath),
    mapGeneratedPosition,
  };
}
