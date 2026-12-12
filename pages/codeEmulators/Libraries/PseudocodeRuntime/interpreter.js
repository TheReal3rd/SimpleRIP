import { BUILTINS } from './builtins.js';
import { ExecutionStopped, PseudocodeError } from './errors.js';
import { nearlyEqual, sameValue, stringify } from './values.js';

const TYPE_DEFAULTS = {
  INTEGER: 0,
  INT: 0,
  REAL: 0,
  FLOAT: 0,
  NUMBER: 0,
  STRING: '',
  TEXT: '',
  BOOLEAN: false,
  BOOL: false,
  CHAR: '',
  DATE: '',
};

class ControlFlow {
  constructor(kind, value = null, hasValue = false, line = null) {
    this.kind = kind;
    this.value = value;
    this.hasValue = hasValue;
    this.line = line;
  }
}

class Environment {
  constructor(options = {}) {
    this.caseInsensitive = Boolean(options.caseInsensitive);
    this.localAssignments = Boolean(options.localAssignments);
    this.global = new Map();
    this.locals = null;
    this.functions = new Map();
    this.constants = new Set();
    this.labels = new Map();
  }

  key(name) {
    const text = String(name);
    return this.caseInsensitive ? text.toLowerCase() : text;
  }

  remember(name) {
    const key = this.key(name);
    if (!this.labels.has(key)) this.labels.set(key, name);
    return key;
  }

  get(name, line) {
    const key = this.key(name);
    if (this.locals?.has(key)) return this.locals.get(key);
    if (this.global.has(key)) return this.global.get(key);
    throw new PseudocodeError(`Unknown variable "${name}"`, line);
  }

  set(name, value, scope, line) {
    const key = this.remember(name);
    if (this.constants.has(key)) {
      throw new PseudocodeError(`Constant "${name}" cannot be changed`, line);
    }
    if (scope === 'global' || this.locals == null) {
      this.global.set(key, value);
      return;
    }
    if (this.localAssignments) {
      this.locals.set(key, value);
      return;
    }
    if (this.locals.has(key)) this.locals.set(key, value);
    else this.global.set(key, value);
  }

  defineConstant(name, value, line) {
    const key = this.remember(name);
    if (this.global.has(key) || this.constants.has(key)) {
      throw new PseudocodeError(`"${name}" is already defined`, line);
    }
    this.constants.add(key);
    this.global.set(key, value);
  }

  snapshot() {
    const values = {};
    for (const [key, value] of this.global) values[this.labels.get(key) || key] = value;
    return values;
  }
}

class Context {
  constructor(options) {
    this.env = null;
    this.output = options.output;
    this.input = options.input;
    this.maxSteps = options.maxSteps ?? 1_000_000;
    this.maxCallDepth = options.maxCallDepth ?? 1_000;
    this.indexBase = options.indexBase === 1 ? 1 : 0;
    this.control = options.control ?? null;
    this.signal = options.signal ?? null;
    this.yieldEvery = options.yieldEvery ?? 0;
    this.random = options.random ?? Math.random;
    this.customBuiltins = options.customBuiltins ?? Object.create(null);
    this.dialect = options.dialect ?? null;
    this.steps = 0;
    this.loopDepth = 0;
    this.callDepth = 0;
  }

  async tick(line) {
    if (this.control?.aborted || this.signal?.aborted) throw new ExecutionStopped();
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new PseudocodeError('Step limit exceeded. The program may be stuck in a loop.', line);
    }
    if (this.yieldEvery > 0 && this.steps % this.yieldEvery === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (this.control?.aborted || this.signal?.aborted) throw new ExecutionStopped();
    }
  }
}

export async function run(program, options) {
  const ctx = new Context(options);
  ctx.env = new Environment({
    caseInsensitive: options.dialect?.caseInsensitiveNames,
    localAssignments: options.dialect?.localAssignments,
  });
  hoist(program.body, ctx.env);
  await execBlock(program.body, ctx);
  return ctx;
}

function hoist(body, env) {
  for (const stmt of body) {
    if (stmt.type !== 'function' && stmt.type !== 'procedure' && stmt.type !== 'subroutine') continue;
    const key = env.key(stmt.name);
    if (env.functions.has(key)) {
      throw new PseudocodeError(`"${stmt.name}" is already defined`, stmt.line);
    }
    env.functions.set(key, stmt);
  }
}

async function execBlock(statements, ctx) {
  for (const stmt of statements) await exec(stmt, ctx);
}

async function exec(node, ctx) {
  await ctx.tick(node.line);
  switch (node.type) {
    case 'assign': {
      const value = await evalExpr(node.value, ctx);
      await assignTarget(node.target, value, ctx, node.scope);
      return;
    }
    case 'noop':
      return;
    case 'constant': {
      ctx.env.defineConstant(node.name, await evalExpr(node.value, ctx), node.line);
      return;
    }
    case 'switch':
      await runSwitch(node, ctx);
      return;
    case 'case':
      await runCase(node, ctx);
      return;
    case 'output': {
      const parts = [];
      for (const arg of node.args) parts.push(stringify(await evalExpr(arg, ctx)));
      await ctx.output(parts.join(' '));
      return;
    }
    case 'inputStmt': {
      const prompt = node.prompt == null ? `${node.name}: ` : node.prompt;
      ctx.env.set(node.name, String((await ctx.input(prompt)) ?? ''));
      return;
    }
    case 'if': {
      for (const branch of node.branches) {
        const cond = await evalExpr(branch.cond, ctx);
        assertBoolean(cond, branch.cond.line ?? node.line, 'Condition');
        if (cond) {
          await execBlock(branch.body, ctx);
          return;
        }
      }
      if (node.elseBody) await execBlock(node.elseBody, ctx);
      return;
    }
    case 'while':
      await runWhile(node, ctx);
      return;
    case 'repeat':
      await runRepeat(node, ctx);
      return;
    case 'for':
      await runFor(node, ctx);
      return;
    case 'forEach':
      await runForEach(node, ctx);
      return;
    case 'function':
    case 'procedure':
    case 'subroutine': {
      if (ctx.env.functions.get(ctx.env.key(node.name)) !== node) {
        const label = node.type === 'function'
          ? 'Functions'
          : node.type === 'subroutine'
            ? 'Subroutines'
            : 'Procedures';
        throw new PseudocodeError(`${label} must be defined at the top level`, node.line);
      }
      return;
    }
    case 'return': {
      if (ctx.callDepth === 0) {
        throw new PseudocodeError('RETURN can only be used inside a FUNCTION or PROCEDURE', node.line);
      }
      const value = node.value ? await evalExpr(node.value, ctx) : null;
      throw new ControlFlow('return', value, Boolean(node.value), node.line);
    }
    case 'callStmt': {
      if (node.builtinInput) {
        await evalExpr({ type: 'inputExpr', prompt: node.args[0], line: node.line }, ctx);
        return;
      }
      await invoke(node.name, node.args, ctx, node.line, false);
      return;
    }
    case 'break':
      if (ctx.loopDepth === 0) throw new PseudocodeError('BREAK can only be used inside a loop', node.line);
      throw new ControlFlow('break');
    case 'continue':
      if (ctx.loopDepth === 0) {
        throw new PseudocodeError('CONTINUE can only be used inside a loop', node.line);
      }
      throw new ControlFlow('continue');
    case 'declare':
      await runDeclare(node, ctx);
      return;
    default:
      throw new PseudocodeError(`Cannot run ${node.type}`, node.line);
  }
}

async function runWhile(node, ctx) {
  ctx.loopDepth += 1;
  try {
    for (;;) {
      await ctx.tick(node.line);
      const cond = await evalExpr(node.cond, ctx);
      assertBoolean(cond, node.cond.line ?? node.line, 'Condition');
      if (!cond) break;
      const action = await runLoopBody(node.body, ctx);
      if (action === 'break') break;
    }
  } finally {
    ctx.loopDepth -= 1;
  }
}

async function runRepeat(node, ctx) {
  ctx.loopDepth += 1;
  try {
    for (;;) {
      await ctx.tick(node.line);
      const action = await runLoopBody(node.body, ctx);
      if (action === 'break') break;
      const cond = await evalExpr(node.cond, ctx);
      assertBoolean(cond, node.cond.line ?? node.line, 'Condition');
      if (cond) break;
    }
  } finally {
    ctx.loopDepth -= 1;
  }
}

async function runFor(node, ctx) {
  const start = await evalExpr(node.start, ctx);
  const end = await evalExpr(node.end, ctx);
  const step = node.step ? await evalExpr(node.step, ctx) : 1;
  assertNumber(start, node.line, 'Loop start');
  assertNumber(end, node.line, 'Loop end');
  assertNumber(step, node.line, 'Loop step');
  if (step === 0) throw new PseudocodeError('FOR step cannot be zero', node.line);

  ctx.loopDepth += 1;
  try {
    for (let value = start; !pastEnd(value, end, step); value += step) {
      if (!Number.isFinite(value)) throw new PseudocodeError('Loop variable became too large', node.line);
      await ctx.tick(node.line);
      ctx.env.set(node.name, value);
      const action = await runLoopBody(node.body, ctx);
      if (action === 'break') break;
    }
  } finally {
    ctx.loopDepth -= 1;
  }
}

async function runForEach(node, ctx) {
  const collection = await evalExpr(node.collection, ctx);
  let items;
  if (typeof collection === 'string') items = Array.from(collection);
  else if (Array.isArray(collection)) items = collection.slice();
  else throw new PseudocodeError('FOR EACH can only walk an array or a string', node.line);

  ctx.loopDepth += 1;
  try {
    for (const item of items) {
      await ctx.tick(node.line);
      ctx.env.set(node.name, item);
      const action = await runLoopBody(node.body, ctx);
      if (action === 'break') break;
    }
  } finally {
    ctx.loopDepth -= 1;
  }
}

async function runLoopBody(body, ctx) {
  try {
    await execBlock(body, ctx);
    return null;
  } catch (error) {
    if (error instanceof ControlFlow && (error.kind === 'break' || error.kind === 'continue')) {
      return error.kind;
    }
    throw error;
  }
}

async function runDeclare(node, ctx) {
  let value = null;
  if (node.dimensions) {
    const bounds = [];
    for (const bound of node.dimensions) {
      const low = await evalExpr(bound.low, ctx);
      const high = await evalExpr(bound.high, ctx);
      if (!Number.isInteger(low) || !Number.isInteger(high) || high < low) {
        throw new PseudocodeError('Array bounds must be whole numbers, with the high bound at least the low bound', node.line);
      }
      bounds.push({ low, high });
    }
    value = buildArray(bounds, node.line);
  } else if (node.arrayLength) {
    const length = await evalExpr(node.arrayLength, ctx);
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 0) {
      throw new PseudocodeError('Array length must be a whole number that is zero or more', node.line);
    }
    if (length > 1_000_000) throw new PseudocodeError('Array length is too large', node.line);
    value = Array(length).fill(null);
  } else if (node.typeName === 'ARRAY') {
    value = [];
  } else if (node.typeName) {
    if (!Object.prototype.hasOwnProperty.call(TYPE_DEFAULTS, node.typeName)) {
      throw new PseudocodeError(`Unknown type "${node.typeName}"`, node.line);
    }
    value = TYPE_DEFAULTS[node.typeName];
  }
  ctx.env.set(node.name, value, null, node.line);
}

function buildArray(bounds, line) {
  const [{ low, high }, ...rest] = bounds;
  const length = high - low + 1;
  if (length > 1_000_000) throw new PseudocodeError('Array length is too large', line);
  const values = Array(length);
  values.lowerBound = low;
  for (let index = 0; index < length; index += 1) {
    values[index] = rest.length ? buildArray(rest, line) : null;
  }
  return values;
}

async function assignTarget(target, value, ctx, scope) {
  if (target.indices.length === 0) {
    ctx.env.set(target.name, value, scope, target.line);
    return;
  }
  let current = ctx.env.get(target.name, target.line);
  for (let index = 0; index < target.indices.length - 1; index += 1) {
    const expr = target.indices[index];
    current = readIndex(current, await evalExpr(expr, ctx), ctx, expr.line);
  }
  const last = target.indices[target.indices.length - 1];
  writeIndex(current, await evalExpr(last, ctx), value, ctx, last.line);
}

function originOf(collection, ctx) {
  if (Array.isArray(collection) && Number.isInteger(collection.lowerBound)) return collection.lowerBound;
  return ctx.indexBase === 1 ? 1 : 0;
}

function readIndex(collection, raw, ctx, line) {
  if (typeof collection === 'string') {
    return collection[normalizeIndex(raw, collection.length, ctx.indexBase === 1 ? 1 : 0, line, 'string')];
  }
  if (Array.isArray(collection)) {
    return collection[normalizeIndex(raw, collection.length, originOf(collection, ctx), line, 'array')];
  }
  throw new PseudocodeError('Only arrays and strings can be indexed', line);
}

function writeIndex(collection, raw, value, ctx, line) {
  if (typeof collection === 'string') {
    throw new PseudocodeError('Strings cannot be changed character by character', line);
  }
  if (!Array.isArray(collection)) throw new PseudocodeError('Only arrays can be updated by index', line);
  collection[normalizeIndex(raw, collection.length, originOf(collection, ctx), line, 'array')] = value;
}

function normalizeIndex(raw, length, origin, line, kind) {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) {
    throw new PseudocodeError(`${kind === 'array' ? 'Array' : 'String'} index must be an integer`, line);
  }
  const index = raw - origin;
  const first = origin;
  const last = origin + length - 1;
  if (index < 0 || index >= length) {
    const range = length === 0 ? `the ${kind} is empty` : `valid indexes are ${first} to ${last}`;
    throw new PseudocodeError(`Index ${raw} is outside the ${kind} (${range})`, line);
  }
  return index;
}

async function evalExpr(node, ctx) {
  switch (node.type) {
    case 'number':
    case 'string':
      return node.value;
    case 'boolean':
      return node.value;
    case 'null':
      return null;
    case 'var':
      return ctx.env.get(node.name, node.line);
    case 'unary':
      return evalUnary(node, ctx);
    case 'binary':
      return evalBinary(node, ctx);
    case 'chain':
      return evalChain(node, ctx);
    case 'array': {
      const values = [];
      for (const element of node.elements) values.push(await evalExpr(element, ctx));
      return values;
    }
    case 'index':
      return readIndex(
        await evalExpr(node.object, ctx),
        await evalExpr(node.index, ctx),
        ctx,
        node.index.line ?? node.line,
      );
    case 'member':
      return evalMember(node, ctx);
    case 'callExpr':
      return invoke(node.name, node.args, ctx, node.line, true);
    case 'inputExpr': {
      const prompt = await evalExpr(node.prompt, ctx);
      if (typeof prompt !== 'string') throw new PseudocodeError('INPUT prompt must be a string', node.line);
      return String((await ctx.input(prompt)) ?? '');
    }
    default:
      throw new PseudocodeError(`Cannot evaluate ${node.type}`, node.line);
  }
}

async function evalUnary(node, ctx) {
  const value = await evalExpr(node.expr, ctx);
  if (node.op === 'NOT') {
    assertBoolean(value, node.line, 'NOT');
    return !value;
  }
  assertNumber(value, node.line, 'This value');
  if (node.op === 'MINUS') return finite(-value, node.line);
  return value;
}

async function evalBinary(node, ctx) {
  if (node.op === 'AND' || node.op === 'OR') {
    const left = await evalExpr(node.left, ctx);
    assertBoolean(left, node.line, node.op);
    if (node.op === 'AND' && !left) return false;
    if (node.op === 'OR' && left) return true;
    const right = await evalExpr(node.right, ctx);
    assertBoolean(right, node.line, node.op);
    return right;
  }

  const left = await evalExpr(node.left, ctx);
  const right = await evalExpr(node.right, ctx);
  switch (node.op) {
    case 'PLUS':
      if (typeof left === 'string' || typeof right === 'string') return stringify(left) + stringify(right);
      assertNumber(left, node.line, 'The left side of +');
      assertNumber(right, node.line, 'The right side of +');
      return finite(left + right, node.line);
    case 'AMP':
      return stringify(left) + stringify(right);
    case 'MINUS':
      assertNumber(left, node.line, 'The left side of -');
      assertNumber(right, node.line, 'The right side of -');
      return finite(left - right, node.line);
    case 'STAR':
      assertNumber(left, node.line, 'The left side of *');
      assertNumber(right, node.line, 'The right side of *');
      return finite(left * right, node.line);
    case 'SLASH':
      assertNumber(left, node.line, 'The left side of /');
      assertNumber(right, node.line, 'The right side of /');
      if (right === 0) throw new PseudocodeError('Cannot divide by zero', node.line);
      return finite(left / right, node.line);
    case 'DIV':
      assertInteger(left, node.line, 'The left side of DIV');
      assertInteger(right, node.line, 'The right side of DIV');
      if (right === 0) throw new PseudocodeError('Cannot divide by zero', node.line);
      return Math.trunc(left / right);
    case 'MOD':
      assertInteger(left, node.line, 'The left side of MOD');
      assertInteger(right, node.line, 'The right side of MOD');
      if (right === 0) throw new PseudocodeError('Cannot divide by zero', node.line);
      return left % right;
    case 'CARET':
      assertNumber(left, node.line, 'The left side of ^');
      assertNumber(right, node.line, 'The right side of ^');
      if (left === 0 && right < 0) throw new PseudocodeError('Cannot divide by zero', node.line);
      return finite(left ** right, node.line);
    default:
      return compare(node.op, left, right, node.line);
  }
}

async function evalChain(node, ctx) {
  let left = await evalExpr(node.operands[0], ctx);
  for (let index = 0; index < node.operators.length; index += 1) {
    const right = await evalExpr(node.operands[index + 1], ctx);
    if (!compare(node.operators[index], left, right, node.line)) return false;
    left = right;
  }
  return true;
}

function compare(op, left, right, line) {
  if (op === 'EQ') return sameValue(left, right);
  if (op === 'NE') return !sameValue(left, right);
  if (typeof left === 'number' && typeof right === 'number') {
    const order = nearlyEqual(left, right) ? 0 : left < right ? -1 : 1;
    if (op === 'LT') return order < 0;
    if (op === 'GT') return order > 0;
    if (op === 'LE') return order <= 0;
    if (op === 'GE') return order >= 0;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    if (op === 'LT') return left < right;
    if (op === 'GT') return left > right;
    if (op === 'LE') return left <= right;
    if (op === 'GE') return left >= right;
  }
  throw new PseudocodeError('Only numbers or strings can be compared with <, >, <=, or >=', line);
}

async function invoke(name, argNodes, ctx, line, asExpression) {
  const routine = ctx.env.functions.get(ctx.env.key(name));
  if (routine) {
    if (argNodes.length !== routine.params.length) {
      const label = routine.type === 'function' ? 'Function' : 'Procedure';
      const expected = routine.params.length;
      throw new PseudocodeError(
        `${label} "${routine.name}" expects ${expected} argument${expected === 1 ? '' : 's'}, but got ${argNodes.length}`,
        line,
      );
    }
    if (asExpression && routine.type === 'procedure') {
      throw new PseudocodeError(`Procedure "${routine.name}" does not return a value`, line);
    }
    const args = [];
    for (const arg of argNodes) args.push(await evalExpr(arg, ctx));
    return callRoutine(routine, args, ctx, line);
  }

  const key = name.toUpperCase();
  if (isDialectBuiltin(key, ctx)) {
    const args = [];
    for (const arg of argNodes) args.push(await evalExpr(arg, ctx));
    return runDialectBuiltin(key, args, ctx, line);
  }
  const custom = Object.prototype.hasOwnProperty.call(ctx.customBuiltins, key)
    ? ctx.customBuiltins[key]
    : null;
  const builtin = custom ?? BUILTINS[key]?.fn;
  if (!builtin) throw new PseudocodeError(`Unknown procedure or function "${name}"`, line);
  const args = [];
  for (const arg of argNodes) args.push(await evalExpr(arg, ctx));
  if (custom) {
    try {
      return await custom(args);
    } catch (error) {
      if (error instanceof PseudocodeError || error instanceof ExecutionStopped) throw error;
      throw new PseudocodeError(error?.message || String(error), line);
    }
  }
  return builtin(args, ctx, line);
}

async function callRoutine(routine, args, ctx, line) {
  if (ctx.callDepth >= ctx.maxCallDepth) throw new PseudocodeError('Too many nested calls', line);
  const locals = new Map();
  routine.params.forEach((param, index) => {
    const name = typeof param === 'string' ? param : param.name;
    locals.set(ctx.env.key(name), args[index]);
  });
  const previous = ctx.env.locals;
  ctx.env.locals = locals;
  ctx.callDepth += 1;
  try {
    await execBlock(routine.body, ctx);
    if (routine.type === 'function') {
      throw new PseudocodeError(`Function "${routine.name}" ended without RETURN`, routine.line);
    }
    return null;
  } catch (error) {
    if (error instanceof ControlFlow && error.kind === 'return') {
      if (routine.type === 'procedure' && error.hasValue) {
        throw new PseudocodeError('Procedures cannot return a value. Use a FUNCTION.', error.line);
      }
      return error.value;
    }
    throw error;
  } finally {
    ctx.callDepth -= 1;
    ctx.env.locals = previous;
  }
}

function isDialectBuiltin(name, ctx) {
  const id = ctx.dialect?.id;
  if (id === 'aqa' && name === 'SUBSTRING') return true;
  if (id === 'cambridge' && ['MID', 'LEFT', 'RIGHT', 'UCASE', 'LCASE', 'RAND'].includes(name)) return true;
  return false;
}

function runDialectBuiltin(name, args, ctx, line) {
  if (name === 'SUBSTRING') return aqaSubstring(args, line);
  if (name === 'MID') return sliceText(args, line, 'MID', (text, start, length) => text.slice(start - 1, start - 1 + length));
  if (name === 'LEFT') return sliceText(args, line, 'LEFT', (text, count) => text.slice(0, count));
  if (name === 'RIGHT') return sliceText(args, line, 'RIGHT', (text, count) => text.slice(Math.max(0, text.length - count)));
  if (name === 'UCASE' || name === 'LCASE') return changeCase(name, args, line);
  return randomReal(args, ctx, line);
}

function requireText(value, line, name) {
  if (typeof value !== 'string') throw new PseudocodeError(`${name} expects text`, line);
  return value;
}

function requireCount(value, line, name) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new PseudocodeError(`${name} needs a whole number that is zero or more`, line);
  }
  return value;
}

function aqaSubstring(args, line) {
  if (args.length !== 3) throw new PseudocodeError('SUBSTRING expects a start, an end, and text', line);
  const start = requireCount(args[0], line, 'SUBSTRING start');
  const end = requireCount(args[1], line, 'SUBSTRING end');
  const text = requireText(args[2], line, 'SUBSTRING');
  if (end < start || start > text.length) throw new PseudocodeError('SUBSTRING is outside the text', line);
  return text.slice(start, end + 1);
}

function sliceText(args, line, name, take) {
  const text = requireText(args[0], line, name);
  if (name === 'MID') {
    if (args.length !== 3) throw new PseudocodeError('MID expects text, a start, and a length', line);
    const start = requireCount(args[1], line, 'MID start');
    const length = requireCount(args[2], line, 'MID length');
    if (start < 1 || start > text.length + 1) throw new PseudocodeError('MID start is outside the text', line);
    return take(text, start, length);
  }
  if (args.length !== 2) throw new PseudocodeError(`${name} expects text and a count`, line);
  return take(text, requireCount(args[1], line, name));
}

function changeCase(name, args, line) {
  if (args.length !== 1) throw new PseudocodeError(`${name} expects text`, line);
  const text = requireText(args[0], line, name);
  return name === 'UCASE' ? text.toUpperCase() : text.toLowerCase();
}

function randomReal(args, ctx, line) {
  if (args.length !== 1 || typeof args[0] !== 'number' || !Number.isFinite(args[0]) || args[0] <= 0) {
    throw new PseudocodeError('RAND expects a number greater than zero', line);
  }
  const sample = ctx.random();
  if (typeof sample !== 'number' || !Number.isFinite(sample)) {
    throw new PseudocodeError('The random number source failed', line);
  }
  return Math.min(Math.max(sample, 0), 0.999999999999) * args[0];
}

async function evalMember(node, ctx) {
  const object = await evalExpr(node.object, ctx);
  const name = node.name.toLowerCase();
  const args = [];
  if (node.args) {
    for (const arg of node.args) args.push(await evalExpr(arg, ctx));
  }
  if (name === 'length' && node.args == null) {
    if (typeof object !== 'string' && !Array.isArray(object)) {
      throw new PseudocodeError('length expects a string or an array', node.line);
    }
    return object.length;
  }
  if (typeof object !== 'string') throw new PseudocodeError(`${node.name} expects text`, node.line);
  if (name === 'substring') {
    if (args.length < 2) throw new PseudocodeError('substring expects a start and a count', node.line);
    return BUILTINS.SUBSTRING.fn([object, args[0], args[1]], { indexBase: 0, random: ctx.random }, node.line);
  }
  if (name === 'upper') return object.toUpperCase();
  if (name === 'lower') return object.toLowerCase();
  if (name === 'left') return object.slice(0, requireCount(args[0], node.line, 'left'));
  if (name === 'right') {
    const count = requireCount(args[0], node.line, 'right');
    return object.slice(Math.max(0, object.length - count));
  }
  throw new PseudocodeError(`Unknown property "${node.name}"`, node.line);
}

async function runSwitch(node, ctx) {
  const value = await evalExpr(node.expr, ctx);
  for (const item of node.cases) {
    if (sameValue(value, await evalExpr(item.value, ctx))) {
      await execBlock(item.body, ctx);
      return;
    }
  }
  if (node.defaultBody) await execBlock(node.defaultBody, ctx);
}

async function runCase(node, ctx) {
  const value = await evalExpr(node.expr, ctx);
  for (const item of node.cases) {
    const low = await evalExpr(item.low, ctx);
    if (item.high) {
      if (inCaseRange(value, low, await evalExpr(item.high, ctx), node.line)) {
        await execBlock(item.body, ctx);
        return;
      }
    } else if (sameValue(value, low)) {
      await execBlock(item.body, ctx);
      return;
    }
  }
  if (node.otherwise) await execBlock(node.otherwise, ctx);
}

function inCaseRange(value, low, high, line) {
  if (typeof value === 'number' && typeof low === 'number' && typeof high === 'number') {
    return value >= low && value <= high;
  }
  if (typeof value === 'string' && typeof low === 'string' && typeof high === 'string') {
    return value >= low && value <= high;
  }
  throw new PseudocodeError('A CASE range must use numbers or text', line);
}

function assertBoolean(value, line, label) {
  if (typeof value !== 'boolean') {
    throw new PseudocodeError(`${label} must be TRUE or FALSE, but it was ${stringify(value)}`, line);
  }
}

function assertNumber(value, line, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PseudocodeError(`${label} must be a number`, line);
  }
}

function assertInteger(value, line, label) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new PseudocodeError(`${label} must be an integer`, line);
  }
}

function finite(value, line) {
  if (!Number.isFinite(value)) throw new PseudocodeError('Result is too large', line);
  return value;
}

function pastEnd(value, end, step) {
  if (step > 0) return value > end && !nearlyEqual(value, end);
  return value < end && !nearlyEqual(value, end);
}
