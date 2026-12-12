export class PseudocodeError extends Error {
  constructor(message, line, column) {
    let text = message;
    if (line) {
      text = column
        ? `Line ${line}, column ${column}: ${message}`
        : `Line ${line}: ${message}`;
    }
    super(text);
    this.name = 'PseudocodeError';
    this.line = line ?? null;
    this.column = column ?? null;
  }
}

export class ExecutionStopped extends PseudocodeError {
  constructor() {
    super('Execution stopped.');
    this.name = 'ExecutionStopped';
  }
}
