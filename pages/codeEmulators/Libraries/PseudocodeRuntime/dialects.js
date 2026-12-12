import { PseudocodeError } from './errors.js';

const OCR_KEYWORDS = {
  GLOBAL: 'GLOBAL',
  NEXT: 'NEXT',
  SWITCH: 'SWITCH',
  CASE: 'CASE',
  DEFAULT: 'DEFAULT',
  ENDSWITCH: 'ENDSWITCH',
};

const AQA_KEYWORDS = {
  SUBROUTINE: 'SUBROUTINE',
  ENDSUBROUTINE: 'ENDSUBROUTINE',
  USERINPUT: 'USERINPUT',
  CONSTANT: 'CONSTANT',
};

const CAMBRIDGE_KEYWORDS = {
  NEXT: 'NEXT',
  CASE: 'CASE',
  OTHERWISE: 'OTHERWISE',
  ENDCASE: 'ENDCASE',
  CONSTANT: 'CONSTANT',
  RETURNS: 'RETURNS',
  BYVAL: 'BYVAL',
  BYREF: 'BYREF',
};

const BCS_KEYWORDS = {
  NEXT: 'NEXT',
  BEGIN: 'BEGIN',
};

export const DIALECTS = {
  simple: {
    id: 'simple',
    label: 'Simple',
    indexBase: 0,
    equalsAssigns: true,
    equalsCompares: true,
    localAssignments: false,
    caseInsensitiveNames: false,
    nextFor: false,
    bareEnd: false,
    keywords: {},
    summary: 'Classroom pseudocode. ←, <-, = and SET name TO assign. Inside an expression, = compares. OUTPUT and INPUT are the usual names. Indexes start at 0. A name keeps its capitals. A name assigned inside a routine is global, unless it is a parameter.',
  },
  ocr: {
    id: 'ocr',
    label: 'OCR',
    indexBase: 0,
    equalsAssigns: true,
    equalsCompares: false,
    localAssignments: true,
    caseInsensitiveNames: false,
    nextFor: true,
    bareEnd: false,
    keywords: OCR_KEYWORDS,
    summary: 'OCR Exam Reference Language, used in GCSE J277 and AS and A Level H046/H446. Keywords are usually lower case. = assigns and == compares. print("...") writes a line and name = input("...") reads one. if ... then ... elseif ... else ... endif. for i = 0 to 7 ... next i. while ... endwhile and do ... until. switch ... case ... default ... endswitch. function ... endfunction and procedure ... endprocedure. A name assigned inside a subroutine is local. global name = value changes a global name. Indexes start at 0. text.length and text.substring(start, count) use that same start.',
  },
  aqa: {
    id: 'aqa',
    label: 'AQA',
    indexBase: 0,
    equalsAssigns: false,
    equalsCompares: true,
    localAssignments: false,
    caseInsensitiveNames: false,
    nextFor: false,
    bareEnd: false,
    keywords: AQA_KEYWORDS,
    summary: 'AQA GCSE 8525 pseudo-code. A Level 7517 does not publish a separate syntax, and its papers stay close to this guide. ← assigns and = compares. OUTPUT writes values. name ← USERINPUT reads a line. IF ... THEN ... ELSE IF ... ELSE ... ENDIF. WHILE ... ENDWHILE. REPEAT ... UNTIL. FOR i ← 1 TO 5 ... ENDFOR. SUBROUTINE ... ENDSUBROUTINE. A comment starts with #. Indexes start at 0. SUBSTRING(start, end, text) takes the characters from start to end, including both.',
  },
  cambridge: {
    id: 'cambridge',
    label: 'AS & A Level',
    indexBase: 1,
    equalsAssigns: false,
    equalsCompares: true,
    localAssignments: false,
    caseInsensitiveNames: true,
    nextFor: true,
    bareEnd: false,
    keywords: CAMBRIDGE_KEYWORDS,
    summary: 'Cambridge International AS and A Level 9618, the pseudocode candidates write in that exam. Keywords are upper case. ← assigns and = compares. DECLARE Name : INTEGER and CONSTANT Rate = 6.5. INPUT Name and OUTPUT "Hello", Name. IF ... THEN ... ELSE ... ENDIF. CASE OF ... OTHERWISE ... ENDCASE. WHILE ... ENDWHILE. REPEAT ... UNTIL. FOR i ← 1 TO n ... NEXT i. PROCEDURE ... ENDPROCEDURE and FUNCTION ... RETURNS INTEGER ... ENDFUNCTION. CALL names a procedure. Indexes usually start at 1. Names ignore capitals. & joins text. MID, LEFT, RIGHT, LENGTH, UCASE, LCASE and RAND are the guide\'s functions.',
  },
  bcs: {
    id: 'bcs',
    label: 'BCS',
    indexBase: 0,
    equalsAssigns: true,
    equalsCompares: true,
    localAssignments: false,
    caseInsensitiveNames: false,
    nextFor: true,
    bareEnd: true,
    keywords: BCS_KEYWORDS,
    summary: 'The British Computer Society publishes flowchart symbols, including BEGIN and END, rather than a programming language. This mode is the structured pseudocode usually written beside those symbols. BEGIN and END wrap the program, and a bare END closes the nearest IF, loop or routine. ← and = assign. Inside an expression, = compares. IF ... THEN ... ELSE ... ENDIF. WHILE ... DO ... ENDWHILE. REPEAT ... UNTIL. FOR i ← 1 TO n ... NEXT i. INPUT and OUTPUT.',
  },
};

export const DIALECT_LIST = Object.values(DIALECTS);

export function resolveDialect(id) {
  const key = String(id || 'simple').toLowerCase();
  const dialect = DIALECTS[key];
  if (!dialect) {
    throw new PseudocodeError(`Unknown pseudocode standard "${id}".`);
  }
  return dialect;
}

export function dialectFromSampleName(name) {
  const match = /^(ocr|aqa|cambridge|bcs)-/i.exec(name || '');
  return match ? match[1].toLowerCase() : null;
}
