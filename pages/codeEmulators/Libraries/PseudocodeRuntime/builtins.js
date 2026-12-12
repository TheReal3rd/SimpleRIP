import { PseudocodeError } from './errors.js';
import { describeValue, stringify, valueKind } from './values.js';

function need(name, args, min, max, line) {
  if (args.length < min || args.length > max) {
    const expected = min === max
      ? `${min} argument${min === 1 ? '' : 's'}`
      : `${min} to ${max} arguments`;
    throw new PseudocodeError(`${name} expects ${expected}, but got ${args.length}`, line);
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

function numberFrom(value, line, name, noun) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^[+-]?(?:\d+\.\d+|\d+|\.\d+)$/.test(value.trim())) {
    return Number(value.trim());
  }
  throw new PseudocodeError(`${name} cannot convert ${describeValue(value)} to ${noun}`, line);
}

function roundHalfAway(value) {
  return Math.sign(value) * Math.round(Math.abs(value));
}

function intBuiltin(args, _ctx, line) {
  need('INT', args, 1, 1, line);
  return Math.trunc(numberFrom(args[0], line, 'INT', 'an integer'));
}

function floatBuiltin(args, _ctx, line) {
  need('FLOAT', args, 1, 1, line);
  return numberFrom(args[0], line, 'FLOAT', 'a number');
}

function stringBuiltin(args, _ctx, line) {
  need('STRING', args, 1, 1, line);
  return stringify(args[0]);
}

function boolBuiltin(args, _ctx, line) {
  need('BOOL', args, 1, 1, line);
  const value = args[0];
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const text = value.trim().toUpperCase();
    if (text === 'TRUE') return true;
    if (text === 'FALSE') return false;
  }
  throw new PseudocodeError(`BOOL cannot convert ${describeValue(value)} to TRUE or FALSE`, line);
}

function absBuiltin(args, _ctx, line) {
  need('ABS', args, 1, 1, line);
  assertNumber(args[0], line, 'ABS');
  return Math.abs(args[0]);
}

function roundBuiltin(args, _ctx, line) {
  need('ROUND', args, 1, 2, line);
  assertNumber(args[0], line, 'ROUND');
  if (args.length === 1) return roundHalfAway(args[0]);
  assertInteger(args[1], line, 'ROUND digits');
  if (args[1] < 0 || args[1] > 10) {
    throw new PseudocodeError('ROUND digits must be from 0 to 10', line);
  }
  const factor = 10 ** args[1];
  return roundHalfAway(args[0] * factor) / factor;
}

function floorBuiltin(args, _ctx, line) {
  need('FLOOR', args, 1, 1, line);
  assertNumber(args[0], line, 'FLOOR');
  return Math.floor(args[0]);
}

function ceilBuiltin(args, _ctx, line) {
  need('CEIL', args, 1, 1, line);
  assertNumber(args[0], line, 'CEIL');
  return Math.ceil(args[0]);
}

function extreme(name, args, line, pick) {
  if (args.length < 2) {
    throw new PseudocodeError(`${name} expects at least 2 arguments, but got ${args.length}`, line);
  }
  for (const arg of args) assertNumber(arg, line, name);
  return args.reduce((best, value) => (pick(value, best) ? value : best));
}

function lengthBuiltin(args, _ctx, line) {
  need('LENGTH', args, 1, 1, line);
  const value = args[0];
  if (typeof value === 'string' || Array.isArray(value)) return value.length;
  throw new PseudocodeError('LENGTH expects a string or an array', line);
}

function upperBuiltin(args, _ctx, line) {
  need('UPPER', args, 1, 1, line);
  if (typeof args[0] !== 'string') throw new PseudocodeError('UPPER expects a string', line);
  return args[0].toUpperCase();
}

function lowerBuiltin(args, _ctx, line) {
  need('LOWER', args, 1, 1, line);
  if (typeof args[0] !== 'string') throw new PseudocodeError('LOWER expects a string', line);
  return args[0].toLowerCase();
}

function substringBuiltin(args, ctx, line) {
  need('SUBSTRING', args, 2, 3, line);
  const text = args[0];
  if (typeof text !== 'string') throw new PseudocodeError('SUBSTRING expects a string', line);
  assertInteger(args[1], line, 'SUBSTRING start');
  const index = ctx.indexBase === 1 ? args[1] - 1 : args[1];
  if (index < 0 || index > text.length) {
    throw new PseudocodeError('SUBSTRING start is outside the string', line);
  }
  let end = text.length;
  if (args.length === 3) {
    assertInteger(args[2], line, 'SUBSTRING length');
    if (args[2] < 0) throw new PseudocodeError('SUBSTRING length must be zero or more', line);
    end = index + args[2];
  }
  return text.slice(index, Math.min(text.length, end));
}

function appendBuiltin(args, _ctx, line) {
  need('APPEND', args, 2, 2, line);
  if (!Array.isArray(args[0])) throw new PseudocodeError('APPEND expects an array', line);
  args[0].push(args[1]);
  return args[0];
}

function randomBuiltin(args, ctx, line) {
  if (args.length !== 0 && args.length !== 2) {
    throw new PseudocodeError('RANDOM expects no arguments, or a low and a high number', line);
  }
  const sample = ctx.random();
  if (typeof sample !== 'number' || !Number.isFinite(sample)) {
    throw new PseudocodeError('The random number source failed', line);
  }
  const unit = Math.min(Math.max(sample, 0), 0.999999999999);
  if (args.length === 0) return unit;
  assertInteger(args[0], line, 'RANDOM low');
  assertInteger(args[1], line, 'RANDOM high');
  if (args[0] > args[1]) throw new PseudocodeError('RANDOM low cannot be greater than high', line);
  return args[0] + Math.floor(unit * (args[1] - args[0] + 1));
}

function typeBuiltin(args, _ctx, line) {
  need('TYPE', args, 1, 1, line);
  return valueKind(args[0]);
}

export const BUILTIN_INFO = [
  { name: 'INT', signature: 'INT(value)', description: 'Convert a number or numeric text to an integer' },
  { name: 'FLOAT', signature: 'FLOAT(value)', description: 'Convert a number or numeric text to a number' },
  { name: 'STRING', signature: 'STRING(value)', description: 'Convert a value to text' },
  { name: 'BOOL', signature: 'BOOL(value)', description: 'Convert TRUE or FALSE text to a boolean' },
  { name: 'ABS', signature: 'ABS(value)', description: 'Absolute value' },
  { name: 'ROUND', signature: 'ROUND(value, digits)', description: 'Round a number' },
  { name: 'FLOOR', signature: 'FLOOR(value)', description: 'Round down' },
  { name: 'CEIL', signature: 'CEIL(value)', description: 'Round up' },
  { name: 'MIN', signature: 'MIN(a, b)', description: 'Smaller of two or more numbers' },
  { name: 'MAX', signature: 'MAX(a, b)', description: 'Larger of two or more numbers' },
  { name: 'LENGTH', signature: 'LENGTH(value)', description: 'Length of a string or array' },
  { name: 'LEN', signature: 'LEN(value)', description: 'Length of a string or array' },
  { name: 'UPPER', signature: 'UPPER(text)', description: 'Uppercase text' },
  { name: 'LOWER', signature: 'LOWER(text)', description: 'Lowercase text' },
  { name: 'SUBSTRING', signature: 'SUBSTRING(text, start, length)', description: 'Part of a string' },
  { name: 'APPEND', signature: 'APPEND(array, value)', description: 'Add a value to the end of an array' },
  { name: 'RANDOM', signature: 'RANDOM(low, high)', description: 'Random float, or a random integer from low to high' },
  { name: 'TYPE', signature: 'TYPE(value)', description: 'NUMBER, STRING, BOOLEAN, ARRAY, or NULL' },
];

const FUNCTIONS = {
  INT: intBuiltin,
  FLOAT: floatBuiltin,
  STRING: stringBuiltin,
  BOOL: boolBuiltin,
  ABS: absBuiltin,
  ROUND: roundBuiltin,
  FLOOR: floorBuiltin,
  CEIL: ceilBuiltin,
  MIN: (args, _ctx, line) => extreme('MIN', args, line, (value, best) => value < best),
  MAX: (args, _ctx, line) => extreme('MAX', args, line, (value, best) => value > best),
  LENGTH: lengthBuiltin,
  LEN: lengthBuiltin,
  UPPER: upperBuiltin,
  LOWER: lowerBuiltin,
  SUBSTRING: substringBuiltin,
  APPEND: appendBuiltin,
  RANDOM: randomBuiltin,
  TYPE: typeBuiltin,
};

export const BUILTINS = Object.fromEntries(
  BUILTIN_INFO.map((info) => [info.name, { ...info, fn: FUNCTIONS[info.name] }]),
);

export function normalizeBuiltins(builtins) {
  const map = Object.create(null);
  if (builtins == null) return map;
  if (typeof builtins !== 'object' || Array.isArray(builtins)) {
    throw new PseudocodeError('builtins must be an object of functions.');
  }
  for (const [name, fn] of Object.entries(builtins)) {
    if (typeof fn !== 'function') {
      throw new PseudocodeError(`Custom builtin "${name}" must be a function.`);
    }
    map[name.toUpperCase()] = fn;
  }
  return map;
}
