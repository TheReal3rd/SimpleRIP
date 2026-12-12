export function valueKind(value) {
  if (value === null) return 'NULL';
  if (Array.isArray(value)) return 'ARRAY';
  if (typeof value === 'number') return 'NUMBER';
  if (typeof value === 'string') return 'STRING';
  if (typeof value === 'boolean') return 'BOOLEAN';
  return 'UNKNOWN';
}

export function formatNumber(value) {
  if (Object.is(value, -0)) return '0';
  if (Number.isInteger(value)) return String(value);
  const fixed = value.toFixed(10);
  if (Number(fixed) === 0 && value !== 0) return String(value);
  return fixed.replace(/\.?0+$/, '');
}

export function stringify(value, seen = new Set()) {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[...]';
    seen.add(value);
    const text = `[${value.map((item) => stringify(item, seen)).join(', ')}]`;
    seen.delete(value);
    return text;
  }
  return String(value);
}

export function describeValue(value) {
  if (typeof value === 'string') {
    const shown = value.length > 24 ? `${value.slice(0, 24)}...` : value;
    return `"${shown}"`;
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return stringify(value);
  }
  if (Array.isArray(value)) return 'an array';
  return 'that value';
}

export function nearlyEqual(left, right) {
  if (Object.is(left, right)) return true;
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  return Math.abs(left - right) <= 1e-9 * scale;
}

export function sameValue(left, right, seen = []) {
  if (typeof left === 'number' && typeof right === 'number') return nearlyEqual(left, right);
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (const pair of seen) {
      if (pair[0] === left && pair[1] === right) return true;
    }
    seen.push([left, right]);
    for (let index = 0; index < left.length; index += 1) {
      if (!sameValue(left[index], right[index], seen)) return false;
    }
    seen.pop();
    return true;
  }
  return left === right;
}
