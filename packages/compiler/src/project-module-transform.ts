import ts from 'typescript';

import type { LinkedSourceModule, ParsedSourceFile } from '@comblang/language';

import { printErasedTypeScript } from './typescript-erase.js';

export interface ProjectModuleJavaScript {
  readonly path: string;
  readonly fileId: ParsedSourceFile['id'];
  readonly code: string;
  readonly importsParameter: string;
  readonly exportsParameter: string;
  readonly dependencies: readonly string[];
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
    module: ts.ModuleKind.None,
  };
  const transformed = ts.transform(file.ast, [syntax.transformer], compilerOptions);
  try {
    return {
      path: file.path,
      fileId: file.id,
      code: printErasedTypeScript(transformed.transformed[0]!, compilerOptions),
      importsParameter: syntax.importsParameter,
      exportsParameter: syntax.exportsParameter,
      dependencies: module.imports.map(({ targetPath }) => targetPath),
    };
  } finally {
    transformed.dispose();
  }
}
