import { PseudocodeError } from './errors.js';

const KEYWORDS = {
  SET: 'SET',
  TO: 'TO',
  OUTPUT: 'OUTPUT',
  PRINT: 'OUTPUT',
  DISPLAY: 'OUTPUT',
  INPUT: 'INPUT',
  READ: 'INPUT',
  IF: 'IF',
  THEN: 'THEN',
  ELSE: 'ELSE',
  ELSEIF: 'ELSEIF',
  ELIF: 'ELSEIF',
  WHILE: 'WHILE',
  DO: 'DO',
  REPEAT: 'REPEAT',
  UNTIL: 'UNTIL',
  FOR: 'FOR',
  FROM: 'FROM',
  EACH: 'EACH',
  IN: 'IN',
  STEP: 'STEP',
  END: 'END',
  ENDIF: 'ENDIF',
  ENDWHILE: 'ENDWHILE',
  ENDFOR: 'ENDFOR',
  ENDPROCEDURE: 'ENDPROCEDURE',
  ENDFUNCTION: 'ENDFUNCTION',
  PROCEDURE: 'PROCEDURE',
  FUNCTION: 'FUNCTION',
  RETURN: 'RETURN',
  CALL: 'CALL',
  BREAK: 'BREAK',
  CONTINUE: 'CONTINUE',
  DECLARE: 'DECLARE',
  AS: 'AS',
  ARRAY: 'ARRAY',
  OF: 'OF',
  TRUE: 'TRUE',
  FALSE: 'FALSE',
  NULL: 'NULL',
  NOTHING: 'NULL',
  AND: 'AND',
  OR: 'OR',
  NOT: 'NOT',
  MOD: 'MOD',
  DIV: 'DIV',
};

const EXTRA_KEYWORDS = {
  GLOBAL: 'GLOBAL',
  NEXT: 'NEXT',
  SWITCH: 'SWITCH',
  CASE: 'CASE',
  DEFAULT: 'DEFAULT',
  ENDSWITCH: 'ENDSWITCH',
  SUBROUTINE: 'SUBROUTINE',
  ENDSUBROUTINE: 'ENDSUBROUTINE',
  USERINPUT: 'USERINPUT',
  CONSTANT: 'CONSTANT',
  OTHERWISE: 'OTHERWISE',
  ENDCASE: 'ENDCASE',
  RETURNS: 'RETURNS',
  BYVAL: 'BYVAL',
  BYREF: 'BYREF',
  BEGIN: 'BEGIN',
};

export const KEYWORD_WORDS = Object.keys({ ...KEYWORDS, ...EXTRA_KEYWORDS });

const UNICODE_OPERATORS = {
  '←': 'ARROW',
  '≠': 'NE',
  '≤': 'LE',
  '≥': 'GE',
  '×': 'STAR',
  '÷': 'SLASH',
};

const ESCAPES = {
  n: '\n',
  t: '\t',
  '\\': '\\',
  '"': '"',
  "'": "'",
};

function isIdentStart(char) {
  return /[\p{L}_]/u.test(char);
}

function isIdentPart(char) {
  return /[\p{L}\p{N}_]/u.test(char);
}

function isDigit(char) {
  return char >= '0' && char <= '9';
}

export function tokenize(source, extraKeywords = null) {
  if (typeof source !== 'string') {
    throw new PseudocodeError('Pseudocode must be a string.');
  }
  const keywords = extraKeywords ? { ...KEYWORDS, ...extraKeywords } : KEYWORDS;

  const text = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const tokens = [];
  let index = 0;
  let line = 1;
  let column = 1;

  function peek(offset = 0) {
    return text[index + offset];
  }

  function advance() {
    const char = text[index];
    index += 1;
    if (char === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return char;
  }

  function push(type, value, tokenLine, tokenColumn) {
    tokens.push({ type, value, line: tokenLine, column: tokenColumn });
  }

  while (index < text.length) {
    const char = peek();
    const tokenLine = line;
    const tokenColumn = column;

    if (char === ' ' || char === '\t') {
      advance();
      continue;
    }

    if (char === '\n') {
      push('NEWLINE', '\n', tokenLine, tokenColumn);
      advance();
      continue;
    }

    if (char === '#' || (char === '/' && peek(1) === '/')) {
      while (index < text.length && peek() !== '\n') advance();
      continue;
    }

    if (char === '/' && peek(1) === '*') {
      advance();
      advance();
      while (index < text.length && !(peek() === '*' && peek(1) === '/')) advance();
      if (index >= text.length) {
        throw new PseudocodeError('Unterminated block comment', tokenLine, tokenColumn);
      }
      advance();
      advance();
      continue;
    }

    if (char === '"' || char === "'") {
      const quote = advance();
      let value = '';
      while (index < text.length && peek() !== quote) {
        if (peek() === '\n') break;
        if (peek() === '\\') {
          advance();
          const escaped = peek();
          if (escaped === undefined || !(escaped in ESCAPES)) {
            throw new PseudocodeError(
              `Unknown escape sequence \\${escaped ?? ''}`,
              line,
              column,
            );
          }
          value += ESCAPES[advance()];
          continue;
        }
        value += advance();
      }
      if (peek() !== quote) {
        throw new PseudocodeError('Unterminated string', tokenLine, tokenColumn);
      }
      advance();
      push('STRING', value, tokenLine, tokenColumn);
      continue;
    }

    if (isDigit(char) || (char === '.' && isDigit(peek(1)))) {
      let raw = '';
      if (char === '.') raw += advance();
      while (isDigit(peek())) raw += advance();
      if (peek() === '.' && peek(1) !== '.') {
        raw += advance();
        while (isDigit(peek())) raw += advance();
      }
      if (/^\d+$/.test(raw) && raw.length > 15) {
        throw new PseudocodeError('Number is too large', tokenLine, tokenColumn);
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new PseudocodeError('Number is too large', tokenLine, tokenColumn);
      }
      push('NUMBER', value, tokenLine, tokenColumn);
      continue;
    }

    if (UNICODE_OPERATORS[char]) {
      push(UNICODE_OPERATORS[char], char, tokenLine, tokenColumn);
      advance();
      continue;
    }

    if (isIdentStart(char)) {
      let raw = '';
      while (index < text.length && isIdentPart(peek())) raw += advance();
      const split = raw.match(/^([A-Za-z_]+)(\d+)$/);
      const splitKeyword = split ? keywords[split[1].toUpperCase()] : null;
      const keyword = keywords[raw.toUpperCase()];
      if (keyword) push(keyword, keyword, tokenLine, tokenColumn);
      else if (splitKeyword) {
        push(splitKeyword, splitKeyword, tokenLine, tokenColumn);
        push('NUMBER', Number(split[2]), tokenLine, tokenColumn + split[1].length);
      } else push('IDENT', raw, tokenLine, tokenColumn);
      continue;
    }

    const two = char + (peek(1) || '');
    const twoChar = {
      '<-': 'ARROW',
      '<=': 'LE',
      '>=': 'GE',
      '<>': 'NE',
      '!=': 'NE',
      '==': 'EQ',
    }[two];
    if (twoChar) {
      push(twoChar, two, tokenLine, tokenColumn);
      advance();
      advance();
      continue;
    }

    const oneChar = {
      '=': 'EQ',
      '<': 'LT',
      '>': 'GT',
      '+': 'PLUS',
      '-': 'MINUS',
      '*': 'STAR',
      '/': 'SLASH',
      '&': 'AMP',
      '^': 'CARET',
      '(': 'LPAREN',
      ')': 'RPAREN',
      '[': 'LBRACK',
      ']': 'RBRACK',
      ',': 'COMMA',
      ';': 'SEMI',
      ':': 'COLON',
      '.': 'DOT',
    }[char];
    if (oneChar) {
      push(oneChar, char, tokenLine, tokenColumn);
      advance();
      continue;
    }

    throw new PseudocodeError(`Unexpected character "${char}"`, tokenLine, tokenColumn);
  }

  tokens.push({ type: 'EOF', value: '', line, column });
  return tokens;
}
