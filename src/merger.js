import Papa from 'papaparse';

import { MAX_FILE_SIZE } from './cleaner/parse.js';

const aliases = new Map([
  ['zip', 'postal code'], ['tel', 'phone'],
  ['email address', 'email'], ['e mail', 'email'], ['e mail address', 'email'],
  ['phone number', 'phone'], ['mobile number', 'mobile'], ['mobile phone', 'mobile'],
  ['telephone', 'phone'], ['first name', 'firstname'], ['given name', 'firstname'],
  ['last name', 'lastname'], ['surname', 'lastname'], ['family name', 'lastname'],
  ['company name', 'company'], ['zip code', 'postal code'], ['postcode', 'postal code'],
]);
function key(label) {
  const name = label.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
  return aliases.get(name) || name;
}

export function parseSource(name, text) {
  text = text.replace(/^\uFEFF/, '');
  // Guess from the header alone so a short record cannot defeat detection.
  const header = text.match(/^[^\r\n]+/m)?.[0] || '';
  const { delimiter } = Papa.parse(header, {delimitersToGuess:[',',';', '\t','|']}).meta;
  const rows = [];
  let labels, width, skipped = 0, cursor = 0;
  Papa.parse(text, {
    delimiter,
    step({data: row, errors, meta}) {
      if (errors.length) throw Error(errors[0].message);
      const start = cursor;
      cursor = meta.cursor;
      if (row.every(cell => cell === '')) {
        // Papa also emits a synthetic empty record after the last newline.
        if (start < text.length) skipped++;
        return;
      }
      if (!labels) {
        width = row.length;
        labels = row.map(x => x.trim());
        while (labels.at(-1) === '') labels.pop();
        if (labels.length > 200) throw Error('This file exceeds the 200-column limit.');
        if (labels.some(x=>/[\r\n]/.test(x))) throw Error('Keep each column name on a single line.');
        if (!labels.length || labels.includes('')) throw Error('Give each column a header.');
        if (new Set(labels).size !== labels.length) throw Error('Rename repeated headers before merging.');
        return;
      }
      if (row.length < labels.length || row.length > width) {
        const line = 1 + (text.slice(0,start).match(/\r\n|\r|\n/g)?.length || 0);
        throw Error('Line ' + line + ' has ' + row.length + (row.length === 1 ? ' column' : ' columns') + '. Expected ' + labels.length + '. Check delimiters and quotes.');
      }
      for (let i = labels.length; i < row.length; i++) {
        if (row[i] !== '') throw Error('Column ' + (i+1) + ' contains data. Give it a header.');
      }
      row.length = labels.length;
      rows.push(row);
    },
  });
  if (!rows.length) throw Error('Include a header and at least one data row.');
  return { name, labels, rows, skipped, targets: [] };
}

export function decodeSource(name, bytes, encoding = 'auto') {
  const auto = encoding === 'auto';
  if (auto) encoding = 'UTF-8';
  let text;
  try {
    text = new TextDecoder(encoding, {fatal:true}).decode(bytes);
  } catch {
    if (auto) return decodeSource(name, bytes, 'Windows-1252');
    throw Error('Cannot decode this file as ' + encoding + '. The previous encoding was kept.');
  }
  return {...parseSource(name, text), bytes, encoding};
}

export async function addSources(existing, inputs) {
  const files = [...existing], failures = [];
  let size = files.reduce((n,f) => n + f.bytes.length, 0);
  for (const input of inputs) {
    try {
      if (!/\.csv$/i.test(input.name)) throw Error('Choose CSV files only.');
      if (size + input.size > MAX_FILE_SIZE) throw Error('Choose files totalling 20 MB or less.');
      const bytes = new Uint8Array(await input.arrayBuffer());
      files.push(decodeSource(input.name, bytes));
      size += bytes.length;
    } catch (error) {
      failures.push({name:input.name, reason:error.message});
    }
  }
  return {files, failures};
}

export function isRepeatedFile(files, index) {
  const { name, bytes } = files[index];
  return files.some((f,i) => i < index && f.name === name && f.bytes.length === bytes.length
    && bytes.every((byte,j) => byte === f.bytes[j]));
}

export function suggestCompanyMatch(headers) {
  const keys = headers.map(key);
  return keys.includes('company') && keys.includes('organization');
}

export function looksLikeFormula(value) {
  return /^\s*[=+@-]/.test(value) && !/^\+?\d[\d ()-]*$/.test(value) && !/^-\d+(?:\.\d+)?$/.test(value.trim());
}

// Match names across sources, never collapse two columns from the same file.
export function align(files) {
  const known = new Map();
  for (const file of files) {
    const used = new Set();
    file.targets = file.labels.map(label => {
      const k = key(label);
      const choices = known.get(k) || [];
      let target = choices.includes(label) ? label : choices.length === 1 ? choices[0] : label;
      if (used.has(target) || (target !== label && file.labels.includes(target))) target = label;
      used.add(target);
      if (!choices.includes(target)) known.set(k, [...choices, target]);
      return target;
    });
  }
}

export function merge(files) {
  const headers = [...new Set(files.flatMap(f => f.targets))];
  if (headers.some(h => !h.trim())) throw Error('Output column names cannot be blank.');
  const index = new Map(headers.map((h,i) => [h,i]));
  const preview = [];
  let count = 0;
  const parts = [Papa.unparse([headers], {quotes:true})];
  const origins = [];
  for (const f of files) {
    if (new Set(f.targets).size !== f.targets.length) throw Error(f.name + ': two columns have the same destination. Choose separate names.');
    const order = f.targets.map(h => index.get(h));
    for (const row of f.rows) {
      const values = Array(headers.length).fill('');
      order.forEach((col,i) => {values[col] = row[i];});
      if (preview.length < 50) { preview.push(values); origins.push(f.name); }
      parts.push(Papa.unparse([values], {quotes:true}));
      count++;
    }
  }
  return { headers, count, preview, origins, csv: parts.join('\r\n') };
}
