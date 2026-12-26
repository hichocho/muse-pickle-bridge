// Run locally using Node 24. Tests use SQLite with a minimal D1-compatible adapter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from './worker.mjs';

function setup() {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync(new URL('./schema.sql',import.meta.url),'utf8');
  db.exec(schema); db.exec(schema);
  const env = {
    REPO:'Demo/agent-bridge', MUSE_LOGIN:'demo', PICKLE_LOGIN:'other[bot]',
    WEBHOOK_SECRET:randomUUID(),
    DB: {prepare(q) {
      const stmt = db.prepare(q);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first() { return stmt.get(...values) || null; },
        run() { const {changes} = stmt.run(...values); return {success:true,meta:{changes}}; }
      };
    }}
  };
  const task = {
    action:'opened', repository:{private:true,full_name:'demo/agent-bridge'},
    sender:{login:'demo'}, issue:{id:11, user:{login:'demo'}, state:'open',
    body:'[MP-TASK]\r\n비공개 테스트 원문',title:'회사 업무'}
  };
  function comment(tag,id=23,login='other[bot]') {
    return {...task,action:'created',sender:{login},
      comment:{id,body:tag+'\n비공개 결과',user:{login}}};
  }
  async function send(path,opts={}) {
    const res = await worker.fetch(new Request('https://example.test'+path,opts),env);
    assert.match(res.headers.get('cache-control'),/no-store/);
    return [res.status,await res.json()];
  }
  function post(p,event='issues',extra={},signer=env.WEBHOOK_SECRET,delivery=randomUUID()) {
    const body = typeof p === 'string' ? p : JSON.stringify(p);
    const signature = createHmac('sha256',signer).update(body).digest('hex');
    return send('/github',{method:'POST',body,headers:{
      'Content-Type':'application/json; charset=utf-8','X-GitHub-Event':event,
      'X-Hub-Signature-256':'sha256='+signature, 'X-GitHub-Delivery':delivery,...extra
    }});
  }
  const signal = async to => {
    const [status,data]=await send('/signal/'+to);
    assert.equal(status,200); assert.deepEqual(Object.keys(data),['revision']);
    assert.match(data.revision,/^(0|[0-9a-f-]{36})$/);
    return data.revision;
  };
  return {db,env,task,comment,post,signal,send};
}
const ok=s=>[200,{status:s}];

test('Initial health, ping, empty channels and invalid path/method', async()=>{
  const {post,task,send,signal}=setup();
  assert.deepEqual(await send('/health'),[200,{ok:true}]);
  assert.deepEqual(await post({repository:task.repository},'ping'),ok('pong'));
  assert.equal(await signal('pickle'),'0'); assert.equal(await signal('muse'),'0');
  assert.equal((await send('/signal/other'))[0],404);
  assert.equal((await send('/github'))[0],405);
  assert.equal((await send('/signal/muse',{method:'POST'}))[0],405);
});
test('Private task, result and separate channels, no message text persisted',async()=>{
  const {db,task,post,signal,comment}=setup();
  assert.deepEqual(await post(task),ok('accepted'));
  const a = await signal('pickle');
  assert.notEqual(a,'0'); assert.equal(await signal('muse'),'0');
  assert.deepEqual(await post(comment('[MP-RESULT]'),'issue_comment'),ok('accepted'));
  assert.notEqual(await signal('muse'),'0'); assert.equal(await signal('pickle'),a);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM bridge_signal').all()),/비공개|회사|demo|other|agent-bridge/);
});
test('Question, answer and error with shared account',async()=>{
  const {env,post,signal,comment}=setup(); env.PICKLE_LOGIN='demo';
  const c=(tag,id)=>post(comment(tag,id,'demo'),'issue_comment');
  assert.deepEqual(await c('[MP-QUESTION]',1),ok('accepted'));
  const m=await signal('muse'); assert.notEqual(m,'0');assert.equal(await signal('pickle'),'0');
  assert.deepEqual(await c('[MP-ANSWER]',2),ok('accepted'));
  assert.notEqual(await signal('pickle'),'0');assert.equal(await signal('muse'),m);
  assert.deepEqual(await c('[MP-ERROR]',3),ok('accepted'));assert.notEqual(await signal('muse'),m);
});
test('Delivery ID and semantic ID deduplication', async()=>{
  const {post,signal,task,comment}=setup();
  const delivery=randomUUID(), h={'X-GitHub-Delivery':delivery};
  await post(task,'issues',h);const a=await signal('pickle');
  assert.deepEqual(await post(task),ok('duplicate'));
  assert.deepEqual(await post({...task,issue:{...task.issue,id:12}},'issues',h),ok('duplicate'));
  assert.equal(await signal('pickle'),a);
  await post(comment('[MP-RESULT]'),'issue_comment');
  const b=await signal('muse');
  assert.deepEqual(await post(comment('[MP-RESULT]'),'issue_comment'),ok('duplicate'));
  assert.equal(await signal('muse'),b);
});
test('Invalid signature, missing signature, malformed input, repo and size restrictions',async()=>{
  const {post,task,signal}=setup();
  for (const [header,status] of [[{'X-Hub-Signature-256':''},401],[{'Content-Type':'text/plain'},415],[{'X-GitHub-Delivery':''},400]]) {
    assert.equal((await post(task,'issues',header))[0],status);
  }
  assert.equal((await post(task,'issues',{},'wrong'))[0],401);
  assert.equal((await post('{'))[0],400);
  assert.equal((await post('a'.repeat(1024*1024+1)))[0],413);
  for (const change of [{private:false},{full_name:'someone/agent-bridge'}])
    assert.equal((await post({...task,repository:{...task.repository,...change}}))[0],403);
  assert.equal(await signal('pickle'),'0');
});
test('Skip edits, PRs, non-task issues, non-prefixed comments and wrong actors',async()=>{
  const {post,signal,task,comment}=setup();
  for(const change of [{action:'edited'},{sender:{login:'other[bot]'}},{issue:{...task.issue,pull_request:{}}},{issue:{...task.issue,body:'text [MP-TASK]'}},{issue:{...task.issue,state:'closed'}}])
    assert.deepEqual(await post({...task,...change}),ok('ignored'));
  const c=comment('[MP-RESULT]');
  for(const v of [comment('[MP-RESULT]',30,'unknown'),comment('[MP-ANSWER]'),comment('text'),{...c,action:'deleted'},{...c,action:'edited'},{...c,issue:{...c.issue,pull_request:{}}},{...c,sender:{login:'wrong'}},{...c,issue:{...c.issue,body:'[OTHER]'}}])
    assert.deepEqual(await post(v,'issue_comment'),ok('ignored'));
  assert.equal(await signal('muse'),'0'); assert.equal(await signal('pickle'),'0');
});
test('Bad configuration and missing table fail closed',async()=>{
  const {env,db,send}=setup();
  env.MUSE_LOGIN='';assert.equal((await send('/health'))[0],503);
  env.MUSE_LOGIN='demo';db.exec('DROP TABLE bridge_signal');
  assert.equal((await send('/signal/muse'))[0],503);assert.equal((await send('/health'))[0],503);
});
test('Two separate installs sharing an actor do not accept one another’s events',async()=>{
  const a=setup(), b=setup();
  b.env.REPO='another-person/agent-bridge';
  const dataB={...b.task,repository:{private:true,full_name:b.env.REPO}};
  assert.deepEqual(await a.post(a.task),ok('accepted'));
  assert.equal((await b.post(a.task,'issues',{},a.env.WEBHOOK_SECRET))[0],401);
  assert.equal((await b.post(a.task))[0],403);
  assert.equal(await b.signal('pickle'),'0');
  assert.deepEqual(await b.post(dataB),ok('accepted'));
  assert.notEqual(await b.signal('pickle'),await a.signal('pickle'));
  const c=a.comment('[MP-RESULT]');
  assert.deepEqual(await a.post(c,'issue_comment'),ok('accepted'));
  assert.equal(await b.signal('muse'),'0');
});
test('Multiple events advance latest signal, replays of older messages cannot revert it',async()=>{
  const {comment,post,signal,db}=setup();
  const fire=id=>post(comment('[MP-RESULT]',id),'issue_comment');
  await fire(21);const initial=await signal('muse');
  await fire(22);const latest=await signal('muse');
  assert.notEqual(initial,latest);
  assert.deepEqual(await fire(21),ok('duplicate'));
  assert.equal(await signal('muse'),latest);
  assert.equal(db.prepare('select count(*) as n from bridge_signal').get().n,2);
});
test('Database initialization by dashboard and migration stays identical',async()=>{
  const sql = file=>readFileSync(new URL(file,import.meta.url),'utf8');
  assert.equal(sql('./schema.sql'),sql('./migrations/0001_bridge.sql')+sql('./migrations/0002_pairing.sql'));
});

function fresh() {
  const s=setup();
  s.env.BRIDGE='Demo/agent-bridge#7@Demo';
  for (const name of ['REPO','MUSE_LOGIN','PICKLE_LOGIN']) delete s.env[name];
  s.task.repository.id=123; s.task.sender.id=5;
  s.task.issue.user.id=5; s.task.issue.number=8;
  const confirm=(login='other[bot]')=>({...s.task,action:'created',
    issue:{...s.task.issue,number:7,id:30,body:'[MP-CHECK]'},
    comment:{id:51,body:'[MP-PAIR]\n'+login,user:{id:5,login:'demo'}}});
  return {...s,confirm,postComment:x=>s.post(x,'issue_comment')};
}
test('Setup with two inputs, pre-registration scripts, task and reply',async()=>{
  const {send,post,confirm,postComment,task,comment,signal}=fresh();
  assert.deepEqual(await send('/health'),[200,{ok:true,paired:false}]);
  assert.deepEqual(await post(task),ok('waiting'));
  assert.equal(await signal('pickle'),'0');
  assert.deepEqual(await postComment(confirm()),ok('paired'));
  assert.deepEqual(await send('/health'),[200,{ok:true,paired:true}]);
  assert.equal(await signal('muse'),'0');
  assert.equal(await signal('pickle'),'0');
  assert.deepEqual(await post(task),ok('accepted'));
  assert.deepEqual(await postComment(comment('[MP-RESULT]')),ok('accepted'));
  assert.notEqual(await signal('muse'),'0');
  assert.notEqual(await signal('pickle'),'0');
});
test('Only Muse can pair on the pinned check issue',async()=>{
  const {postComment,confirm,send,post}=fresh(), p=confirm();
  const bad=[{action:'edited'}, {issue:{...p.issue,number:9}}, {issue:{...p.issue,state:'closed'}},
    {issue:{...p.issue,pull_request:{}}}, {issue:{...p.issue,body:'[MP-TASK]'}},
    {sender:{login:'demo',id:8}},{comment:{...p.comment,user:{login:'other',id:5}}},
    {comment:{...p.comment,body:'PICKLE-CHECK-OK'}},{sender:null}];
  for (const change of bad) assert.notDeepEqual(await postComment({...p,...change}),ok('paired'));
  for (const v of ['','*','bob\nmallory','bad/name','bad login'])
    assert.deepEqual(await postComment(confirm(v)),ok('ignored'));
  assert.equal((await post(p,'issue_comment',{},'invalid'))[0],401);
  assert.deepEqual(await send('/health'),[200,{ok:true,paired:false}]);
});
test('Redelivery cannot switch the linked account or private repository',async()=>{
  const {postComment,post,confirm,task,comment,env,send}=fresh();
  assert.deepEqual(await postComment(confirm()),ok('paired'));
  assert.deepEqual(await postComment(confirm()),ok('duplicate'));
  assert.equal((await postComment(confirm('different')))[0],409);
  assert.deepEqual(await postComment(comment('[MP-RESULT]',28,'different')),ok('ignored'));
  assert.equal((await post({...task,repository:{...task.repository,id:321}}))[0],403);
  assert.deepEqual(await post({...task,sender:{...task.sender,id:12}}),ok('ignored'));
  env.BRIDGE='demo/agent-bridge#8@demo';
  assert.equal((await send('/health'))[0],503);
});
test('Checks are scoped to one install and support shared GitHub login',async()=>{
  const a=fresh(),b=fresh();
  assert.deepEqual(await a.postComment(a.confirm('demo')),ok('paired'));
  const c=a.comment('[MP-RESULT]',28,'demo'); c.sender.id=5;
  assert.deepEqual(await a.postComment(c),ok('accepted'));
  assert.deepEqual(await b.post(b.task),ok('waiting'));
  assert.equal(await b.signal('muse'),'0');
});
test('Malformed setup codes cannot silently reuse legacy logins',async()=>{
  const {send,env}=setup();
  for(const x of ['','a/b#0@x','a/b@x','a/b#1@','a/b#1@*','a/b#99999999999999999999@demo']) {
    env.BRIDGE=x;
    assert.equal((await send('/health'))[0],503);
  }
});
test('Cloudflare template includes setup fields, DB binding and remote migrations',()=>{
  const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
  const pkg=JSON.parse(read('./package.json'));
  assert.equal(JSON.parse(read('./wrangler.jsonc')).d1_databases[0].binding,'DB');
  assert.match(pkg.scripts['db:migrate'],/migrations apply DB --remote/);
  assert.match(pkg.scripts.deploy,/db:migrate .*wrangler deploy/);
  assert.equal(read('./.dev.vars.example'),'BRIDGE=\nWEBHOOK_SECRET=\n');
  for(const key of ['DB','BRIDGE','WEBHOOK_SECRET']) assert.ok(pkg.cloudflare.bindings[key].description);
});
