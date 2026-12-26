import {readFileSync, writeFileSync} from 'node:fs';
const path = name => new URL('../'+name,import.meta.url);
const read = name => readFileSync(path(name),'utf8').trimEnd();
const fence = (lang,name) => ['```'+lang,read(name),'```'].join('\n');
const file = [read('docs/guide.md'),
  '## 부록 A · D1 초기화 SQL',
  fence('sql','schema.sql'),
  '## 부록 B · 사용자 개인 Worker 코드',
  '아래 코드를 검토한 뒤 사용자 개인 Cloudflare 계정의 새 Worker에 배포한다. 개인 설정은 이 문서를 수정하지 않고 Worker 설정에 입력한다.',
  fence('js','worker.mjs'),
  '## 배포 조건 · MIT', read('LICENSE')].join('\n\n')+'\n';
if(process.argv.includes('--check')) {
  if (read('MUSE-START.md')!==file.trimEnd()) throw Error('Run node tools/sync.mjs to refresh MUSE-START.md');
} else writeFileSync(path('MUSE-START.md'),file);
