import { readFileSync } from 'node:fs';
import page from '../merge-csv-files/index.html?raw';
import { expect, test } from 'vitest';
import Papa from 'papaparse';
import { align, merge, parseSource, addSources, decodeSource, isRepeatedFile, looksLikeFormula, suggestCompanyMatch } from '../src/merger.js';
import { parseCsvText } from '../src/cleaner/parse.js';

function combine(...texts) {
  const files = texts.map((s,i)=>parseSource(i+'.csv',s));
  align(files);
  return merge(files);
}
test('reorders, matches aliases and retains unmatched fields and duplicate contacts',()=>{
  const r=combine('\uFEFFFirst Name,Email,ZIP Code\nMaya,m@example.com,00123','City;Email Address;first_name\nParis;m@example.com;Maya');
  expect(r.headers).toEqual(['First Name','Email','ZIP Code','City']);
  expect(parseCsvText(r.csv).rows[1]).toMatchObject({City:'Paris',Email:'m@example.com','First Name':'Maya','ZIP Code':''});
  expect(r.count).toBe(2);
  expect(r.csv).toContain('00123');
});
test('preserves quotes, commas, multiline values and non-Latin data',()=>{
  const r=combine('Name,Notes\n林,"a,b"','notes,NAME\n"a\n""b""",Éva');
  expect(Papa.parse(r.csv).data.slice(1)).toEqual([['林','a,b'],['Éva','a\n"b"']]);
});
test('keeps similar fields in one file separate and blocks conflicting overrides',()=>{
  const files=['Phone,Mobile\n01,02','Phone Number,Phone\n03,04'].map(t=>parseSource('test',t));
  align(files);
  expect(merge(files).preview[1]).toEqual(['04','','03']);
  files[0].targets=['Phone','Phone'];
  expect(()=>merge(files)).toThrow(/same destination/);
});
test('more than 200 rows can be exported including repeated rows',()=>{
  const r=combine('Name,ID\n'+'Joe,1\n'.repeat(210),'ID,Name\n1,Joe');
  expect(Papa.parse(r.csv).data.length).toBe(212);
  expect(r.preview.length).toBe(50);
});
test('supports single-column lists and tab-separated fields',()=>{
  expect(combine('Email\na@example.com','Email Address\tName\nb@example.com\tB').preview).toEqual([['a@example.com',''],['b@example.com','B']]);
});
test.each(['A,B\n1,2,3','A,A\n1,2','A,B\n1','A,B','A,\n1,2','A,B\n"oops,2'])('rejects malformed source %s',s=>{
  expect(()=>parseSource('bad.csv',s)).toThrow();
});

const csvFile = (name, content) => new File([content],name);

test('mixed batch keeps valid files in order and reports each failure independently',async()=>{
  const {files, failures} = await addSources([],[
    csvFile('first.csv','A\n1'),
    csvFile('short.csv','A,B\n1'),
    {name:'large.csv',size:21*1024*1024},
    csvFile('notes.txt','A\n2'),
    csvFile('last.csv','A\n3'),
  ]);
  expect(files.map(f=>f.name)).toEqual(['first.csv','last.csv']);
  expect(failures).toEqual([
    {name:'short.csv',reason:expect.stringMatching(/Line 2/)},
    {name:'large.csv',reason:expect.stringMatching(/20 MB/)},
    {name:'notes.txt',reason:expect.stringMatching(/CSV files only/)},
  ]);
});
test('only discards unnamed empty trailing fields, including optional missing tails',()=>{
  const r = combine('A,B,,\n1,02,,\n2,03\n3,04,');
  expect(r.headers).toEqual(['A','B']);
  expect(r.preview).toEqual([['1','02'],['2','03'],['3','04']]);
  expect(()=>combine('A,B,,\n1,2,,\n3,4,,0')).toThrow(/Column 4.*header/);
  expect(()=>combine('A,,B\n1,,2')).toThrow(/header/);
});
test('falls back per file for invalid UTF-8 and re-decodes the original bytes on override',async()=>{
  const {files:[legacy,utf]}=await addSources([],[
    csvFile('old.csv',Uint8Array.of(65,10,233,128)),csvFile('new.csv','A\né'),
  ]);
  expect(legacy.encoding).toBe('Windows-1252');
  expect(legacy.rows).toEqual([['é€']]);
  expect(()=>decodeSource(legacy.name,legacy.bytes,'UTF-8')).toThrow(/UTF-8/);
  expect(utf.encoding).toBe('UTF-8');
  const changed=decodeSource(utf.name,utf.bytes,'Windows-1252');
  expect(changed.rows).toEqual([['Ã©']]);
  expect(decodeSource(changed.name,changed.bytes,'UTF-8').rows).toEqual([['é']]);
});
test('matches zip and tel but only suggests organization and company',()=>{
  const r=combine('ZIP,Tel,Company\n001,012,X','Zip Code,Phone,Organization\n002,023,Y');
  expect(r.headers).toEqual(['ZIP','Tel','Company','Organization']);
  expect(r.preview[1]).toEqual(['002','023','','Y']);
  expect(suggestCompanyMatch(r.headers)).toBe(true);
  expect(suggestCompanyMatch(['Company','Name'])).toBe(false);
});
test.each([',',';','|','\t'])('prioritizes actual and expected widths for %j',delimiter=>{
  expect(()=>combine('A'+delimiter+'B\n1')).toThrow(/Line 2 has 1 column. Expected 2/);
});
test('reports physical line after a blank and a quoted newline',()=>{
  expect(()=>combine('A,B\r\n\r\n"one\r\ntwo",2\r\n1,2,3')).toThrow(/Line 5 has 3 columns. Expected 2/);
});
test('negative numbers are safe and expressions warn without changing output',()=>{
  const values=['-5','-5.00',' -0.25 ','-5+2','-SUM(A1)','=2','@x','+SUM(A1)'];
  expect(values.map(looksLikeFormula)).toEqual([false,false,false,true,true,true,true,true]);
  expect(Papa.parse(combine(['Amount',...values].join('\n')).csv).data.slice(1).flat()).toEqual(values);
});
test('counts empty records without counting the terminating newline or trimming values',()=>{
  const f=parseSource('a','A,B\n,\n\n"",""\n a ,\n0,\n a ,\n');
  expect(f.skipped).toBe(3);
  expect(f.rows).toEqual([[' a ',''],['0',''],[' a ','']]);
});
test('warns on matching name and bytes across batches, retaining both copies',async()=>{
  const first=await addSources([],[csvFile('a.csv','A\n1')]);
  const {files}=await addSources(first.files,[csvFile('a.csv','A\n2'),csvFile('b.csv','A\n1'),csvFile('a.csv','A\n1')]);
  expect(files.map((_,i)=>isRepeatedFile(files,i))).toEqual([false,false,false,true]);
  align(files);
  expect(merge(files).preview).toEqual([['1'],['2'],['1'],['1']]);
});
test('drop heading centers its constrained block as well as the text',()=>{
  expect(page).toMatch(/id="empty"[^]*?<h2>Drop your CSV files here<\/h2>/);
  const css=readFileSync(new URL('../src/merge.css',import.meta.url),'utf8');
  const rule=css.match(/#empty h2\s*\{([^}]+)\}/)?.[1];
  expect(rule).toMatch(/margin-inline:\s*auto/);
  expect(rule).toMatch(/text-align:\s*center/);
});
