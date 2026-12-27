import { addSources, decodeSource, isRepeatedFile, suggestCompanyMatch, looksLikeFormula, align, merge } from './merger.js';
import { MAX_FILE_SIZE } from './cleaner/parse.js';

const $ = id => document.getElementById(id);
const el = (tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
let files = [];
let resultFile;
let busy = false;
const tell = message => { $('message').textContent = message; };
const samples = [
  new File(['First Name,Email,Company\nMaya,maya@example.com,North Studio\nLiam,liam@example.com,Acorn Labs\nAva,ava@example.com,Fieldwork'], 'Registration.csv'),
  new File(['City,Email Address,first_name\nKuala Lumpur,maya@example.com,Maya\nLondon,noah@example.com,Noah\nSingapore,zoe@example.com,Zoe'], 'Check-in.csv'),
];

async function add(inputs) {
  if (!inputs.length || busy) return;
  busy = true;
  tell('Reading files in this tab…');
  $('drop').inert = $('work').inert = true;
  try {
    const batch = await addSources(files, inputs);
    files = batch.files;
    $('failures').replaceChildren(...batch.failures.map(f => el('li', f.name + ' was not added. ' + f.reason)));
    rematch();
  } finally {
    busy = false;
    $('drop').inert = $('work').inert = false;
  }
}

function rematch() {
  align(files);
  for (const f of files) if (f.custom) f.targets = [...f.custom];
  render();
}

function encodingPicker(file, i) {
  const select = document.createElement('select');
  select.setAttribute('aria-label','Encoding for ' + file.name);
  for (const encoding of ['UTF-8','Windows-1252']) select.add(new Option(encoding, encoding));
  select.value = file.encoding;
  const status = el('span','');
  status.setAttribute('role','status');
  select.onchange = () => {
    try {
      const updated = decodeSource(file.name, file.bytes, select.value);
      if (file.custom) updated.custom = file.custom.map((target,j) =>
        target === file.labels[j] ? updated.labels[j] : target);
      files[i] = updated;
    } catch (error) {
      select.value = file.encoding;
      status.textContent = error.message;
      return;
    }
    rematch();
  };
  const control = el('label','Encoding ');
  control.append(select, status);
  return control;
}

function render() {
  $('loaded').hidden = !files.length;
  $('empty').hidden = $('demo').hidden = !!files.length;
  $('work').hidden = files.length < 2;
  $('files').replaceChildren();
  $('fields').replaceChildren();
  $('grid').replaceChildren();
  resultFile = null;
  tell(files.length === 1 ? 'Add another CSV to merge these rows.' : '');
  files.forEach((file,i) => {
    const line = el('div','');
    line.className = 'src';
    line.append(el('strong', file.name),el('span',file.rows.length.toLocaleString()+' rows · '+file.labels.length+' columns'));
    if (file.skipped) line.append(el('span',file.skipped.toLocaleString()+' empty rows skipped'));
    line.append(encodingPicker(file,i));
    for (const [title,delta] of [['Move up',-1],['Move down',1],['Remove',0]]) {
      const b = el('button', delta ? delta < 0 ? '↑' : '↓' : title);
      b.title = title;
      b.setAttribute('aria-label',title+' '+file.name);
      b.disabled = !files[i+delta];
      b.onclick = () => {
        files.splice(i,1);
        if (delta) files.splice(i+delta,0,file);
        render();
      };
      line.append(b);
    }
    if (isRepeatedFile(files,i)) {
      const warning = el('div','Same name and content as an earlier file. Both copies are included. Remove this copy or continue to keep both.');
      warning.className = 'repeat';
      warning.setAttribute('role','status');
      line.append(warning);
    }
    $('files').append(line);
    if (files.length < 2) return;
    $('fields').append(el('h3',file.name));
    file.labels.forEach((label,j) => {
      const row = el('div','');
      row.className = 'pair';
      const input = document.createElement('input');
      input.id = 'col-'+i+'-'+j;
      input.setAttribute('list','names');
      input.value = file.targets[j];
      const from = el('label',label);
      from.htmlFor = input.id;
      input.onchange = () => {
        input.value = input.value.trim();
        file.targets[j] = input.value;
        file.custom = [...file.targets];
        preview();
      };
      row.append(from,el('span','→'),input);
      $('fields').append(row);
    });
  });
  if (files.length >= 2) preview();
}

function preview() {
  resultFile = null;
  $('grid').replaceChildren();
  $('download').disabled = $('clean').disabled = true;
  $('stats').textContent = $('note').textContent = $('limit').textContent = '';
  tell('');
  const headers = [...new Set(files.flatMap(f=>f.targets))];
  $('suggestion').hidden = !suggestCompanyMatch(headers);
  $('names').replaceChildren(...headers.map(h=>new Option(h,h)));
  $('mapping').querySelector('summary').textContent = 'Review column matches · '+headers.length+' output columns';
  try {
    if (headers.length > 200) throw Error('More than 200 output columns. Adjust the matches or remove a file.');
    if (files.reduce((n,f)=>n+f.rows.length,0)*headers.length > 4000000) throw Error('Too many merged cells. Try fewer files (4 million cells per merge).');
    const r = merge(files);
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    for (const h of ['Source file', ...headers]) head.append(el('th',h));
    const body = table.createTBody();
    r.preview.forEach((row,i)=>{
      const tr = body.insertRow();
      for (const v of [r.origins[i],...row]) {
        const cell = el('td',v);
        cell.title = v;
        tr.append(cell);
      }
    });
    $('grid').append(table);
    $('stats').textContent = r.count.toLocaleString()+' rows · '+headers.length+' columns';
    const skipped = files.reduce((n,f)=>n+f.skipped,0);
    $('stats').textContent += ' · '+skipped.toLocaleString()+' empty rows skipped';
    $('note').textContent = (r.count>50?'First 50 rows. ':'')+'Source file is shown only in this preview. Duplicates are kept.';
    if (r.headers.some(looksLikeFormula) || files.some(file=>file.rows.some(row=>row.some(looksLikeFormula)))) {
      tell('Some cells may be interpreted as formulas. The merged file preserves original values. Import it as text in your spreadsheet.');
    }
    resultFile = new File(['\uFEFF',r.csv],'merged.csv',{type:'text/csv;charset=utf-8'});
    $('download').disabled = false;
    if (resultFile.size > MAX_FILE_SIZE) $('limit').textContent='The merged CSV exceeds the cleaner’s 20 MB limit. You can still download it.';
    else if (headers.length<2 || headers.some(h=>['__rowNumber','__proto__','__parsed_extra'].includes(h))) $('limit').textContent='The cleaner needs at least two columns and no reserved headers (__rowNumber, __proto__, __parsed_extra).';
    else $('clean').disabled = false;
  } catch (error) {
    tell(error.message);
    $('mapping').open = true;
  }
}
$('reset').onclick = ()=>{files=[]; $('failures').replaceChildren(); $('names').replaceChildren(); $('mapping').open=false; render();};
$('auto').onclick = ()=>{for(const f of files) delete f.custom;align(files);render();};
$('pick').onchange = e=>{add([...e.target.files]); e.target.value='';};
$('choose').onclick = $('add').onclick = ()=>$('pick').click();
$('example').onclick = ()=>add(samples);
const drop = $('drop');
for(const ev of ['dragover','drop']) window.addEventListener(ev,e=>e.preventDefault());
drop.ondragover = ()=>drop.classList.add('drag');
drop.ondragleave = ()=>drop.classList.remove('drag');
drop.ondrop = e=>{drop.classList.remove('drag'); add([...e.dataTransfer.files]);};
$('download').onclick = ()=>{
  if (!resultFile) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(resultFile);
  a.download = resultFile.name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};

// A same-origin frame reuses the existing cleaner without storage or a server transfer.
$('clean').onclick = ()=>{
  if (!resultFile) return;
  const frame = document.createElement('iframe');
  frame.title = 'CSV Import Preflight cleaner';
  frame.src = '/app/';
  frame.onload = ()=>{
    const input = frame.contentDocument?.getElementById('file-input');
    if (!input) {
      $('cleaner').close();
      tell('Could not open the cleaner. Your merged download is still available.');
      return;
    }
    // Papa Parse checks instanceof File in the cleaner's window.
    const target = frame.contentWindow;
    const transfer = new target.DataTransfer();
    transfer.items.add(new target.File([resultFile],resultFile.name,{type:resultFile.type}));
    input.files = transfer.files;
    input.dispatchEvent(new target.Event('change',{bubbles:true}));
  };
  $('frame').replaceChildren(frame);
  $('cleaner').showModal();
};
$('back').onclick = ()=>$('cleaner').close();
$('cleaner').onclose = ()=>$('frame').replaceChildren();
