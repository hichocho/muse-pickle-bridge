// Muse Pickle Bridge v0.2.1 | Cloudflare Worker, ES module, no dependencies.
// Bind D1 as DB. Set BRIDGE and WEBHOOK_SECRET. Existing v0.1.0 settings remain supported.
// No GitHub API token. Do not log webhook bodies, headers or signing secrets.
const utf8 = new TextEncoder();
const MAX_BYTES = 1024 * 1024;
const firstLine = s => typeof s === 'string' ? s.split(/\r?\n/, 1)[0].trim() : '';
const lower = x => typeof x === 'string' ? x.trim().toLowerCase() : '';
const validId = id => Number.isSafeInteger(id) && id > 0;

function json(data, status = 200) {
  return Response.json(data, {status, headers: {
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow'
  }});
}

async function readBytes(req) {
  if (Number(req.headers.get('Content-Length')) > MAX_BYTES) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  let total = 0;
  const chunks = [];
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function verified(secret, raw, header) {
  if (!/^sha256=[0-9a-f]{64}$/i.test(header)) return false;
  const signature = Uint8Array.from(header.slice(7).match(/../g), x => parseInt(x, 16));
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret),
    {name:'HMAC', hash:'SHA-256'}, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, signature, raw);
}

const loginPattern = /^[a-z0-9_-]+(?:\[bot\])?$/;
const repoPattern = /^[a-z0-9_-]+\/[a-z0-9_.-]+$/;
function configuration(env) {
  if (!env.DB || typeof env.WEBHOOK_SECRET !== 'string' ||
      env.WEBHOOK_SECRET.length < 32) return null;
  if (env.BRIDGE !== undefined) {
    const match = /^([^#]+)#([1-9]\d*)@([^@]+)$/.exec(lower(env.BRIDGE));
    if (!match || !repoPattern.test(match[1]) || !validId(Number(match[2])) ||
        !loginPattern.test(match[3])) return null;
    return {repo:match[1], number:Number(match[2]), muse:match[3]};
  }
  const repo=lower(env.REPO), muse=lower(env.MUSE_LOGIN), pickle=lower(env.PICKLE_LOGIN);
  if (!repoPattern.test(repo) || !loginPattern.test(muse) ||
      !loginPattern.test(pickle)) return null;
  return {repo, muse, pickle};
}

async function getPair(db) {
  return db.prepare(
    'SELECT repo_id,issue_number,muse_id,pickle_login FROM bridge_pair WHERE slot=1'
  ).first();
}

// Only the configured Muse identity can confirm a login on its own pinned issue.
// A candidate's check comment never grants access. A second confirmation cannot replace it.
async function pair(p, cfg, db) {
  const i=p.issue, c=p.comment;
  if (!i || i.pull_request || i.state!=='open' || i.number!==cfg.number ||
      firstLine(i.body)!=='[MP-CHECK]' || !validId(i.id) || !validId(c?.id) ||
      !validId(p.repository.id) || !validId(p.sender?.id) ||
      p.sender.id!==i.user?.id || p.sender.id!==c.user?.id ||
      [p.sender,i.user,c.user].some(actor=>lower(actor.login)!==cfg.muse))
    return json({status:'ignored'});
  const lines = typeof c.body==='string' ? c.body.trim().split(/\r?\n/) : [];
  const login=lower(lines[1]);
  if (lines.length!==2 || lines[0]!=='[MP-PAIR]' || !loginPattern.test(login))
    return json({status:'ignored'});
  const result=await db.prepare(
    'INSERT INTO bridge_pair(slot,repo_id,issue_number,muse_id,pickle_login) VALUES(1,?,?,?,?) ON CONFLICT(slot) DO NOTHING'
  ).bind(p.repository.id,i.number,p.sender.id,login).run();
  if (result.success===false) return json({error:'storage'},503);
  if (result.meta.changes) return json({status:'paired'});
  const old=await getPair(db);
  if (old?.repo_id===p.repository.id && old.issue_number===i.number &&
      old.muse_id===p.sender.id && old.pickle_login===login) return json({status:'duplicate'});
  return json({error:'already_paired'},409);
}

// Tags select a route only after signature, repo, event and login checks.
// A shared GitHub identity cannot prove which agent authored a message.
function route(p, event, cfg) {
  const i = p.issue;
  const m = cfg.muse, k = cfg.pickle;
  if (!validId(i?.id) || i.pull_request || i.state !== 'open' ||
      lower(i.user?.login) !== m || firstLine(i.body) !== '[MP-TASK]') return null;
  const sender = lower(p.sender?.login);
  if (event === 'issues' && p.action === 'opened' && sender === m) {
    return {target:'pickle', key:'i-' + i.id};
  }
  if (event !== 'issue_comment' || p.action !== 'created' ||
      !validId(p.comment?.id) || lower(p.comment.user?.login) !== sender) return null;
  const tag = firstLine(p.comment.body);
  const key = 'c-' + p.comment.id;
  if (sender === k && ['[MP-RESULT]', '[MP-QUESTION]', '[MP-ERROR]'].includes(tag))
    return {target:'muse', key};
  if (sender === m && tag === '[MP-ANSWER]') return {target:'pickle', key};
  return null;
}

async function handle(request, env) {
  const path = new URL(request.url).pathname;
  const signal = /^\/signal\/(muse|pickle)$/.exec(path);
  if (!signal && path !== '/github' && path !== '/health') return json({error:'not_found'},404);
  if (request.method !== (path === '/github' ? 'POST' : 'GET')) return json({error:'method'},405);
  const cfg=configuration(env);
  if (!cfg) return json({error:'configuration'},503);
  if (signal) {
    const row = await env.DB.prepare(
      'SELECT revision FROM bridge_signal WHERE target=? ORDER BY seq DESC LIMIT 1'
    ).bind(signal[1]).first();
    return json({revision:row?.revision ?? '0'});
  }
  if (path === '/health') {
    await env.DB.prepare('SELECT seq FROM bridge_signal LIMIT 1').first();
    if (cfg.number) {
      const pair=await getPair(env.DB);
      if (pair && pair.issue_number!==cfg.number) return json({error:'configuration'},503);
      return json({ok:true,paired:Boolean(pair)});
    }
    return json({ok:true});
  }
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return json({error:'json_required'},415);
  const raw = await readBytes(request);
  if (raw === null) return json({error:'too_large'},413);
  if (!await verified(env.WEBHOOK_SECRET, raw, request.headers.get('X-Hub-Signature-256') || ''))
    return json({error:'signature'},401);
  let p;
  try { p = JSON.parse(new TextDecoder().decode(raw)); }
  catch { return json({error:'json'},400); }
  if (p?.repository?.private !== true || lower(p.repository.full_name) !== cfg.repo)
    return json({error:'repository'},403);
  const event = request.headers.get('X-GitHub-Event');
  if (event === 'ping') {
    await env.DB.prepare('SELECT seq FROM bridge_signal LIMIT 1').first();
    return json({status:'pong'});
  }
  const delivery = request.headers.get('X-GitHub-Delivery') || '';
  if (!/^[a-z0-9-]{1,100}$/i.test(delivery)) return json({error:'delivery'},400);
  if (cfg.number) {
    if (event==='issue_comment' && p.action==='created' && p.issue?.number===cfg.number)
      return pair(p,cfg,env.DB);
    const link=await getPair(env.DB);
    if (!link) return json({status:'waiting'});
    if (link.repo_id!==p.repository.id || link.issue_number!==cfg.number)
      return json({error:'repository'},403);
    if (link.muse_id!==p.issue?.user?.id ||
        (lower(p.sender?.login)===cfg.muse && p.sender.id!==link.muse_id))
      return json({status:'ignored'});
    cfg.pickle=link.pickle_login;
  }
  const r = route(p,event,cfg);
  if (!r) return json({status:'ignored'});
  // One atomic insert. Re-delivery never changes the visible revision.
  const result = await env.DB.prepare(
    'INSERT INTO bridge_signal(target,event_key,delivery_id,revision) VALUES (?,?,?,?) ON CONFLICT DO NOTHING'
  ).bind(r.target, r.key, delivery, crypto.randomUUID()).run();
  if (result.success === false) return json({error:'storage'},503);
  return json({status:result.meta.changes ? 'accepted' : 'duplicate'});
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch { return json({error:'unavailable'},503); }
  }
};
