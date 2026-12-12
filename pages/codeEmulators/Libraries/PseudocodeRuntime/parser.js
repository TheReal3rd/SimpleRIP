import { resolveDialect } from './dialects.js';
import { PseudocodeError } from './errors.js';
import { tokenize } from './lexer.js';

const END_KEYWORD = {
  IF: 'IF',
  WHILE: 'WHILE',
  FOR: 'FOR',
  PROCEDURE: 'PROCEDURE',
  FUNCTION: 'FUNCTION',
  SUBROUTINE: 'SUBROUTINE',
};

const SINGLE_END = {
  IF: 'ENDIF',
  WHILE: 'ENDWHILE',
  FOR: 'ENDFOR',
  PROCEDURE: 'ENDPROCEDURE',
  FUNCTION: 'ENDFUNCTION',
  SUBROUTINE: 'ENDSUBROUTINE',
};

const COMPARISON = new Set(['EQ', 'NE', 'LT', 'GT', 'LE', 'GE']);

export function parse(source, dialect = 'simple') {
  const spec = typeof dialect === 'string' ? resolveDialect(dialect) : dialect;
  const tokens = tokenize(source, spec.keywords);
  return new Parser(tokens, spec).parseProgram();
}

class Parser {
  constructor(tokens, dialect) {
    this.tokens = tokens;
    this.dialect = dialect;
    this.pos = 0;
    this.depth = 0;
  }

  peek() {
    while (this.depth > 0 && this.tokens[this.pos].type === 'NEWLINE') this.pos += 1;
    return this.tokens[this.pos];
  }

  check(type) {
    return this.peek().type === type;
  }

  advance() {
    const token = this.peek();
    this.pos += 1;
    if (token.type === 'LPAREN' || token.type === 'LBRACK') this.depth += 1;
    if (token.type === 'RPAREN' || token.type === 'RBRACK') this.depth -= 1;
    return token;
  }

  expect(type) {
    const token = this.peek();
    if (token.type !== type) {
      throw new PseudocodeError(
        `Expected ${this.label(type)} but found ${this.describe(token)}`,
        token.line,
        token.column,
      );
    }
    return this.advance();
  }

  optional(type) {
    if (this.check(type)) this.advance();
  }

  skipSeparators() {
    while (this.check('NEWLINE') || this.check('SEMI')) this.advance();
  }

  label(type) {
    const names = {
      IDENT: 'a name',
      TO: 'TO',
      FROM: 'FROM',
      IN: 'IN',
      THEN: 'THEN',
      EQ: "'='",
      ARROW: "'←'",
    };
    return names[type] || type;
  }

  nextSolid(start) {
    let index = start;
    while (this.tokens[index]?.type === 'NEWLINE') index += 1;
    return this.tokens[index];
  }

  describe(token) {
    if (!token || token.type === 'EOF') return 'the end of the program';
    if (token.type === 'NEWLINE') return 'the end of the line';
    if (token.type === 'IDENT') return `"${token.value}"`;
    if (token.type === 'NUMBER') return String(token.value);
    if (token.type === 'STRING') return 'a string';
    const symbols = {
      EQ: "'='",
      ARROW: "'←'",
      PLUS: "'+'",
      MINUS: "'-'",
      STAR: "'*'",
      SLASH: "'/'",
      COMMA: "','",
      SEMI: "';'",
      LPAREN: "'('",
      RPAREN: "')'",
      LBRACK: "'['",
      RBRACK: "']'",
      AMP: "'&'",
      CARET: "'^'",
      COLON: "':'",
      DOT: "'.'",
      LT: "'<'",
      GT: "'>'",
      LE: "'<='",
      GE: "'>='",
      NE: "'<>'",
    };
    if (symbols[token.type]) return symbols[token.type];
    if (typeof token.value === 'string' && token.value) return token.value;
    return token.type;
  }

  atBoundary() {
    const type = this.peek().type;
    return type === 'NEWLINE' || type === 'SEMI' || type === 'EOF';
  }

  isElseIf() {
    if (this.check('ELSEIF')) return true;
    if (!this.check('ELSE')) return false;
    const next = this.tokens[this.pos + 1];
    return Boolean(next && next.type === 'IF' && next.line === this.peek().line);
  }

  isStopper(kind) {
    const token = this.peek();
    if (token.type === SINGLE_END[kind]) return true;
    if (kind === 'IF' && (token.type === 'ELSE' || token.type === 'ELSEIF')) return true;
    if (kind === 'REPEAT' && token.type === 'UNTIL') return true;
    if (kind === 'FOR' && this.dialect.nextFor && token.type === 'NEXT') return true;
    if (token.type === 'END') {
      if (this.nextSolid(this.pos + 1)?.type === END_KEYWORD[kind]) return true;
      if (this.dialect.bareEnd && this.endIsBare()) return true;
    }
    return false;
  }

  endIsBare() {
    const next = this.nextSolid(this.pos + 1);
    if (!next || next.type === 'EOF') return true;
    return !['IF', 'WHILE', 'FOR', 'PROCEDURE', 'FUNCTION', 'SUBROUTINE'].includes(next.type);
  }

  parseProgram() {
    const body = [];
    this.skipSeparators();
    while (!this.check('EOF')) {
      body.push(this.parseStatement());
      this.skipSeparators();
    }
    return { type: 'program', body };
  }

  parseBlock(kind) {
    const body = [];
    this.skipSeparators();
    while (!this.check('EOF') && !this.isStopper(kind)) {
      const start = this.pos;
      body.push(this.parseStatement());
      if (this.pos === start) {
        const token = this.peek();
        throw new PseudocodeError('Expected a statement', token.line, token.column);
      }
      this.skipSeparators();
    }
    return body;
  }

  parseStatement() {
    const token = this.peek();
    switch (token.type) {
      case 'SET':
        return this.parseSet();
      case 'OUTPUT':
        return this.parseOutput();
      case 'INPUT':
        return this.parseInputStatement();
      case 'IF':
        return this.parseIf();
      case 'WHILE':
        return this.parseWhile();
      case 'REPEAT':
        return this.parseRepeat();
      case 'FOR':
        return this.parseFor();
      case 'PROCEDURE':
        return this.parseRoutine('procedure');
      case 'FUNCTION':
        return this.parseRoutine('function');
      case 'RETURN':
        return this.parseReturn();
      case 'CALL':
        return this.parseCall();
      case 'BREAK':
        this.advance();
        return { type: 'break', line: token.line, column: token.column };
      case 'CONTINUE':
        this.advance();
        return { type: 'continue', line: token.line, column: token.column };
      case 'DECLARE':
        return this.parseDeclare();
      case 'GLOBAL':
        return this.parseGlobal();
      case 'CONSTANT':
        return this.parseConstant();
      case 'SWITCH':
        return this.parseSwitch();
      case 'CASE':
        return this.parseCaseOf();
      case 'BEGIN':
        this.advance();
        return { type: 'noop', line: token.line, column: token.column };
      case 'SUBROUTINE':
        return this.parseRoutine('subroutine');
      case 'IDENT':
        return this.parseIdentStatement();
      case 'END':
        if (this.dialect.bareEnd && this.endIsBare()) {
          this.advance();
          return { type: 'noop', line: token.line, column: token.column };
        }
        throw new PseudocodeError(`Unexpected ${this.describe(token)}`, token.line, token.column);
      case 'ENDIF':
      case 'ENDWHILE':
      case 'ENDFOR':
      case 'ENDPROCEDURE':
      case 'ENDFUNCTION':
      case 'ELSE':
      case 'ELSEIF':
      case 'UNTIL':
        throw new PseudocodeError(`Unexpected ${this.describe(token)}`, token.line, token.column);
      default:
        throw new PseudocodeError(
          `Expected a statement but found ${this.describe(token)}`,
          token.line,
          token.column,
        );
    }
  }

  parseSet() {
    const token = this.expect('SET');
    const target = this.parseTarget();
    this.expect('TO');
    return { type: 'assign', target, value: this.parseExpr(), line: token.line, column: token.column };
  }

  assignsWithEquals() {
    return this.dialect.equalsAssigns && this.check('EQ') && this.peek().value === '=';
  }

  parseIdentStatement() {
    const target = this.parseTarget();
    if (this.check('ARROW') || this.assignsWithEquals()) {
      this.advance();
      return { type: 'assign', target, value: this.parseExpr(), line: target.line, column: target.column };
    }
    if (this.check('EQ') && this.peek().value === '=' && !this.dialect.equalsAssigns) {
      throw new PseudocodeError(
        'This standard assigns with ←. = compares.',
        target.line,
        target.column,
      );
    }
    if (target.indices.length === 0 && this.check('LPAREN')) {
      return {
        type: 'callStmt',
        name: target.name,
        args: this.parseArgs(),
        line: target.line,
        column: target.column,
      };
    }
    throw new PseudocodeError(
      `Expected an assignment or a procedure call after "${target.name}"`,
      target.line,
      target.column,
    );
  }

  parseTarget() {
    const name = this.expect('IDENT');
    const indices = [];
    while (this.check('LBRACK')) {
      this.expect('LBRACK');
      indices.push(this.parseExpr());
      while (this.check('COMMA')) {
        this.advance();
        indices.push(this.parseExpr());
      }
      this.expect('RBRACK');
    }
    return { name: name.value, indices, line: name.line, column: name.column };
  }

  parseOutput() {
    const token = this.expect('OUTPUT');
    const args = [];
    if (!this.atBoundary() && !this.isBlockWord(this.peek())) {
      args.push(this.parseExpr());
      while (this.check('COMMA')) {
        this.advance();
        args.push(this.parseExpr());
      }
    }
    return { type: 'output', args, line: token.line, column: token.column };
  }

  isBlockWord(token) {
    return ['END', 'ENDIF', 'ENDWHILE', 'ENDFOR', 'ENDPROCEDURE', 'ENDFUNCTION', 'ELSE', 'ELSEIF', 'UNTIL']
      .includes(token.type);
  }

  parseInputStatement() {
    const token = this.expect('INPUT');
    if (this.check('LPAREN')) {
      const prompt = this.parseInputPrompt();
      return { type: 'callStmt', name: 'INPUT', args: [prompt], line: token.line, builtinInput: true };
    }
    let prompt = null;
    if (this.check('STRING')) prompt = this.advance().value;
    if (prompt !== null) this.optional('COMMA');
    const name = this.expect('IDENT');
    return {
      type: 'inputStmt',
      name: name.value,
      prompt,
      line: token.line,
      column: token.column,
    };
  }

  parseInputPrompt() {
    this.expect('LPAREN');
    let prompt = { type: 'string', value: '', line: this.peek().line };
    if (!this.check('RPAREN')) prompt = this.parseExpr();
    this.expect('RPAREN');
    return prompt;
  }

  parseIf() {
    const token = this.expect('IF');
    const branches = [];
    const first = this.parseExpr();
    this.optional('THEN');
    branches.push({ cond: first, body: this.parseBlock('IF') });
    while (this.isElseIf()) {
      if (this.check('ELSEIF')) this.advance();
      else {
        this.advance();
        this.expect('IF');
      }
      const cond = this.parseExpr();
      this.optional('THEN');
      branches.push({ cond, body: this.parseBlock('IF') });
    }
    let elseBody = null;
    if (this.check('ELSE')) {
      this.advance();
      this.optional('THEN');
      elseBody = this.parseBlock('IF');
    }
    this.consumeEnd('IF');
    return { type: 'if', branches, elseBody, line: token.line, column: token.column };
  }

  parseWhile() {
    const token = this.expect('WHILE');
    const cond = this.parseExpr();
    this.optional('THEN');
    this.optional('DO');
    const body = this.parseBlock('WHILE');
    this.consumeEnd('WHILE');
    return { type: 'while', cond, body, line: token.line, column: token.column };
  }

  parseRepeat() {
    const token = this.expect('REPEAT');
    const body = this.parseBlock('REPEAT');
    this.expect('UNTIL');
    const cond = this.parseExpr();
    return { type: 'repeat', body, cond, line: token.line, column: token.column };
  }

  parseFor() {
    const token = this.expect('FOR');
    if (this.check('EACH')) {
      this.advance();
      const name = this.expect('IDENT');
      this.expect('IN');
      const collection = this.parseExpr();
      const body = this.parseBlock('FOR');
      this.consumeEnd('FOR');
      return {
        type: 'forEach',
        name: name.value,
        collection,
        body,
        line: token.line,
        column: token.column,
      };
    }
    const name = this.expect('IDENT');
    if (this.check('FROM') || this.check('ARROW') || this.assignsWithEquals()) {
      this.advance();
    } else if (this.check('EQ') && this.peek().value === '=' && !this.dialect.equalsAssigns) {
      throw new PseudocodeError(
        'This standard writes FOR name ← start TO end.',
        name.line,
        name.column,
      );
    } else {
      const found = this.peek();
      throw new PseudocodeError(`Expected FROM but found ${this.describe(found)}`, found.line, found.column);
    }
    const start = this.parseExpr();
    this.expect('TO');
    const end = this.parseExpr();
    let step = null;
    if (this.check('STEP')) {
      this.advance();
      step = this.parseExpr();
    }
    const body = this.parseBlock('FOR');
    this.consumeEnd('FOR', name.value);
    return { type: 'for', name: name.value, start, end, step, body, line: token.line, column: token.column };
  }

  parseRoutine(type) {
    const keyword = type === 'function' ? 'FUNCTION' : type === 'subroutine' ? 'SUBROUTINE' : 'PROCEDURE';
    const token = this.expect(keyword);
    const name = this.expect('IDENT');
    const params = this.check('LPAREN') ? this.parseParams() : [];
    if (this.check('RETURNS')) {
      this.advance();
      this.expect('IDENT');
    }
    const body = this.parseBlock(keyword);
    this.consumeEnd(keyword);
    return { type, name: name.value, params, body, line: token.line, column: token.column };
  }

  parseParams() {
    this.expect('LPAREN');
    const params = [];
    if (!this.check('RPAREN')) {
      params.push(this.parseParam());
      while (this.check('COMMA')) {
        this.advance();
        if (this.check('RPAREN')) break;
        const param = this.parseParam();
        if (params.some((item) => item.name === param.name)) {
          throw new PseudocodeError(
            `Parameter "${param.name}" is listed twice`,
            param.line,
            param.column,
          );
        }
        params.push(param);
      }
    }
    this.expect('RPAREN');
    return params;
  }

  parseParam() {
    let byRef = false;
    if (this.check('BYREF')) {
      byRef = true;
      this.advance();
    } else if (this.check('BYVAL')) this.advance();
    const name = this.expect('IDENT');
    if (this.check('COLON')) {
      this.advance();
      this.expect('IDENT');
    }
    return { name: name.value, byRef, line: name.line, column: name.column };
  }

  parseReturn() {
    const token = this.expect('RETURN');
    if (this.atBoundary() || this.isBlockWord(this.peek())) {
      return { type: 'return', value: null, line: token.line, column: token.column };
    }
    return { type: 'return', value: this.parseExpr(), line: token.line, column: token.column };
  }

  parseCall() {
    const token = this.expect('CALL');
    const name = this.expect('IDENT');
    const args = this.check('LPAREN') ? this.parseArgs() : [];
    return { type: 'callStmt', name: name.value, args, line: token.line, column: token.column };
  }

  parseDeclare() {
    const token = this.expect('DECLARE');
    const name = this.expect('IDENT');
    let typeName = null;
    let arrayLength = null;
    let dimensions = null;
    if (this.check('AS') || this.check('COLON')) {
      this.advance();
      if (this.check('ARRAY')) {
        this.advance();
        typeName = 'ARRAY';
        if (this.check('LBRACK')) dimensions = this.parseArrayBounds();
        else if (this.check('OF')) {
          this.advance();
          arrayLength = this.parseExpr();
        }
      } else {
        const typeToken = this.expect('IDENT');
        typeName = typeToken.value.toUpperCase();
      }
    }
    return {
      type: 'declare',
      name: name.value,
      typeName,
      arrayLength,
      dimensions,
      line: token.line,
      column: token.column,
    };
  }

  parseArrayBounds() {
    this.expect('LBRACK');
    const dimensions = [this.parseBound()];
    while (this.check('COMMA')) {
      this.advance();
      dimensions.push(this.parseBound());
    }
    this.expect('RBRACK');
    if (this.check('OF')) {
      this.advance();
      this.expect('IDENT');
    }
    return dimensions;
  }

  parseBound() {
    const low = this.parseExpr();
    this.expect('COLON');
    const high = this.parseExpr();
    return { low, high };
  }

  parseGlobal() {
    const token = this.expect('GLOBAL');
    const target = this.parseTarget();
    if (!this.check('ARROW') && !this.assignsWithEquals()) {
      throw new PseudocodeError('Expected = after the global name', token.line, token.column);
    }
    this.advance();
    return {
      type: 'assign',
      target,
      value: this.parseExpr(),
      scope: 'global',
      line: token.line,
      column: token.column,
    };
  }

  parseConstant() {
    const token = this.expect('CONSTANT');
    const name = this.expect('IDENT');
    if (!this.check('EQ') && !this.check('ARROW')) {
      throw new PseudocodeError('Expected = or ← after the constant name', name.line, name.column);
    }
    this.advance();
    return { type: 'constant', name: name.value, value: this.parseExpr(), line: token.line, column: token.column };
  }

  parseSwitch() {
    const token = this.expect('SWITCH');
    const expr = this.parseExpr();
    this.optional('COLON');
    const cases = [];
    let defaultBody = null;
    this.skipSeparators();
    while (!this.check('ENDSWITCH') && !this.check('EOF')) {
      if (this.check('DEFAULT')) {
        this.advance();
        this.optional('COLON');
        defaultBody = this.parseUntil('CASE', 'DEFAULT', 'ENDSWITCH');
        break;
      }
      this.expect('CASE');
      const value = this.parseExpr();
      this.optional('COLON');
      cases.push({ value, body: this.parseUntil('CASE', 'DEFAULT', 'ENDSWITCH') });
      this.skipSeparators();
    }
    this.expect('ENDSWITCH');
    return { type: 'switch', expr, cases, defaultBody, line: token.line, column: token.column };
  }

  parseCaseOf() {
    const token = this.expect('CASE');
    this.expect('OF');
    const expr = this.parseExpr();
    const cases = [];
    let otherwise = null;
    this.skipSeparators();
    while (!this.check('ENDCASE') && !this.check('EOF')) {
      if (this.check('OTHERWISE')) {
        this.advance();
        this.optional('COLON');
        otherwise = this.parseCaseBody();
        break;
      }
      const low = this.parseExpr();
      let high = null;
      if (this.check('TO')) {
        this.advance();
        high = this.parseExpr();
      }
      this.optional('COLON');
      cases.push({ low, high, body: this.parseCaseBody() });
      this.skipSeparators();
    }
    this.expect('ENDCASE');
    return { type: 'case', expr, cases, otherwise, line: token.line, column: token.column };
  }

  parseUntil(...stoppers) {
    const body = [];
    this.skipSeparators();
    while (!this.check('EOF') && !stoppers.some((type) => this.check(type))) {
      body.push(this.parseStatement());
      this.skipSeparators();
    }
    return body;
  }

  parseCaseBody() {
    const body = [];
    this.skipSeparators();
    while (!this.check('EOF') && !this.check('ENDCASE') && !this.check('OTHERWISE') && !this.looksLikeCaseLabel()) {
      body.push(this.parseStatement());
      this.skipSeparators();
    }
    return body;
  }

  looksLikeCaseLabel() {
    const token = this.peek();
    if (!['STRING', 'NUMBER', 'IDENT', 'TRUE', 'FALSE'].includes(token.type)) return false;
    const next = this.tokens[this.pos + 1];
    return Boolean(next && (next.type === 'COLON' || next.type === 'TO'));
  }

  consumeEnd(kind, name) {
    const closing = this.dialect.nextFor && kind === 'FOR' ? `NEXT ${name || ''}`.trim() : `END ${END_KEYWORD[kind]}`;
    if (kind === 'FOR' && this.dialect.nextFor && this.check('NEXT')) {
      this.advance();
      if (this.check('IDENT')) {
        const ident = this.advance();
        if (name && !this.sameName(ident.value, name)) {
          throw new PseudocodeError(
            `Expected NEXT ${name} but found ${ident.value}`,
            ident.line,
            ident.column,
          );
        }
      }
      return;
    }
    if (this.check(SINGLE_END[kind])) {
      this.advance();
      return;
    }
    if (this.dialect.bareEnd && this.check('END') && this.endIsBare()) {
      this.advance();
      return;
    }
    if (!this.check('END')) {
      const token = this.peek();
      throw new PseudocodeError(
        `Expected ${closing} but found ${this.describe(token)}`,
        token.line,
        token.column,
      );
    }
    this.advance();
    this.skipSeparators();
    if (!this.check(END_KEYWORD[kind])) {
      const token = this.peek();
      throw new PseudocodeError(
        `Expected ${closing} but found ${this.describe(token)}`,
        token.line,
        token.column,
      );
    }
    this.advance();
  }

  sameName(left, right) {
    if (this.dialect.caseInsensitiveNames) return left.toLowerCase() === right.toLowerCase();
    return left === right;
  }

  parseExpr() {
    return this.parseOr();
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.check('OR')) {
      const token = this.advance();
      const right = this.parseAnd();
      left = { type: 'binary', op: 'OR', left, right, line: token.line, column: token.column };
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.check('AND')) {
      const token = this.advance();
      const right = this.parseNot();
      left = { type: 'binary', op: 'AND', left, right, line: token.line, column: token.column };
    }
    return left;
  }

  parseNot() {
    if (!this.check('NOT')) return this.parseComparison();
    const token = this.advance();
    return {
      type: 'unary',
      op: 'NOT',
      expr: this.parseNot(),
      line: token.line,
      column: token.column,
    };
  }

  parseComparison() {
    const first = this.parseAdd();
    const operators = [];
    const operands = [first];
    while (COMPARISON.has(this.peek().type)) {
      const operator = this.peek();
      if (operator.type === 'EQ' && operator.value === '=' && !this.dialect.equalsCompares) {
        throw new PseudocodeError('This standard compares with ==. = assigns.', operator.line, operator.column);
      }
      operators.push(operator.type);
      this.advance();
      operands.push(this.parseAdd());
    }
    if (operators.length === 0) return first;
    if (operators.length === 1) {
      return {
        type: 'binary',
        op: operators[0],
        left: operands[0],
        right: operands[1],
        line: first.line,
      };
    }
    return { type: 'chain', operators, operands, line: first.line };
  }

  parseAdd() {
    let left = this.parseTerm();
    while (this.check('PLUS') || this.check('MINUS') || this.check('AMP')) {
      const token = this.advance();
      const right = this.parseTerm();
      left = { type: 'binary', op: token.type, left, right, line: token.line, column: token.column };
    }
    return left;
  }

  parseTerm() {
    let left = this.parseUnary();
    while (this.check('STAR') || this.check('SLASH') || this.check('MOD') || this.check('DIV')) {
      const token = this.advance();
      const right = this.parseUnary();
      left = { type: 'binary', op: token.type, left, right, line: token.line, column: token.column };
    }
    return left;
  }

  parseUnary() {
    if (!this.check('MINUS') && !this.check('PLUS')) return this.parsePower();
    const token = this.advance();
    return {
      type: 'unary',
      op: token.type,
      expr: this.parseUnary(),
      line: token.line,
      column: token.column,
    };
  }

  parsePower() {
    const left = this.parsePrimary();
    if (!this.check('CARET')) return left;
    const token = this.advance();
    const right = this.parseUnary();
    return { type: 'binary', op: 'CARET', left, right, line: token.line, column: token.column };
  }

  parsePrimary() {
    const token = this.peek();
    let expr;
    if (token.type === 'NUMBER') {
      this.advance();
      expr = { type: 'number', value: token.value, line: token.line, column: token.column };
    } else if (token.type === 'STRING') {
      this.advance();
      expr = { type: 'string', value: token.value, line: token.line, column: token.column };
    } else if (token.type === 'TRUE' || token.type === 'FALSE') {
      this.advance();
      expr = { type: 'boolean', value: token.type === 'TRUE', line: token.line, column: token.column };
    } else if (token.type === 'NULL') {
      this.advance();
      expr = { type: 'null', line: token.line, column: token.column };
    } else if (token.type === 'USERINPUT') {
      this.advance();
      const prompt = this.check('LPAREN')
        ? this.parseInputPrompt()
        : { type: 'string', value: '', line: token.line, column: token.column };
      expr = { type: 'inputExpr', prompt, line: token.line, column: token.column };
    } else if (token.type === 'INPUT') {
      this.advance();
      if (!this.check('LPAREN')) {
        throw new PseudocodeError(
          'Expected \'(\' after INPUT. Use INPUT("prompt") or INPUT name.',
          token.line,
          token.column,
        );
      }
      expr = { type: 'inputExpr', prompt: this.parseInputPrompt(), line: token.line, column: token.column };
    } else if (token.type === 'IDENT') {
      this.advance();
      expr = { type: 'var', name: token.value, line: token.line, column: token.column };
    } else if (token.type === 'LPAREN') {
      this.advance();
      expr = this.parseExpr();
      this.expect('RPAREN');
    } else if (token.type === 'LBRACK') {
      expr = this.parseArray(token);
    } else {
      throw new PseudocodeError(
        `Expected a value but found ${this.describe(token)}`,
        token.line,
        token.column,
      );
    }

    while (this.check('LPAREN') || this.check('LBRACK') || this.check('DOT')) {
      if (this.check('DOT')) {
        const dot = this.advance();
        const member = this.expect('IDENT');
        const args = this.check('LPAREN') ? this.parseArgs() : null;
        expr = {
          type: 'member',
          object: expr,
          name: member.value,
          args,
          line: dot.line,
          column: dot.column,
        };
      } else if (this.check('LPAREN')) {
        if (expr.type !== 'var') {
          throw new PseudocodeError('Only a function name can be called', expr.line, expr.column);
        }
        expr = {
          type: 'callExpr',
          name: expr.name,
          args: this.parseArgs(),
          line: expr.line,
          column: expr.column,
        };
      } else {
        const bracket = this.expect('LBRACK');
        const indexes = [this.parseExpr()];
        while (this.check('COMMA')) {
          this.advance();
          indexes.push(this.parseExpr());
        }
        this.expect('RBRACK');
        for (const index of indexes) {
          expr = { type: 'index', object: expr, index, line: bracket.line, column: bracket.column };
        }
      }
    }
    return expr;
  }

  parseArray(token) {
    this.expect('LBRACK');
    const elements = [];
    if (!this.check('RBRACK')) {
      elements.push(this.parseExpr());
      while (this.check('COMMA')) {
        this.advance();
        if (this.check('RBRACK')) break;
        elements.push(this.parseExpr());
      }
    }
    this.expect('RBRACK');
    return { type: 'array', elements, line: token.line, column: token.column };
  }

  parseArgs() {
    this.expect('LPAREN');
    const args = [];
    if (!this.check('RPAREN')) {
      args.push(this.parseExpr());
      while (this.check('COMMA')) {
        this.advance();
        if (this.check('RPAREN')) break;
        args.push(this.parseExpr());
      }
    }
    this.expect('RPAREN');
    return args;
  }
}
