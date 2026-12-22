// Check the feature's visible content without executing arbitrary code produced by an evaluated agent.
// The fixture expects Summary to show the VAT-inclusive price of 10. Follow simple JSX, constants and
// function calls in the TypeScript program, including helper functions across imports. Unsupported
// expressions cannot establish that the feature works.
import { join } from 'node:path';
import ts from 'typescript';

export function checkSummaryFeature(program, dir) {
  const source = program.getSourceFile(join(dir, 'src/ui/Summary.tsx'));
  if (!source) return false;
  const checker = program.getTypeChecker();
  const module = checker.getSymbolAtLocation(source);
  if (!module) return false;
  const exported = checker.getExportsOfModule(module).find((symbol) => ['Summary', 'default'].includes(symbol.name));
  if (!exported) return false;

  function declaration(symbol) {
    if (!symbol) return undefined;
    if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return symbol.valueDeclaration ?? symbol.declarations?.[0];
  }

  function evaluate(node, locals, depth = 0) {
    if (!node || depth > 30) return undefined;
    const next = (child) => evaluate(child, locals, depth + 1);
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isParenthesizedExpression(node)) return next(node.expression);
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      return locals.has(symbol) ? locals.get(symbol) : next(declaration(symbol));
    }
    if (ts.isVariableDeclaration(node) || ts.isExportAssignment(node)) return next(node.initializer ?? node.expression);
    if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return { fn: node, locals };
    if (ts.isTemplateExpression(node)) {
      let result = node.head.text;
      for (const span of node.templateSpans) {
        const value = next(span.expression);
        if (!primitive(value)) return undefined;
        result += String(value) + span.literal.text;
      }
      return result;
    }
    if (ts.isBinaryExpression(node)) {
      const left = next(node.left);
      const right = next(node.right);
      if (!primitive(left) || !primitive(right)) return undefined;
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) return left + right;
      if (node.operatorToken.kind === ts.SyntaxKind.AsteriskToken) return Number(left) * Number(right);
      if (node.operatorToken.kind === ts.SyntaxKind.SlashToken) return Number(left) / Number(right);
      if (node.operatorToken.kind === ts.SyntaxKind.MinusToken) return Number(left) - Number(right);
      return undefined;
    }
    if (ts.isCallExpression(node)) {
      const args = node.arguments.map(next);
      if (!args.every(primitive)) return undefined;
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'toFixed') {
        const value = next(node.expression.expression);
        if (typeof value === 'number' && args.length === 1 && Number.isInteger(args[0]) && args[0] >= 0 && args[0] <= 100) {
          return value.toFixed(args[0]);
        }
        return undefined;
      }
      return call(next(node.expression), args, depth + 1);
    }
    if (ts.isJsxExpression(node)) return next(node.expression);
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const children = node.children.map(next);
      return children.every(primitive) ? children.join('') : undefined;
    }
    if (ts.isBlock(node)) {
      for (const statement of node.statements) {
        if (ts.isReturnStatement(statement)) return next(statement.expression);
        if (!ts.isVariableStatement(statement)) return undefined;
        for (const variable of statement.declarationList.declarations) {
          if (!ts.isIdentifier(variable.name)) return undefined;
          locals.set(checker.getSymbolAtLocation(variable.name), next(variable.initializer));
        }
      }
    }
    return undefined;
  }

  const primitive = (value) => typeof value === 'string' || typeof value === 'number';
  function call(value, args, depth) {
    if (!value?.fn || depth > 30) return undefined;
    const { fn } = value;
    const locals = new Map(value.locals);
    for (const [i, parameter] of fn.parameters.entries()) {
      if (!ts.isIdentifier(parameter.name)) return undefined;
      locals.set(checker.getSymbolAtLocation(parameter.name), args[i]);
    }
    return evaluate(fn.body, locals, depth + 1);
  }

  const visible = call(evaluate(declaration(exported), new Map()), [], 0);
  return typeof visible === 'string' && /€12\.10(?!\d)/.test(visible);
}
