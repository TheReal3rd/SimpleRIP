import { normalizeBuiltins } from './builtins.js';
import { resolveDialect } from './dialects.js';
import { PseudocodeError } from './errors.js';
import { run } from './interpreter.js';
import { parse } from './parser.js';

/**
 * Run a pseudocode program.
 *
 * Each OUTPUT becomes one string in `output`, without a trailing newline.
 * `variables` is a snapshot of the global names after the program finishes.
 * Array values in that snapshot are the same arrays the program used.
 *
 * @param {string} source
 * @param {object} [options]
 * @param {string[] | ((prompt: string) => string | Promise<string>)} [options.input]
 * @param {(line: string) => void | Promise<void>} [options.output]
 * @param {number} [options.maxSteps]
 * @param {number} [options.maxCallDepth]
 * @param {'simple' | 'ocr' | 'aqa' | 'cambridge' | 'bcs'} [options.dialect]
 * @param {0 | 1} [options.indexBase]
 * @param {Record<string, (args: unknown[]) => unknown>} [options.builtins]
 * @param {() => number} [options.random]
 * @param {{ aborted?: boolean }} [options.control]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.yieldEvery]
 * @returns {Promise<{ output: string[], steps: number, variables: Record<string, unknown> }>}
 */
export async function execute(source, options = {}) {
  if (typeof source !== 'string') throw new PseudocodeError('Pseudocode must be a string.');
  if (options.indexBase !== undefined && options.indexBase !== 0 && options.indexBase !== 1) {
    throw new PseudocodeError('indexBase must be 0 or 1.');
  }
  if (options.random !== undefined && typeof options.random !== 'function') {
    throw new PseudocodeError('random must be a function.');
  }

  const outputLines = [];
  const output = async (text) => {
    const line = text == null ? '' : String(text);
    outputLines.push(line);
    if (typeof options.output === 'function') await options.output(line);
  };

  let input;
  if (Array.isArray(options.input)) {
    const queue = options.input.slice();
    input = async () => {
      if (queue.length === 0) {
        throw new PseudocodeError('The program asked for input, but no more input was provided.');
      }
      const next = queue.shift();
      return next == null ? '' : String(next);
    };
  } else if (typeof options.input === 'function') {
    input = async (prompt) => {
      const value = await options.input(prompt);
      return value == null ? '' : String(value);
    };
  } else {
    input = async () => {
      throw new PseudocodeError('The program asked for input, but no input was provided.');
    };
  }

  const dialect = resolveDialect(options.dialect);
  const program = parse(source, dialect);
  const ctx = await run(program, {
    ...options,
    dialect,
    indexBase: options.indexBase === undefined ? dialect.indexBase : options.indexBase,
    output,
    input,
    customBuiltins: normalizeBuiltins(options.builtins),
  });

  return {
    output: outputLines,
    steps: ctx.steps,
    variables: ctx.env.snapshot(),
  };
}
