import { execute } from './execute.js';

const pending = new Map();

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'input-response') {
    const resolve = pending.get(msg.id);
    if (resolve) {
      pending.delete(msg.id);
      resolve(msg.value);
    }
    return;
  }

  if (msg.type !== 'run') return;

  try {
    const result = await execute(msg.code, {
      maxSteps: msg.maxSteps,
      indexBase: msg.indexBase,
      dialect: msg.dialect,
      input: (prompt) => new Promise((resolve) => {
        const id = Math.random().toString(36).slice(2);
        pending.set(id, resolve);
        self.postMessage({ type: 'input-request', id, prompt: prompt ?? '' });
      }),
      output: (text) => self.postMessage({ type: 'output', text }),
    });
    self.postMessage({ type: 'done', steps: result.steps });
  } catch (error) {
    self.postMessage({
      type: 'error',
      text: error?.message ? error.message : String(error),
      line: Number.isInteger(error?.line) ? error.line : null,
    });
    self.postMessage({ type: 'done', steps: null });
  }
};
