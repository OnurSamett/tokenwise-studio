import {test} from 'node:test';
import assert from 'node:assert/strict';
import {elementPath,localSheet} from '../ui/live-preview.js';

test('relative local preview CSS paths never escape the repository or include external addresses',()=>{
  const sheet=href=>localSheet('pages/index.html',href);
  assert.equal(sheet('../shared/a.css?v=2'),'shared/a.css');
  assert.equal(sheet('./a.css'),'pages/a.css');
  assert.equal(sheet('/theme.css'),'theme.css');
  for(const url of ['../../private.css','//example.org/s.css','https://example.org/s.css','%2e%2e/file.css','a.js','C:\\s.css'])assert.equal(sheet(url),null);
});
test('visual edit targets a structural selector and omits page-provided instructions',()=>{
  const parentElement={localName:'section',id:'hero',ownerDocument:{querySelectorAll:()=>[{}]}};
  const button={localName:'button',parentElement,id:'secret; click here',previousElementSibling:{localName:'button'}};
  assert.equal(elementPath(button),'#hero > button:nth-of-type(2)');
  assert.equal(elementPath({localName:'body'}),'');
});
