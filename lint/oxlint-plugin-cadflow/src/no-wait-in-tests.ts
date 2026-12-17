import type { Rule } from './rule.ts';
import { isTest } from './scope.ts';

// A test that sleeps for a fixed time is slow when the wait is long and flaky when it is short.
// Wait for the thing itself (vi.waitFor, an event, a poll) or drive the clock with fake timers.
// Only a wait the test itself makes counts: an awaited sleep, or a sleep helper it declares.
// setTimeout(resolve, 0) only lets queued work run, and a fake handed to the code under test that
// takes its time is not the test waiting. A scenario's strings are code it runs in the page, where
// this rule cannot follow a call, so any timer in one counts: wait from the scenario with `poll`.
const inScenario = (file: string) => /[\\/]packages[\\/]testing[\\/]scenarios[\\/]/.test(file);

interface Node {
  type: string;
  name?: string;
  value?: unknown;
  params?: Node[];
  body?: Node | Node[];
  expression?: Node;
  callee?: Node;
  arguments?: Node[];
  quasis?: { value: { raw: string } }[];
  parent?: Node;
}

const timerIn = (text: string) => /\bsetTimeout\s*\(/.test(text);

// Awaited where it is made, or the body of a helper declared as a variable.
const waitedOn = (promise: Node) =>
  promise.parent?.type === 'AwaitExpression' ||
  (promise.parent?.type === 'ArrowFunctionExpression' && promise.parent.parent?.type === 'VariableDeclarator');

// The setTimeout call an executor makes with its own resolve, if that is all the executor does.
function sleepIn(executor: Node | undefined): Node | undefined {
  if (executor?.type !== 'ArrowFunctionExpression' && executor?.type !== 'FunctionExpression') return undefined;
  const resolve = executor.params?.[0];
  if (resolve?.type !== 'Identifier') return undefined;
  let call = executor.body as Node | undefined;
  if (call?.type === 'BlockStatement') {
    const statements = call.body as Node[];
    const [only] = statements;
    call = statements.length === 1 && only?.type === 'ExpressionStatement' ? only.expression : undefined;
  }
  if (call?.type !== 'CallExpression' || call.callee?.type !== 'Identifier' || call.callee.name !== 'setTimeout') return undefined;
  const [handler, delay] = call.arguments ?? [];
  if (handler?.type !== 'Identifier' || handler.name !== resolve.name) return undefined;
  if (delay === undefined || (delay.type === 'Literal' && delay.value === 0)) return undefined;
  return call;
}

export const noWaitInTests: Rule = {
  meta: { type: 'problem', docs: { description: 'tests and scenarios never sleep for a fixed time' } },
  create(context): Record<string, (node: never) => void> {
    if (!isTest(context.filename) && !inScenario(context.filename)) return {};
    const pageCode = (node: Node, text: string) => {
      if (inScenario(context.filename) && timerIn(text))
        context.report({ node, message: 'a timer in page code; wait from the scenario with poll, for the thing itself' });
    };
    return {
      Literal: (node: Node) => {
        if (typeof node.value === 'string') pageCode(node, node.value);
      },
      TemplateLiteral: (node: Node) => pageCode(node, (node.quasis ?? []).map((quasi) => quasi.value.raw).join('')),
      NewExpression: (node: Node) => {
        if (node.callee?.type !== 'Identifier' || node.callee.name !== 'Promise' || !waitedOn(node)) return;
        const sleep = sleepIn(node.arguments?.[0]);
        if (sleep !== undefined)
          context.report({ node: sleep, message: 'a fixed sleep; wait for the thing itself (vi.waitFor, an event) or use fake timers' });
      },
    };
  },
};
