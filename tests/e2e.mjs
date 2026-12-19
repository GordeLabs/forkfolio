// End-to-end tests for Forkfolio. Runs the real site and dashboard in Chromium
// against an in-memory fake of the GitHub API (and a fake Anthropic API).
// Usage: node tests/e2e.mjs [--shots]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.argv.includes('--shots');
const SHOT_DIR = path.join(ROOT, 'docs');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

// ---- static server for the repo ----
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---- fake GitHub ----
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
function makeRepo() {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
  seed.profile.name = 'Remote Person';
  return {
    files: { 'data/portfolio.json': JSON.stringify(seed, null, 2) + '\n', 'index.html': '<html></html>' },
    sha: 1, head: 'c0', blobs: {}, trees: {}, commits: { c0: { tree: 't0' } }, pages: false, calls: [], anthropic: []
  };
}
let G = makeRepo();
const sha = (s) => 'b' + Buffer.from(s).toString('base64').slice(0, 30).replace(/[^a-z0-9]/gi, '') + s.length;
const OWNER = 'jane', REPO = 'jane.github.io', FULL = `${OWNER}/${REPO}`;

async function github(route) {
  const req = route.request();
  const url = new URL(req.url());
  const p = url.pathname, m = req.method();
  const body = req.postData() ? JSON.parse(req.postData()) : null;
  G.calls.push(`${m} ${p}`);
  const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
  const auth = req.headers()['authorization'];
  if (p.startsWith(`/repos/${FULL}`) && auth !== 'Bearer github_pat_good') return json(401, { message: 'Bad credentials' });
  const rp = p.slice(`/repos/${FULL}`.length);
  if (p === `/repos/${FULL}`) return json(200, { default_branch: 'main', permissions: { push: true } });
  if (rp.startsWith('/contents/')) {
    const fp = rp.slice('/contents/'.length);
    if (!(fp in G.files)) return json(404, { message: 'Not Found' });
    const c = G.files[fp];
    return json(200, { sha: sha(c), content: Buffer.from(c).toString('base64') });
  }
  if (rp === '/git/ref/heads/main') return json(200, { object: { sha: G.head } });
  if (rp.startsWith('/git/commits/') && m === 'GET') return json(200, { tree: { sha: G.commits[rp.split('/').pop()].tree } });
  if (rp === '/git/blobs') { const s = 'blob' + (G.sha++); G.blobs[s] = Buffer.from(body.content, 'base64'); return json(201, { sha: s }); }
  if (rp === '/git/trees') { const s = 'tree' + (G.sha++); G.trees[s] = body; return json(201, { sha: s }); }
  if (rp === '/git/commits') { const s = 'commit' + (G.sha++); G.commits[s] = { tree: body.tree, message: body.message, parents: body.parents }; return json(201, { sha: s }); }
  if (rp === '/git/refs/heads/main' && m === 'PATCH') {
    const c = G.commits[body.sha], t = G.trees[c.tree];
    for (const e of t.tree) {
      if (e.sha === null) delete G.files[e.path];
      else G.files[e.path] = G.blobs[e.sha].toString(e.path.endsWith('.json') || e.path === 'CNAME' ? 'utf8' : 'binary');
    }
    G.head = body.sha; G.lastTree = t; G.lastCommit = c;
    return json(200, { object: { sha: body.sha } });
  }
  if (rp === '/pages' && m === 'GET') return G.pages ? json(200, { html_url: `https://${REPO}/` }) : json(404, { message: 'Not Found' });
  if (rp === '/pages' && m === 'POST') { G.pages = true; G.pagesBody = body; return json(201, { html_url: `https://${REPO}/` }); }
  if (p === '/users/jane') return json(200, { name: 'Jane Doe', bio: 'Builds things.', location: 'Oslo', avatar_url: 'https://avatars.example/jane.png', html_url: 'https://github.com/jane', blog: 'jane.dev' });
  if (p === '/users/jane/repos') return json(200, [
    { name: 'small', full_name: 'jane/small', fork: false, archived: false, stargazers_count: 3, language: 'Go', topics: ['cli'], description: 'Small tool', html_url: 'https://github.com/jane/small', homepage: '' },
    { name: 'big', full_name: 'jane/big', fork: false, archived: false, stargazers_count: 900, language: 'Rust', topics: ['db', 'rust'], description: 'Big database', html_url: 'https://github.com/jane/big', homepage: 'https://big.dev' },
    { name: 'forked', full_name: 'jane/forked', fork: true, archived: false, stargazers_count: 5000, language: 'C', topics: [], description: '', html_url: 'https://github.com/jane/forked', homepage: '' }
  ]);
  if (p === '/graphql') return json(200, { data: { user: { pinnedItems: { nodes: [{ nameWithOwner: 'jane/small' }] } } } });
  if (p.endsWith('/readme')) return route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: '# Project\nDoes a thing.' });
  return json(404, { message: 'unmocked ' + m + ' ' + p });
}

async function anthropic(route) {
  const req = route.request();
  const body = JSON.parse(req.postData());
  G.anthropic.push({ headers: req.headers(), body });
  const text = body.messages[0].content.some(c => c.type === 'text' && c.text.includes('JSON array'))
    ? 'Here you go:\n[{"index":0,"blurb":"AI blurb zero."}]'
    : 'I build tidy tools that people enjoy using.';
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }] }) });
}

// Effect libraries are served from local node_modules instead of the CDN.
const FX = [process.env.FX_LIBS, path.join(ROOT, 'node_modules')].filter(Boolean).find(d => fs.existsSync(path.join(d, 'vanta')));
function cdn(route) {
  const u = new URL(route.request().url()).pathname.slice('/npm/'.length);
  const m = /^(@[^/]+\/[^@/]+|[^@/]+)@[^/]+\/(.*)$/.exec(u);
  const f = m && FX && path.join(FX, m[1], m[2]);
  if (!f || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'nf' });
  return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(f) });
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failures = 0, passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failures++; console.log('  ✗', name, '\n    ', e.message.split('\n').slice(0, 6).join('\n     ')); }
}
async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, ...opts });
  await ctx.route('https://api.github.com/**', github);
  await ctx.route('https://api.anthropic.com/**', anthropic);
  await ctx.route('https://raw.githubusercontent.com/**', r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await ctx.route('https://avatars.example/**', r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await ctx.route('https://cdn.jsdelivr.net/npm/**', cdn);
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '/* font */' }));
  await ctx.route('https://gc.zgo.at/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__gc=1' }));
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('dialog', d => { page.errors.push('dialog: ' + d.message()); d.dismiss(); });
  return { ctx, page };
}
const frameOf = (page) => page.frameLocator('#frame');

console.log('Portfolio site');
await test('renders every theme with no errors, desktop and phone', async () => {
  for (const vp of [{ width: 1280, height: 860 }, { width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 }]) {
    const { ctx, page } = await newPage({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile });
    let seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
    for (const theme of ['minimal', 'midnight', 'aurora', 'glass', 'paper', 'terminal']) {
      await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...seed, theme, accent: '' }) }));
      await page.goto(BASE + '/');
      await page.waitForSelector('.hero h1');
      assert.equal(await page.getAttribute('html', 'data-theme'), theme);
      assert.equal(await page.locator('.card').count(), 3);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${theme} @${vp.width}px overflows sideways by ${overflow}px`);
      if (SHOTS) await page.waitForTimeout(900);
      if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, `theme-${theme}${vp.width < 500 ? '-phone' : ''}.png`), fullPage: vp.width < 500 ? false : false });
      await page.unroute('**/data/portfolio.json');
    }
    assert.deepEqual(page.errors, []);
    await ctx.close();
  }
});

await test('animations: sections fade in on scroll, switch off cleanly', async () => {
  const { ctx, page } = await newPage();
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
  await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(d) }));
  await page.goto(BASE + '/');
  await page.waitForSelector('.hero h1');
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('motion')));
  assert.equal(await page.locator('.bg-blobs i').count(), 3, 'glass theme has moving blobs');
  const before = await page.locator('#skills .chips.in').count();
  await page.locator('#contact').scrollIntoViewIfNeeded();
  await page.waitForSelector('#skills .chips.in');
  assert.equal(before, 0, 'skills start hidden until scrolled to');
  // after the fade, everything is fully visible
  await page.waitForTimeout(900);
  const op = await page.evaluate(() => getComputedStyle(document.querySelector('#contact .reveal')).opacity);
  assert.equal(op, '1');
  // card tilt follows the mouse
  const card = page.locator('.card').first();
  await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.2);
  assert.match(await card.evaluate(e => e.style.transform), /rotateY/);
  await page.unroute('**/data/portfolio.json');
  // motion off: no motion class, content visible straight away
  await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...d, motion: false }) }));
  await page.goto(BASE + '/');
  await page.waitForSelector('.hero h1');
  assert.ok(!(await page.evaluate(() => document.documentElement.classList.contains('motion'))));
  const op2 = await page.evaluate(() => getComputedStyle(document.querySelector('#skills .chips')).opacity);
  assert.equal(op2, '1');
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('effects: every animated background starts with the real libraries, fonts and entrances apply', async () => {
  assert.ok(FX, 'effect libraries not installed (npm install vanta@0.5.24 three@0.134.0 @tsparticles/slim@4.6.0)');
  const { ctx, page } = await newPage();
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
  const kinds = ['waves', 'net', 'fog', 'birds', 'globe', 'halo', 'cells', 'particles', 'stars', 'snow', 'bubbles'];
  for (const [i, bg] of kinds.entries()) {
    const theme = ['glass', 'minimal', 'midnight', 'paper'][i % 4];
    const font = ['inter', 'playfair', 'jetbrains', 'default'][i % 4];
    const entrance = ['zoom', 'slide', 'flip', 'blur'][i % 4];
    await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...d, theme, effects: { background: bg, font, entrance } }) }));
    await page.goto(BASE + '/');
    await page.waitForSelector('#ff-bg canvas', { timeout: 15000 });
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('has-fx')));
    assert.equal(await page.locator('.bg-blobs').count(), 0);
    assert.equal(await page.getAttribute('html', 'data-entrance'), entrance);
    const fontVar = await page.evaluate(() => document.documentElement.style.getPropertyValue('--head'));
    if (font === 'default') assert.equal(fontVar, ''); else assert.ok(fontVar.length > 0, 'font applied');
    const ow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(ow <= 0, bg + ' overflows by ' + ow);
    if (SHOTS && ['net', 'stars', 'birds', 'waves'].includes(bg)) { await page.waitForTimeout(1500); await page.screenshot({ path: path.join(SHOT_DIR, `effect-${bg}.png`) }); }
    await page.unroute('**/data/portfolio.json');
  }
  assert.deepEqual(page.errors, []);
  // motion off: no animated background at all
  await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...d, motion: false, effects: { background: 'net' } }) }));
  await page.goto(BASE + '/');
  await page.waitForSelector('.hero h1');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#ff-bg').count(), 0);
  await ctx.close();
});

await test('escapes HTML and drops javascript: links', async () => {
  const { ctx, page } = await newPage();
  const evil = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
  evil.profile.name = '<img src=x onerror="window.__pwned=1">Eve';
  evil.links = [{ label: 'bad', url: 'javascript:window.__pwned=1' }, { label: 'ok', url: 'https://ok.example' }];
  evil.projects[0].url = 'javascript:alert(1)';
  evil.accent = 'red;} body{display:none';
  await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(evil) }));
  await page.goto(BASE + '/');
  await page.waitForSelector('.hero h1');
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
  assert.match(await page.textContent('.hero h1'), /<img/);
  assert.equal(await page.locator('a[href^="javascript"]').count(), 0);
  assert.equal(await page.locator('.hero .links a').count(), 2); // ok link + email
  await ctx.close();
});

await test('live star counts and GoatCounter load when configured', async () => {
  const { ctx, page } = await newPage();
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
  d.github = { username: 'jane', liveStats: true };
  d.projects[0].url = 'https://github.com/jane/big';
  d.analytics.goatcounter = 'jane';
  await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(d) }));
  await page.goto(BASE + '/');
  await page.waitForFunction(() => [...document.querySelectorAll('.star-n')].some(e => e.textContent === '900'));
  await page.waitForFunction(() => window.__gc === 1);
  await ctx.close();
});

await test('contact form posts JSON to the form endpoint', async () => {
  const { ctx, page } = await newPage();
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/portfolio.json'), 'utf8'));
  d.contact.formEndpoint = 'https://formspree.io/f/abc';
  let got;
  await page.route('https://formspree.io/**', r => { got = JSON.parse(r.request().postData()); r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}', headers: { 'access-control-allow-origin': '*' } }); });
  await page.route('**/data/portfolio.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(d) }));
  await page.goto(BASE + '/');
  await page.fill('form.contact [name=name]', 'Sam');
  await page.fill('form.contact [name=email]', 'sam@example.com');
  await page.fill('form.contact [name=message]', 'Hi!');
  await page.click('form.contact button');
  await page.waitForSelector('text=Thanks! Your message was sent.');
  assert.deepEqual(got, { name: 'Sam', email: 'sam@example.com', message: 'Hi!' });
  await ctx.close();
});

console.log('Dashboard');
await test('rejects a bad key with a clear message', async () => {
  G = makeRepo();
  const { ctx, page } = await newPage();
  await page.goto(BASE + '/admin/');
  await page.fill('#c-repo', FULL);
  await page.fill('#c-token', 'github_pat_bad');
  await page.click('#c-go');
  await page.waitForSelector('#c-err:has-text("didn\'t accept")');
  const href = await page.getAttribute('#c-token-link', 'href');
  assert.match(href, /personal-access-tokens\/new\?.*target_name=jane.*contents=write/);
  await ctx.close();
});

let shotsCtx;
await test('connect, edit with live preview, upload photo, publish one commit, turn on Pages', async () => {
  G = makeRepo();
  const { ctx, page } = await newPage({ deviceScaleFactor: SHOTS ? 2 : 1 });
  shotsCtx = ctx;
  await page.goto(BASE + '/admin/');
  if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, 'dashboard-connect.png') });
  await page.fill('#c-repo', 'https://github.com/' + FULL);
  await page.fill('#c-token', 'github_pat_good');
  await page.click('#c-go');
  await page.waitForSelector('#editor:not([hidden])');
  assert.equal(await page.inputValue('[data-bind="profile.name"]'), 'Remote Person');
  await frameOf(page).locator('.hero h1:has-text("Remote Person")').waitFor();

  await page.fill('[data-bind="profile.name"]', 'Jane Q. Public');
  await frameOf(page).locator('.hero h1:has-text("Jane Q. Public")').waitFor();
  assert.ok(await page.isVisible('#dirty'));

  await page.setInputFiles('#avatar-file', { name: 'me.png', mimeType: 'image/png', buffer: PNG });
  await frameOf(page).locator('img.avatar[src^="data:image/jpeg"]').waitFor();

  await page.click('[data-tab="look"]');
  await page.click('.theme[data-theme="midnight"]');
  await frameOf(page).locator('html[data-theme="midnight"]').waitFor();

  await page.selectOption('[data-bind="effects.background"]', 'particles');
  await frameOf(page).locator('#ff-bg canvas').waitFor({ timeout: 15000 });
  await page.selectOption('[data-bind="effects.background"]', 'none');
  await frameOf(page).locator('html:not(.has-fx)').waitFor();
  assert.equal(await frameOf(page).locator('#ff-bg').count(), 0, 'old background removed');
  await page.selectOption('[data-bind="effects.font"]', 'space-grotesk');

  await page.click('[data-tab="projects"]');
  await page.click('[data-add="projects"]');
  await page.locator('#projects-list .item').last().locator('[data-k="name"]').fill('Brand new thing');
  await frameOf(page).locator('.card h3:has-text("Brand new thing")').waitFor();
  assert.ok(await frameOf(page).locator('html.settled').count() === 1, 'preview re-renders skip entrance animations');
  // move it to the top
  for (let i = 0; i < 3; i++) await page.locator('#projects-list .item:has(.t:text-is("Brand new thing")) [data-mv="-1"]').click();
  assert.equal(await page.locator('#projects-list .item .t').first().textContent(), 'Brand new thing');

  await page.click('[data-tab="extras"]');
  await page.fill('#domain', 'https://www.jane.dev/');

  if (SHOTS) {
    await page.click('[data-tab="profile"]');
    await page.screenshot({ path: path.join(SHOT_DIR, 'dashboard.png') });
  }

  await page.click('#btn-publish');
  await page.waitForSelector('.modal-card:has-text("One more step")');
  const saved = JSON.parse(G.files['data/portfolio.json']);
  assert.equal(saved.profile.name, 'Jane Q. Public');
  assert.equal(saved.theme, 'midnight');
  assert.deepEqual(saved.effects, { background: 'none', font: 'space-grotesk', entrance: 'rise' });
  assert.equal(saved.projects[0].name, 'Brand new thing');
  assert.match(saved.profile.avatar, /^assets\/uploads\/avatar-.*\.jpg$/);
  assert.ok(G.files[saved.profile.avatar], 'avatar file committed');
  assert.equal(G.files['CNAME'], 'www.jane.dev\n');
  assert.equal(G.lastTree.tree.length, 3, 'json + avatar + CNAME in one commit');
  assert.deepEqual(G.lastCommit.parents, ['c0']);
  assert.equal(G.calls.filter(c => c.startsWith('PATCH')).length, 1);

  await page.click('.modal-card button:has-text("Turn on my site")');
  await page.waitForSelector('.modal-card:has-text("switching on")');
  assert.deepEqual(G.pagesBody, { build_type: 'legacy', source: { branch: 'main', path: '/' } });
  await page.click('.modal-card button');
  assert.ok(await page.isHidden('#dirty'));

  // publishing again with no changes does nothing
  const before = G.calls.length;
  await page.click('#btn-publish');
  await page.waitForSelector('#toast:has-text("Nothing new")');
  assert.equal(G.calls.length, before);
  assert.deepEqual(page.errors, []);
});

await test('remembers the key, warns about remote changes before overwriting', async () => {
  const page = await shotsCtx.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(BASE + '/admin/');
  // repo is remembered from last time, key too
  await page.waitForSelector('#editor:not([hidden])');
  assert.equal(await page.inputValue('[data-bind="profile.name"]'), 'Jane Q. Public');
  // someone edits on GitHub meanwhile
  const d = JSON.parse(G.files['data/portfolio.json']); d.profile.title = 'Edited elsewhere';
  G.files['data/portfolio.json'] = JSON.stringify(d, null, 2) + '\n';
  await page.fill('[data-bind="profile.location"]', 'Bergen');
  await page.click('#btn-publish');
  await page.waitForSelector('.modal-card:has-text("changed on GitHub")');
  await page.click('.modal-card button:has-text("Cancel")');
  assert.equal(JSON.parse(G.files['data/portfolio.json']).profile.title, 'Edited elsewhere');
  await page.click('#btn-publish');
  await page.click('.modal-card button:has-text("Publish anyway")');
  await page.waitForSelector('.modal-card:has-text("Published")');
  assert.equal(JSON.parse(G.files['data/portfolio.json']).profile.location, 'Bergen');
  await page.click('.modal-card button');
  assert.deepEqual(page.errors, []);
  await page.close();
});

await test('keeps unsaved edits as a draft across reloads', async () => {
  const page = await shotsCtx.newPage();
  await page.goto(BASE + '/admin/');
  await page.waitForSelector('#editor:not([hidden])');
  await page.fill('[data-bind="profile.title"]', 'Draft headline');
  await page.waitForTimeout(600);
  page.on('dialog', d => d.accept()); // beforeunload
  await page.reload();
  await page.waitForSelector('.modal-card:has-text("Pick up where")');
  await page.click('.modal-card button:has-text("Restore")');
  assert.equal(await page.inputValue('[data-bind="profile.title"]'), 'Draft headline');
  await page.close();
});

await test('auto-fills from GitHub: profile, pinned first, forks skipped', async () => {
  G = makeRepo();
  const { ctx, page } = await newPage();
  await page.goto(BASE + '/admin/?demo=1');
  await page.waitForSelector('#editor:not([hidden])');
  await page.fill('[data-bind="profile.name"]', '');
  await page.fill('[data-bind="profile.bio"]', '');
  await page.click('[data-tab="import"]');
  await page.fill('#gh-user', 'jane');
  await page.click('#gh-fetch');
  await page.waitForSelector('.repo-list');
  const names = await page.locator('.repo-list .rn').allTextContents();
  assert.equal(names.length, 2, 'fork is skipped');
  // demo mode has no token, so no pinned info: sorted by stars
  assert.match(names[0], /^big/);
  await page.check('#gh-replace');
  await page.click('#gh-apply');
  await frameOf(page).locator('.hero h1:has-text("Jane Doe")').waitFor();
  await frameOf(page).locator('.card h3:has-text("big")').waitFor();
  const n = await page.evaluate(() => document.querySelectorAll('#projects-list .item').length);
  assert.equal(n, 2);
  assert.ok(await frameOf(page).locator('.hero a[href="https://jane.dev"]').count() === 1);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('imports a JSON Resume file', async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + '/admin/?demo=1');
  await page.waitForSelector('#editor:not([hidden])');
  await page.click('[data-tab="import"]');
  const resume = { basics: { name: 'X', label: 'Designer', profiles: [{ network: 'Dribbble', url: 'https://dribbble.com/x' }] },
    work: [{ name: 'Acme', position: 'Lead designer', startDate: '2021-03-01', summary: 'Led design.' }], skills: [{ name: 'Design', keywords: ['Figma', 'UX'] }] };
  await page.setInputFiles('#jr-file', { name: 'resume.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(resume)) });
  await page.waitForSelector('#jr-msg:has-text("Imported")');
  await frameOf(page).locator('.timeline h3:has-text("Lead designer")').waitFor();
  await frameOf(page).locator('.chips li:has-text("Figma")').waitFor();
  await frameOf(page).locator('.hero a[href="https://dribbble.com/x"]').waitFor();
  await ctx.close();
});

await test('AI help: bio, blurbs, uses the key only from the browser', async () => {
  G = makeRepo();
  const { ctx, page } = await newPage();
  await page.goto(BASE + '/admin/?demo=1');
  await page.waitForSelector('#editor:not([hidden])');
  await page.click('[data-tab="ai"]');
  await page.click('#ai-bio');
  await page.waitForSelector('#ai-out .err:has-text("API key")');
  await page.fill('#ai-key', 'sk-ant-test');
  await page.click('#ai-bio');
  await page.waitForSelector('#ai-out .suggest');
  await page.click('#ai-out button:has-text("Use this")');
  await frameOf(page).locator('.bio:has-text("tidy tools")').waitFor();
  const call = G.anthropic[0];
  assert.equal(call.headers['x-api-key'], 'sk-ant-test');
  assert.equal(call.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(call.body.model, 'claude-opus-5-5');
  await page.click('#ai-blurbs');
  await page.waitForSelector('#ai-out:has-text("AI blurb zero.")');
  await page.click('#ai-all');
  await frameOf(page).locator('.card p:has-text("AI blurb zero.")').waitFor();
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await test('dashboard works on a phone: switch between Edit and Preview', async () => {
  const { ctx, page } = await newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: SHOTS ? 2 : 1 });
  await page.goto(BASE + '/admin/');
  const ow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ow <= 0, 'connect screen overflows by ' + ow);
  if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, 'phone-connect.png') });
  await page.click('#c-demo');
  await page.waitForSelector('#editor:not([hidden])');
  assert.ok(await page.isHidden('#pane-preview'));
  await page.fill('[data-bind="profile.name"]', 'Phone Edit');
  if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, 'phone-edit.png') });
  await page.click('.mobile-switch [data-pane="preview"]');
  assert.ok(await page.isVisible('#pane-preview'));
  await frameOf(page).locator('.hero h1:has-text("Phone Edit")').waitFor();
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOT_DIR, 'phone-preview.png') }); }
  const ow2 = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(ow2 <= 0, 'editor overflows by ' + ow2);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

await browser.close();
server.close();
console.log(`\n${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
