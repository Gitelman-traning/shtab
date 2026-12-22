import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const home = read('site/public/index.html');
const marketing = read('site/public/marketing/index.html');

test('CRM reporting week starts on Tuesday, including on Monday and across New Year', () => {
  for (const code of [home, marketing, read('site/public/sales/index.html'), read('site/public/ui.js'), read('build.py')]) {
    const helper = name => code.match(new RegExp('function ' + name + '\\([^\\n]+?\\}'))[0];
    const start = vm.runInNewContext(helper('addDays') + '\n' + helper('reportWeekStart') + '\nreportWeekStart');
    for (const [d, expected] of [['2026-12-15','2026-12-15'],['2026-12-20','2026-12-15'],
                                ['2026-12-21','2026-12-15'],['2026-12-22','2026-12-22'],
                                ['2027-01-01','2026-12-29']]) {
      const day = new Date(d + 'T12:00:00');
      const result = start(day);
      assert.equal(result.getTime(), new Date(expected + 'T12:00:00').getTime());
      assert.equal(day.getTime(), new Date(d + 'T12:00:00').getTime());
    }
  }
  for (const page of ['site/src/source.tpl.html','site/public/sales/l1/index.html',
                      'site/public/sales/l1/managers/index.html','site/public/sales/index.html']) {
    assert.match(read(page), /wkStart = reportWeekStart\(yesterday\)/);
  }
});

test('auxiliary website tag and UTM rows cannot inflate either source breakdown', () => {
  const rows = ['', 'Organic', 'Paid', 'tag:site', 'utm:potok'].map((dim,i) => ({dim,period:'2026-12-21',value:[7,5,2,2,1][i]}));
  const fromHome = vm.runInNewContext(home.match(/var srcRows = [^\n]+/)[0] + '\nsrcRows', {res:[{}, {rows}]});
  assert.equal(fromHome.reduce((total,r)=>total+r.value,0),7);
  const src = {};
  vm.runInNewContext(marketing.match(/res\.rows\.forEach\(function\(r\)[^\n]+/)[0],{res:{rows},src});
  assert.deepEqual(Object.keys(src),['','Organic','Paid']);
  assert.equal(src['']['2026-12-21'],7);
});
