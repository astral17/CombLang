import ts from 'typescript';
import { describe, expect, test } from 'vitest';

import { transformCallOrElementNode } from './elaboration-transform-calls.js';

function transformCalls(text: string): string {
  const source = ts.createSourceFile(
    'calls.factorio.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const transformer: ts.TransformerFactory<ts.SourceFile> = (transformationContext) => {
    const { factory } = transformationContext;
    const visit: ts.Visitor = (node) =>
      transformCallOrElementNode(node, {
        factory,
        visit,
        dslCall: (name, arguments_) =>
          factory.createCallExpression(
            factory.createPropertyAccessExpression(factory.createIdentifier('__dsl'), name),
            undefined,
            arguments_,
          ),
        spanLiteral: (item) =>
          factory.createObjectLiteralExpression([
            factory.createPropertyAssignment(
              'start',
              factory.createNumericLiteral(item.getStart(source)),
            ),
            factory.createPropertyAssignment('end', factory.createNumericLiteral(item.getEnd())),
          ]),
        transformTestInstantiation: () => undefined,
      }) ?? ts.visitEachChild(node, visit, transformationContext);
    return (node) => ts.visitNode(node, visit) as ts.SourceFile;
  };
  const transformed = ts.transform(source, [transformer]);
  const code = ts.createPrinter().printFile(transformed.transformed[0]!);
  transformed.dispose();
  return code;
}

describe('elaboration call/member transform', () => {
  test('captures provenance for exact Signal, amount, and value member reads', () => {
    const code = transformCalls(
      'const signal = ingredient.signal; const amount = ingredient.amount; const value = row.value; const size = material.stackSize;',
    );

    expect(code).toContain('__dsl.property(ingredient, "signal"');
    expect(code).toContain('__dsl.property(ingredient, "amount"');
    expect(code).toContain('__dsl.property(row, "value"');
    expect(code).toContain('__dsl.property(material, "stackSize"');
  });

  test('keeps optional, private, super, and write-target value access native', () => {
    const code = transformCalls(`
const direct = target.value;
const optional = target?.value;
target.value = replacement;
target.value++;
delete target.value;
class Base { get value() { return 1; } }
class Derived extends Base {
  #value = 2;
  read() { return super.value + this.#value; }
}
`);

    expect(code).toContain('__dsl.property(target, "value"');
    expect(code).toContain('target?.value');
    expect(code).toContain('target.value = replacement');
    expect(code).toContain('target.value++');
    expect(code).toContain('delete target.value');
    expect(code).toContain('super.value');
    expect(code).toContain('this.#value');
  });

  test('forwards numeric and bypassed Signal metadata once and keeps absent metadata void', () => {
    const code =
      transformCalls(`Param.number('N', 1, metadata()); Param.number('Plain', 2); Param.number('Automatic');
Param.signal('S', channel, metadata());`);
    expect(code).toContain('__dsl.declareBlueprintNumberParameter');
    expect(code).toContain('__dsl.declareBlueprintSignalParameter');
    expect(code.match(/__dsl.invoke\(metadata/g)).toHaveLength(2);
    expect(code).toContain("'Plain', 2, void 0");
    expect(code).toContain("'Automatic', void 0, void 0");
    expect(code.indexOf('__dsl.invoke(metadata')).toBeGreaterThan(code.indexOf("'N', 1"));
  });

  test('keeps optional operations native while transforming their descendants', () => {
    const code = transformCalls(`target?.method(inner()); target?.[key()]; target?.(argument());`);

    expect(code).toContain('target?.method(__dsl.invoke(inner');
    expect(code).toContain('target?.[__dsl.invoke(key');
    expect(code).toContain('target?.(__dsl.invoke(argument');
    expect(code).not.toContain('__dsl.prepareMember(target');
  });

  test('lowers direct DSL calls and preserves source-bearing ordinary spread arguments', () => {
    const code = transformCalls(
      `Signal("signal-A"); Lamp(first, ...rest); Roboport(value); Constant(...rest); Selector(value); CC(value); IF(test, yes, no); fn(first, ...rest);`,
    );

    expect(code).toContain('__dsl.signal("signal-A"');
    expect(code).toContain('__dsl.entityFamilyFromPrototype("Lamp", [{ value: first, source:');
    expect(code).toContain('__dsl.entityFamilyFromPrototype("Roboport", [{ value: value, source:');
    expect(code).toContain('__dsl.selectorOverload([{ value: value, source:');
    expect(code).toContain('__dsl.constantOverload([...__dsl.spreadCallArguments(rest');
    expect(code).toContain('__dsl.constantCall([{ value: value, source:');
    expect(code).toContain('__dsl.deciderBranches(test, [{ value: yes, source:');
    expect(code).toContain('__dsl.invoke(fn, [{ value: first, source:');
    expect(code).toContain('...__dsl.spreadCallArguments(rest');
  });

  test('routes exact Arithmetic through the runtime overload boundary', () => {
    const code = transformCalls(
      `Arithmetic({ left: input[A], operation: 'multiply', right: 2, output: A });`,
    );

    expect(code).toContain('__dsl.arithmeticOverload([{ value: {');
    expect(code).toContain("operation: 'multiply'");
    expect(code).toContain('source: { start:');
  });

  test('routes nominal Section through the runtime overload boundary', () => {
    const code = transformCalls(`Section({ active: false, group: "backup" }, 1 * A);`);

    expect(code).toContain('__dsl.sectionOverload([{ value: {');
    expect(code).toContain('fieldSources: {');
    expect(code).toContain('active: { start:');
    expect(code).toContain('group: { start:');
  });

  test('routes exact Selector through the runtime overload boundary', () => {
    const code = transformCalls(`Selector({ input: input, operation: 'select', index: 2 });`);

    expect(code).toContain('__dsl.selectorOverload([{ value: {');
    expect(code).toContain("operation: 'select'");
    expect(code).toContain('fieldSources: {');
    expect(code).toContain('input: { start:');
    expect(code).toContain('index: { start:');
  });

  test('routes exact Decider through the runtime overload boundary with argument spans', () => {
    const code = transformCalls(
      `Decider({ condition: input[A] > 0, outputs: [input[A], 1 * A] }); Decider(...configuration); object.Decider(configuration);`,
    );

    expect(code).toContain('__dsl.deciderOverload([{ value: {');
    expect(code).toContain('condition: __dsl.element(input, A');
    expect(code).toContain('outputs: [');
    expect(code).toContain('source: { start:');
    expect(code).toContain('__dsl.deciderOverload([...__dsl.spreadCallArguments(configuration');
    expect(code).toContain('__dsl.invokePrepared(__dsl.prepareMember(object, "Decider"');
  });

  test('instruments computed and returned-call callees at the executed boundary', () => {
    const code = transformCalls(
      `const called = Entity('entity:synthetic')(input); getFactory()(value);`,
    );

    expect(code).toContain('__dsl.invoke(__dsl.entityFromPrototype(');
    expect(code).toContain('__dsl.invoke(__dsl.invoke(getFactory');
  });

  test('routes fluent decider branches through runtime-aware prepared members', () => {
    const code = transformCalls(
      `when(test).then(a, b).else(c); when(other).else(fallback); object.method(value);`,
    );

    expect(code.match(/__dsl\.deciderStart/g)).toHaveLength(2);
    expect(code).toContain(
      '__dsl.invokePrepared(__dsl.prepareMember(__dsl.invokePrepared(__dsl.prepareMember(__dsl.deciderStart(test',
    );
    expect(code).toContain('"then"');
    expect(code).toContain('"else"');
    expect(code).toContain('__dsl.invokePrepared(__dsl.prepareMember(__dsl.deciderStart(other');
    expect(code).toContain('__dsl.invokePrepared(__dsl.prepareMember(object, "method"');
  });

  test('carries direct placement call spans without treating method access as a call', () => {
    const code = transformCalls(
      `entity.at(-2, y, Direction.North); entity.at(...coordinates); array.at(index); string.at(index); const place = entity.at; place(1, 2); entity[key](1, 2);`,
    );

    expect(code).toContain('__dsl.prepareMember(entity, "at"');
    expect(code).toContain('receiver: { start:');
    expect(code).toContain('arguments: [{ start:');
    expect(code).toContain('reason: "spread-arguments"');
    expect(code).toContain('__dsl.prepareMember(array, "at"');
    expect(code).toContain('__dsl.prepareMember(string, "at"');
    expect(code).toContain('__dsl.prepareMember(entity, key');
    expect(code).toContain('__dsl.member(entity, "at"');
  });

  test('instruments element reads but leaves write targets to assignment lowering', () => {
    const code = transformCalls(
      `const read = items[key]; items[key] = value; items[key]++; --items[key]; delete items[key];`,
    );

    expect(code.match(/__dsl\.element\(items, key/g)).toHaveLength(1);
    expect(code).toContain('items[key] = value');
    expect(code).toContain('items[key]++');
    expect(code).toContain('--items[key]');
    expect(code).toContain('delete items[key]');
  });
});
