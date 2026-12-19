/* Forkfolio dashboard. Runs fully in the browser and talks only to:
 *  - api.github.com (with the user's fine-grained token) to read and commit files
 *  - api.anthropic.com (only if the user adds their own key for AI help)
 * No build step and no dependencies. */
(function () {
  'use strict';

  var GH = 'https://api.github.com';
  var DATA_PATH = 'data/portfolio.json';
  var TEMPLATE_REPO = 'gordelabs/forkfolio'; // the public template; visitors of its demo edit their own repo
  var THEMES = [
    { id: 'minimal', name: 'Minimal', c: ['#ffffff', '#111827', '#4f46e5', '#e5e7eb'] },
    { id: 'midnight', name: 'Midnight', c: ['#0b1020', '#e6eaf2', '#38bdf8', '#24304d'] },
    { id: 'aurora', name: 'Aurora', c: ['#1a1240', '#f2f0ff', '#7c5cff', '#ff50b4'] },
    { id: 'glass', name: 'Glass', c: ['linear-gradient(135deg,#3b1d8f,#0e7490 55%,#9d174d)', '#ffffff', '#8b5cf6', 'rgba(255,255,255,.35)'] },
    { id: 'paper', name: 'Paper', c: ['#fbf8f2', '#2a2522', '#b4532a', '#e4dccd'] },
    { id: 'terminal', name: 'Terminal', c: ['#0a0f0a', '#c8f7d4', '#39ff88', '#1f3324'] }
  ];
  var DEFAULTS = {
    theme: 'minimal', accent: '', motion: true, effects: { background: 'none', font: 'default', entrance: 'rise' }, profile: { name: '', title: '', location: '', bio: '', avatar: '', email: '', resume: '', available: false },
    links: [], projects: [], experience: [], skills: [],
    sections: { projects: true, experience: true, skills: true, contact: true },
    github: { username: '', liveStats: true }, contact: { formEndpoint: '' }, analytics: { goatcounter: '' }, seo: { title: '', description: '' }
  };

  var S = {
    data: null, original: '', pending: {}, cname: '', cnameOrig: '',
    repo: null, branch: 'main', token: '', demo: false, remoteSha: null, frameReady: false
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };

  // ---------- small helpers ----------
  function b64encode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(String(b64).replace(/\s/g, '')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function getPath(obj, path) {
    return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj);
  }
  function setPath(obj, path, val) {
    var ks = path.split('.'), last = ks.pop();
    var o = ks.reduce(function (o, k) { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; return o[k]; }, obj);
    o[last] = val;
  }
  function merge(def, d) {
    var out = JSON.parse(JSON.stringify(def));
    Object.keys(d || {}).forEach(function (k) {
      if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = merge(out[k], d[k]);
      else out[k] = d[k];
    });
    return out;
  }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  function repoKey() { return S.demo ? 'demo' : S.repo; }

  var toastT;
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, bad ? 6000 : 3200);
  }

  // modal(html, [{label, value, cls}]) -> Promise<value>
  function modal(html, buttons) {
    return new Promise(function (resolve) {
      var m = $('#modal'), c = $('#modal-card');
      c.innerHTML = html + '<div class="actions">' + (buttons || [{ label: 'OK', value: true }]).map(function (b, i) {
        return '<button class="btn ' + (b.cls || '') + '" data-i="' + i + '">' + esc(b.label) + '</button>';
      }).join('') + '</div>';
      m.hidden = false;
      $$('.actions button', c).forEach(function (btn) {
        btn.onclick = function () { m.hidden = true; resolve(buttons ? buttons[+btn.dataset.i].value : true); };
      });
    });
  }

  // ---------- GitHub API ----------
  function api(path, opts) {
    opts = opts || {};
    var headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (opts.accept) headers.Accept = opts.accept;
    return fetch(path.indexOf('http') === 0 ? path : GH + path, {
      method: opts.method || 'GET', headers: headers, cache: 'no-store',
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      if (r.status === 204) return null;
      return (opts.accept && opts.accept.indexOf('raw') > -1 ? r.text() : r.json().catch(function () { return null; })).then(function (j) {
        if (!r.ok) {
          var e = new Error((j && j.message) || ('GitHub said ' + r.status));
          e.status = r.status; throw e;
        }
        return j;
      });
    });
  }
  function rawUrl(path) {
    return 'https://raw.githubusercontent.com/' + S.repo + '/' + S.branch + '/' + path.replace(/^\/+/, '');
  }

  // ---------- connect ----------
  function guessRepo() {
    var saved = localStorage.getItem('ff-repo');
    var m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname);
    if (m) {
      var seg = location.pathname.split('/').filter(Boolean)[0];
      var guess = m[1] + '/' + (seg && seg !== 'admin' ? seg : m[1] + '.github.io');
      if (guess.toLowerCase() !== TEMPLATE_REPO) return guess;
    }
    return saved || '';
  }
  function tokenLink(owner) {
    var q = 'name=' + encodeURIComponent('Forkfolio dashboard') +
      '&description=' + encodeURIComponent('Lets the Forkfolio dashboard save your portfolio. Choose only your portfolio repo.') +
      (owner ? '&target_name=' + encodeURIComponent(owner) : '') +
      '&expires_in=366&contents=write&pages=write';
    return 'https://github.com/settings/personal-access-tokens/new?' + q;
  }
  function updateTokenLink() {
    var owner = ($('#c-repo').value.split('/')[0] || '').trim();
    $('#c-token-link').href = tokenLink(owner);
  }

  function showConnect(err) {
    $('#editor').hidden = true; $('#connect').hidden = false;
    $('#c-repo').value = S.repo || guessRepo();
    $('#c-err').textContent = err || '';
    updateTokenLink();
  }

  function normRepo(v) {
    v = String(v || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
    return /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(v) ? v : '';
  }

  function connect() {
    var repo = normRepo($('#c-repo').value), token = $('#c-token').value.trim();
    if (!repo) { $('#c-err').textContent = 'Enter your repo as username/repo-name.'; return; }
    if (!token) { $('#c-err').textContent = 'Paste the key from GitHub first.'; return; }
    var btn = $('#c-go'); btn.disabled = true; btn.textContent = 'Connecting…';
    S.token = token; S.repo = repo; S.demo = false;
    load().then(function () {
      localStorage.setItem('ff-repo', repo);
      if ($('#c-remember').checked) localStorage.setItem('ff-token', token);
      else sessionStorage.setItem('ff-token', token);
    }).catch(function (e) {
      S.token = '';
      var msg = e.status === 401 ? 'GitHub didn\'t accept that key. Copy it again, it starts with github_pat_.'
        : e.status === 404 ? 'Can\'t see ' + repo + '. Check the name, and that the key was given access to this repo.'
        : e.message;
      $('#c-err').textContent = msg;
    }).then(function () { btn.disabled = false; btn.textContent = 'Connect'; });
  }

  function load() {
    return api('/repos/' + S.repo).then(function (r) {
      S.branch = r.default_branch || 'main';
      if (r.permissions && r.permissions.push === false) {
        var e = new Error('This key can read ' + S.repo + ' but not save to it. Make a new key with Contents set to Read and write.'); throw e;
      }
      return Promise.all([
        api('/repos/' + S.repo + '/contents/' + DATA_PATH + '?ref=' + S.branch).catch(function (e) { if (e.status === 404) return null; throw e; }),
        api('/repos/' + S.repo + '/contents/CNAME?ref=' + S.branch).catch(function () { return null; })
      ]);
    }).then(function (res) {
      var file = res[0], cn = res[1];
      S.cnameOrig = S.cname = cn && cn.content ? b64decode(cn.content).trim() : '';
      if (file) {
        S.remoteSha = file.sha;
        var d;
        try { d = JSON.parse(b64decode(file.content)); } catch (e) { throw new Error(DATA_PATH + ' in your repo isn\'t valid JSON. Fix it on GitHub or delete it to start fresh.'); }
        return d;
      }
      S.remoteSha = null;
      toast('No portfolio found in this repo yet. Starting from the example.');
      return fetch('../data/portfolio.json').then(function (r) { return r.json(); }).catch(function () { return {}; });
    }).then(startEditor);
  }

  function startDemo() {
    S.demo = true; S.token = ''; S.repo = 'demo';
    fetch('../data/portfolio.json').then(function (r) { return r.json(); }).catch(function () { return {}; }).then(startEditor);
  }

  function startEditor(d) {
    S.data = merge(DEFAULTS, d);
    S.original = JSON.stringify(S.data);
    S.pending = {};
    $('#connect').hidden = true; $('#editor').hidden = false;
    $('#repo-pill').textContent = S.demo ? 'Demo mode, nothing is saved' : S.repo;
    $('#btn-publish').textContent = S.demo ? 'Download' : 'Publish';
    $('#gh-user').value = S.data.github.username || (S.demo ? '' : S.repo.split('/')[0]);
    $('#domain').value = S.cname;
    var draft = localStorage.getItem('ff-draft:' + repoKey());
    if (draft && draft !== S.original) {
      modal('<h2>Pick up where you left off?</h2><p class="muted">You have unsaved changes from last time on this device.</p>',
        [{ label: 'Start fresh', value: false, cls: 'btn-ghost' }, { label: 'Restore changes', value: true }]).then(function (yes) {
        if (yes) { try { S.data = merge(DEFAULTS, JSON.parse(draft)); } catch (e) {} }
        else localStorage.removeItem('ff-draft:' + repoKey());
        renderAll();
      });
    }
    renderAll();
  }

  // ---------- state changes ----------
  var saveDraft = debounce(function () {
    if (isDirty()) localStorage.setItem('ff-draft:' + repoKey(), JSON.stringify(S.data));
    else localStorage.removeItem('ff-draft:' + repoKey());
  }, 400);
  var pushPreview = debounce(sendPreview, 80);

  function isDirty() {
    return JSON.stringify(S.data) !== S.original || Object.keys(S.pending).length > 0 || S.cname !== S.cnameOrig;
  }
  function changed() {
    $('#dirty').hidden = !isDirty();
    saveDraft(); pushPreview();
  }

  // Resolve an image path for display inside the dashboard and preview.
  function resolveAsset(p) {
    if (!p) return '';
    if (S.pending[p] && S.pending[p].dataUrl) return S.pending[p].dataUrl;
    if (/^(https?:|data:)/i.test(p)) return p;
    if (!S.demo && S.repo) return rawUrl(p);
    return '../' + p.replace(/^\/+/, '');
  }

  function sendPreview() {
    var f = $('#frame');
    if (!S.frameReady || !f.contentWindow || !S.data) return;
    var d = JSON.parse(JSON.stringify(S.data));
    d.profile.avatar = resolveAsset(d.profile.avatar);
    if (d.profile.resume && !/^(https?:|mailto:)/i.test(d.profile.resume) && !S.pending[d.profile.resume]) d.profile.resume = resolveAsset(d.profile.resume);
    (d.projects || []).forEach(function (p) { p.image = resolveAsset(p.image); });
    d.github = merge({}, d.github); d.github.liveStats = false;
    f.contentWindow.postMessage({ type: 'forkfolio:data', data: d }, location.origin);
  }

  window.addEventListener('message', function (ev) {
    if (ev.origin === location.origin && ev.data && ev.data.type === 'forkfolio:ready') { S.frameReady = true; sendPreview(); }
  });

  // ---------- render ----------
  function renderAll() {
    $$('[data-bind]').forEach(function (el) {
      var v = getPath(S.data, el.dataset.bind);
      if (el.type === 'checkbox') el.checked = v !== false && !!(v || el.dataset.bind.indexOf('sections.') === 0);
      else el.value = v == null ? '' : v;
    });
    $('#skills-input').value = (S.data.skills || []).join(', ');
    renderAvatar(); renderThemes(); renderAccent();
    LISTS.forEach(renderList);
    changed();
  }

  function renderAvatar() {
    var src = resolveAsset(S.data.profile.avatar);
    var img = $('#avatar-prev');
    if (src) img.src = src; else img.removeAttribute('src');
  }

  function renderThemes() {
    $('#themes').innerHTML = THEMES.map(function (t) {
      return '<button class="theme' + (S.data.theme === t.id ? ' on' : '') + '" data-theme="' + t.id + '"><div class="sw" style="background:' + t.c[0] + '">' +
        '<i style="width:60%;background:' + t.c[1] + '"></i><i style="width:40%;background:' + t.c[2] + '"></i><i style="width:75%;background:' + t.c[3] + '"></i></div><span>' + t.name + '</span></button>';
    }).join('');
  }
  function themeDefaultAccent() { var t = THEMES.filter(function (t) { return t.id === S.data.theme; })[0]; return t ? t.c[2] : '#4f46e5'; }
  function renderAccent() { $('#accent').value = /^#[0-9a-f]{6}$/i.test(S.data.accent || '') ? S.data.accent : themeDefaultAccent(); }

  // Repeating lists: links, projects, experience
  var LISTS = [
    { key: 'links', el: '#links-list', title: function (x) { return x.label || x.url; }, blank: { label: '', url: '' },
      fields: [{ k: 'label', l: 'Label', ph: 'GitHub' }, { k: 'url', l: 'URL', ph: 'https://…' }] },
    { key: 'projects', el: '#projects-list', title: function (x) { return x.name; },
      blank: { name: '', description: '', url: '', demo: '', image: '', tags: [], stars: 0, language: '', featured: false },
      fields: [{ k: 'name', l: 'Name' }, { k: 'description', l: 'Description', t: 'textarea' },
        { k: 'url', l: 'Code link', ph: 'https://github.com/…', half: true }, { k: 'demo', l: 'Live link', ph: 'https://…', half: true },
        { k: 'tags', l: 'Tags (comma separated)', t: 'tags' }, { k: 'stars', l: 'Stars', t: 'number', half: true },
        { k: 'featured', l: 'Featured', t: 'check' }, { k: 'image', l: 'Screenshot', t: 'image' }] },
    { key: 'experience', el: '#experience-list', title: function (x) { return [x.role, x.company].filter(Boolean).join(' at '); },
      blank: { role: '', company: '', start: '', end: '', summary: '' },
      fields: [{ k: 'role', l: 'Role', half: true }, { k: 'company', l: 'Company', half: true },
        { k: 'start', l: 'From', ph: '2022', half: true }, { k: 'end', l: 'To', ph: 'Present', half: true },
        { k: 'summary', l: 'What you did', t: 'textarea' }] }
  ];
  var openItems = { links: {}, projects: {}, experience: {} };

  function fieldHtml(f, item, i) {
    var v = item[f.k], id = 'f-' + f.k + '-' + i;
    if (f.t === 'check') return '<label class="check"><input type="checkbox" data-k="' + f.k + '"' + (v ? ' checked' : '') + '> ' + f.l + '</label>';
    if (f.t === 'image') {
      return '<div class="field">' + f.l + '<div class="row"><label class="btn btn-ghost btn-sm">Upload<input type="file" accept="image/*" data-img="' + i + '" hidden></label>' +
        '<input data-k="image" value="' + esc(v) + '" placeholder="or paste an image link"></div></div>';
    }
    if (f.t === 'textarea') return '<label class="field" for="' + id + '">' + f.l + '<textarea id="' + id + '" rows="3" data-k="' + f.k + '">' + esc(v) + '</textarea></label>';
    if (f.t === 'tags') v = (v || []).join(', ');
    return '<label class="field" for="' + id + '">' + f.l + '<input id="' + id + '" data-k="' + f.k + '"' + (f.t === 'number' ? ' type="number" min="0"' : '') +
      ' value="' + esc(v) + '" placeholder="' + esc(f.ph || '') + '"></label>';
  }

  function renderList(L) {
    var box = $(L.el), arr = S.data[L.key] || [];
    box.innerHTML = arr.map(function (item, i) {
      var t = L.title(item), open = openItems[L.key][i];
      var body = '', half = [];
      L.fields.forEach(function (f) {
        if (f.half) { half.push(fieldHtml(f, item, i)); if (half.length === 2) { body += '<div class="grid2">' + half.join('') + '</div>'; half = []; } }
        else { if (half.length) { body += '<div class="grid2">' + half.join('') + '</div>'; half = []; } body += fieldHtml(f, item, i); }
      });
      if (half.length) body += '<div class="grid2">' + half.join('') + '</div>';
      var extra = L.key === 'projects' ? (item.featured ? ' <span class="feat">Featured</span>' : '') + (item.stars ? ' <span class="star-tag">★ ' + esc(item.stars) + '</span>' : '') : '';
      return '<div class="item' + (open ? ' open' : '') + '" data-i="' + i + '"><div class="item-head">' +
        '<span class="t' + (t ? '' : ' empty') + '">' + esc(t || 'Untitled') + '</span>' + extra +
        '<button data-mv="-1" title="Move up" aria-label="Move up">↑</button><button data-mv="1" title="Move down" aria-label="Move down">↓</button>' +
        '<button data-del title="Remove" aria-label="Remove">✕</button></div><div class="item-body">' + body + '</div></div>';
    }).join('') || '<p class="muted small">Nothing here yet.</p>';
  }

  function wireLists() {
    LISTS.forEach(function (L) {
      var box = $(L.el);
      box.addEventListener('click', function (ev) {
        var itemEl = ev.target.closest('.item'); if (!itemEl) return;
        var i = +itemEl.dataset.i, arr = S.data[L.key];
        if (ev.target.closest('[data-del]')) {
          arr.splice(i, 1); openItems[L.key] = {}; renderList(L); changed(); return;
        }
        var mv = ev.target.closest('[data-mv]');
        if (mv) {
          var j = i + +mv.dataset.mv; if (j < 0 || j >= arr.length) return;
          var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
          var o = openItems[L.key], oi = o[i]; o[i] = o[j]; o[j] = oi;
          renderList(L); changed(); return;
        }
        if (ev.target.closest('.item-head')) {
          openItems[L.key][i] = !openItems[L.key][i];
          itemEl.classList.toggle('open');
        }
      });
      box.addEventListener('input', function (ev) {
        var k = ev.target.dataset.k; if (!k) return;
        var itemEl = ev.target.closest('.item'), i = +itemEl.dataset.i, item = S.data[L.key][i];
        var v = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
        if (k === 'tags') v = v.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        if (k === 'stars') v = Math.max(0, parseInt(v, 10) || 0);
        item[k] = v;
        var t = L.title(item), tEl = $('.t', itemEl);
        tEl.textContent = t || 'Untitled'; tEl.classList.toggle('empty', !t);
        if (k === 'featured') renderList(L);
        changed();
      });
      box.addEventListener('change', function (ev) {
        if (ev.target.dataset.img == null || !ev.target.files[0]) return;
        var i = +ev.target.dataset.img;
        addImage(ev.target.files[0], 1400, 'project-' + slug(S.data.projects[i].name || 'image')).then(function (path) {
          setPending(S.data.projects[i], 'image', path); renderList(L); changed();
        });
      });
    });
    $$('[data-add]').forEach(function (b) {
      b.onclick = function () {
        var L = LISTS.filter(function (l) { return l.key === b.dataset.add; })[0];
        S.data[L.key].push(JSON.parse(JSON.stringify(L.blank)));
        openItems[L.key][S.data[L.key].length - 1] = true;
        renderList(L); changed();
        var last = $(L.el).lastElementChild; if (last) { last.scrollIntoView({ block: 'nearest' }); var inp = $('input,textarea', last); if (inp) inp.focus(); }
      };
    });
  }

  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file'; }

  // Replace a field's value with a new pending upload, dropping the old pending one.
  function setPending(obj, key, path) {
    var old = obj[key];
    if (old && S.pending[old] && old !== path) delete S.pending[old];
    obj[key] = path;
  }

  // Resize an image in the browser and queue it for the next publish.
  function addImage(file, max, base) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) { toast('That isn\'t an image.', true); return reject(); }
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          var scale = Math.min(1, max / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var dataUrl = c.toDataURL('image/jpeg', 0.86);
          var path = 'assets/uploads/' + base + '-' + Date.now().toString(36) + '.jpg';
          S.pending[path] = { b64: dataUrl.split(',')[1], dataUrl: dataUrl };
          resolve(path);
        };
        img.onerror = function () { toast('Couldn\'t read that image.', true); reject(); };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  // ---------- wire static controls ----------
  function wire() {
    $('#c-repo').addEventListener('input', updateTokenLink);
    $('#c-go').onclick = connect;
    $('#c-token').addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });
    $('#c-demo').onclick = startDemo;

    $$('[data-bind]').forEach(function (el) {
      el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', function () {
        setPath(S.data, el.dataset.bind, el.type === 'checkbox' ? el.checked : el.value);
        changed();
      });
    });
    $('#skills-input').addEventListener('input', function (e) {
      S.data.skills = e.target.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean); changed();
    });
    $('#domain').addEventListener('input', function (e) {
      S.cname = e.target.value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); changed();
    });

    $('.tabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]'); if (!b) return;
      $$('.tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
      $$('.panel').forEach(function (p) { p.classList.toggle('on', p.dataset.panel === b.dataset.tab); });
    });
    $$('.seg button').forEach(function (b) {
      b.onclick = function () {
        $$('.seg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#frame-wrap').classList.toggle('phone', b.dataset.device === 'phone');
      };
    });
    $('.main').dataset.pane = 'edit';
    $$('.mobile-switch button').forEach(function (b) {
      b.onclick = function () {
        $$('.mobile-switch button').forEach(function (x) { x.classList.toggle('on', x === b); });
        $('.main').dataset.pane = b.dataset.pane;
      };
    });

    $('#themes').addEventListener('click', function (e) {
      var b = e.target.closest('[data-theme]'); if (!b) return;
      S.data.theme = b.dataset.theme; S.data.accent = '';
      renderThemes(); renderAccent(); changed();
    });
    $('#accent').addEventListener('input', function (e) { S.data.accent = e.target.value; changed(); });
    $('#accent-reset').onclick = function () { S.data.accent = ''; renderAccent(); changed(); };

    $('#avatar-file').addEventListener('change', function (e) {
      if (!e.target.files[0]) return;
      addImage(e.target.files[0], 600, 'avatar').then(function (path) { setPending(S.data.profile, 'avatar', path); renderAvatar(); changed(); });
      e.target.value = '';
    });
    $('#avatar-clear').onclick = function () { setPending(S.data.profile, 'avatar', ''); renderAvatar(); changed(); };
    $('#resume-file').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      if (f.size > 5 * 1024 * 1024) { toast('Please use a PDF under 5 MB.', true); return; }
      var fr = new FileReader();
      fr.onload = function () {
        var path = 'assets/uploads/resume.pdf';
        S.pending[path] = { b64: fr.result.split(',')[1], pdf: true };
        S.data.profile.resume = path; $('[data-bind="profile.resume"]').value = path; changed();
        toast('Resume attached. It goes live when you publish.');
      };
      fr.readAsDataURL(f); e.target.value = '';
    });

    $('#btn-publish').onclick = publish;
    $('#btn-menu').onclick = function (e) { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
    document.addEventListener('click', function () { $('#menu').hidden = true; });
    $('#menu').addEventListener('click', function (e) {
      var a = (e.target.closest('[data-act]') || {}).dataset; if (!a) return;
      if (a.act === 'download') download();
      if (a.act === 'view') window.open(siteUrl(), '_blank', 'noopener');
      if (a.act === 'discard') {
        modal('<h2>Discard unsaved changes?</h2><p class="muted">Your portfolio goes back to the last published version.</p>',
          [{ label: 'Keep editing', value: false, cls: 'btn-ghost' }, { label: 'Discard', value: true, cls: 'btn-danger' }]).then(function (yes) {
          if (!yes) return;
          S.data = JSON.parse(S.original); S.pending = {}; S.cname = S.cnameOrig; $('#domain').value = S.cname;
          localStorage.removeItem('ff-draft:' + repoKey()); renderAll();
        });
      }
      if (a.act === 'logout') {
        localStorage.removeItem('ff-token'); sessionStorage.removeItem('ff-token');
        S.token = ''; location.reload();
      }
    });
    window.addEventListener('beforeunload', function (e) { if (S.data && isDirty()) { e.preventDefault(); e.returnValue = ''; } });

    wireLists(); wireImport(); wireAI();
  }

  function siteUrl() {
    if (S.demo) return '../';
    if (S.cnameOrig) return 'https://' + S.cnameOrig + '/';
    var p = S.repo.split('/');
    return p[1].toLowerCase() === p[0].toLowerCase() + '.github.io' ? 'https://' + p[1].toLowerCase() + '/' : 'https://' + p[0].toLowerCase() + '.github.io/' + p[1] + '/';
  }

  function download() {
    var blob = new Blob([JSON.stringify(S.data, null, 2) + '\n'], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'portfolio.json'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ---------- publish ----------
  function publish() {
    if (S.demo) { download(); toast('Downloaded portfolio.json. Connect a repo to publish for real.'); return; }
    if (!isDirty()) { toast('Nothing new to publish.'); return; }
    var btn = $('#btn-publish');
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Publishing';
    var done = function () { btn.disabled = false; btn.textContent = 'Publish'; };

    api('/repos/' + S.repo + '/contents/' + DATA_PATH + '?ref=' + S.branch).catch(function (e) { if (e.status === 404) return null; throw e; })
      .then(function (cur) {
        var curSha = cur ? cur.sha : null;
        if (curSha !== S.remoteSha) {
          return modal('<h2>Your portfolio changed on GitHub</h2><p class="muted">Someone (maybe you, on another device) saved a newer version since you opened the dashboard. Publishing will replace it with what you see here.</p>',
            [{ label: 'Cancel', value: false, cls: 'btn-ghost' }, { label: 'Publish anyway', value: true }]);
        }
        return true;
      })
      .then(function (go) { if (!go) throw { cancelled: true }; return commit(); })
      .then(function () {
        S.original = JSON.stringify(S.data); S.pending = {}; S.cnameOrig = S.cname;
        localStorage.removeItem('ff-draft:' + repoKey());
        changed(); renderAvatar();
        return api('/repos/' + S.repo + '/contents/' + DATA_PATH + '?ref=' + S.branch).then(function (f) { S.remoteSha = f.sha; }).catch(function () {});
      })
      .then(checkPages)
      .catch(function (e) {
        if (e && e.cancelled) return;
        var msg = e.status === 403 || e.status === 404 ? 'GitHub refused the save. Your key needs Contents set to Read and write on ' + S.repo + '.' : 'Publish failed: ' + e.message;
        toast(msg, true);
      })
      .then(done);
  }

  // One commit with every changed file, using the Git data API.
  function commit() {
    var base = '/repos/' + S.repo + '/git/';
    var files = [{ path: DATA_PATH, content: b64encode(JSON.stringify(S.data, null, 2) + '\n') }];
    Object.keys(S.pending).forEach(function (p) {
      // Only upload files still in use.
      var used = JSON.stringify(S.data).indexOf('"' + p + '"') > -1;
      if (used) files.push({ path: p, content: S.pending[p].b64 });
    });
    var deletes = [];
    if (S.cname !== S.cnameOrig) {
      if (S.cname) files.push({ path: 'CNAME', content: b64encode(S.cname + '\n') });
      else deletes.push('CNAME');
    }
    var headSha;
    return api(base + 'ref/heads/' + S.branch).then(function (ref) {
      headSha = ref.object.sha;
      return api(base + 'commits/' + headSha);
    }).then(function (c) {
      return Promise.all(files.map(function (f) {
        return api(base + 'blobs', { method: 'POST', body: { content: f.content, encoding: 'base64' } }).then(function (b) {
          return { path: f.path, mode: '100644', type: 'blob', sha: b.sha };
        });
      })).then(function (entries) {
        deletes.forEach(function (p) { entries.push({ path: p, mode: '100644', type: 'blob', sha: null }); });
        return api(base + 'trees', { method: 'POST', body: { base_tree: c.tree.sha, tree: entries } });
      });
    }).then(function (tree) {
      return api(base + 'commits', { method: 'POST', body: { message: 'Update portfolio from the Forkfolio dashboard', tree: tree.sha, parents: [headSha] } });
    }).then(function (nc) {
      return api(base + 'refs/heads/' + S.branch, { method: 'PATCH', body: { sha: nc.sha } });
    });
  }

  function checkPages() {
    var url = siteUrl();
    return api('/repos/' + S.repo + '/pages').then(function (p) {
      var live = (p && p.html_url) || url;
      return modal('<h2>Published 🎉</h2><p class="muted">Your changes are saved to GitHub. Your site updates in about a minute.</p><p><a href="' + esc(live) + '" target="_blank" rel="noopener">' + esc(live) + '</a></p>',
        [{ label: 'Done', value: true }]);
    }).catch(function (e) {
      if (e.status !== 404) { toast('Saved to GitHub. Your site updates in about a minute.'); return; }
      return modal('<h2>Saved. One more step</h2><p class="muted">Your changes are on GitHub, but your website isn\'t switched on yet.</p>',
        [{ label: 'Later', value: false, cls: 'btn-ghost' }, { label: 'Turn on my site', value: true }]).then(function (yes) {
        if (yes) return enablePages();
      });
    });
  }

  function enablePages() {
    var settings = 'https://github.com/' + S.repo + '/settings/pages';
    return api('/repos/' + S.repo + '/pages', { method: 'POST', body: { build_type: 'legacy', source: { branch: S.branch, path: '/' } } })
      .then(function () {
        return modal('<h2>Your site is switching on</h2><p class="muted">The first build takes a minute or two. Then it lives at:</p><p><a href="' + esc(siteUrl()) + '" target="_blank" rel="noopener">' + esc(siteUrl()) + '</a></p>', [{ label: 'Great', value: true }]);
      }).catch(function () {
        return modal('<h2>Turn it on in GitHub (2 clicks)</h2><p class="muted">Your key isn\'t allowed to change repo settings, which is safer anyway. Open <b>Settings → Pages</b>, set <b>Source</b> to <i>Deploy from a branch</i>, pick <b>' + esc(S.branch) + '</b> and <b>/ (root)</b>, then Save.</p><p><a href="' + esc(settings) + '" target="_blank" rel="noopener">Open Pages settings ↗</a></p>', [{ label: 'Done', value: true }]);
      });
  }

  // ---------- auto-fill: GitHub ----------
  function wireImport() {
    $('#gh-fetch').onclick = function () {
      var u = $('#gh-user').value.trim().replace(/^@/, '');
      if (!/^[a-z0-9-]+$/i.test(u)) { toast('Enter a GitHub username.', true); return; }
      var out = $('#gh-result'); out.innerHTML = '<p class="muted small">Fetching…</p>';
      Promise.all([
        api('/users/' + u),
        api('/users/' + u + '/repos?per_page=100&sort=pushed'),
        pinned(u)
      ]).then(function (r) { showRepos(u, r[0], r[1], r[2]); })
        .catch(function (e) { out.innerHTML = '<p class="err">' + esc(e.status === 404 ? 'No GitHub user called ' + u + '.' : e.message) + '</p>'; });
    };
    $('#jr-file').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      f.text().then(function (t) { importJsonResume(JSON.parse(t)); })
        .catch(function () { $('#jr-msg').textContent = 'That file isn\'t valid JSON Resume.'; });
      e.target.value = '';
    });
  }

  // Pinned repos need GraphQL, which needs a token. Quietly skip if it fails.
  function pinned(u) {
    if (!S.token) return Promise.resolve([]);
    return api('/graphql', { method: 'POST', body: { query: 'query($l:String!){user(login:$l){pinnedItems(first:6,types:REPOSITORY){nodes{... on Repository{nameWithOwner}}}}}', variables: { l: u } } })
      .then(function (r) { return ((((r || {}).data || {}).user || {}).pinnedItems || {}).nodes.map(function (n) { return n.nameWithOwner.toLowerCase(); }); })
      .catch(function () { return []; });
  }

  function showRepos(u, user, repos, pins) {
    var list = repos.filter(function (r) { return !r.fork && !r.archived && r.name.toLowerCase() !== (u + '.github.io').toLowerCase(); });
    list.sort(function (a, b) {
      var pa = pins.indexOf(a.full_name.toLowerCase()) > -1, pb = pins.indexOf(b.full_name.toLowerCase()) > -1;
      return (pb - pa) || (b.stargazers_count - a.stargazers_count);
    });
    var pre = function (r, i) { return pins.length ? pins.indexOf(r.full_name.toLowerCase()) > -1 : i < 6; };
    var html = '<div class="repo-list">' + list.map(function (r, i) {
      return '<label><input type="checkbox" value="' + i + '"' + (pre(r, i) ? ' checked' : '') + '><div><div class="rn">' + esc(r.name) +
        ' <span class="star-tag">★ ' + r.stargazers_count + (r.language ? ' · ' + esc(r.language) : '') + (pins.indexOf(r.full_name.toLowerCase()) > -1 ? ' · pinned' : '') + '</span></div>' +
        (r.description ? '<div class="rd">' + esc(r.description) + '</div>' : '') + '</div></label>';
    }).join('') + '</div>';
    if (!list.length) html = '<p class="muted small">No public repos to import.</p>';
    html += '<label class="check"><input type="checkbox" id="gh-profile" checked> Fill in my name, photo, bio and location where they\'re empty</label>' +
      '<label class="check"><input type="checkbox" id="gh-replace"> Replace my current projects (otherwise add to them)</label>' +
      '<button class="btn btn-sm" id="gh-apply">Import selected</button>';
    $('#gh-result').innerHTML = html;
    $('#gh-apply').onclick = function () {
      var picked = $$('#gh-result .repo-list input:checked').map(function (c) { return list[+c.value]; });
      var p = S.data.profile;
      if ($('#gh-profile').checked) {
        if (!p.name && user.name) p.name = user.name;
        if (!p.bio && user.bio) p.bio = user.bio;
        if (!p.location && user.location) p.location = user.location;
        if (!p.avatar && user.avatar_url) p.avatar = user.avatar_url;
        if (!p.email && user.email) p.email = user.email;
      }
      S.data.github.username = u;
      var hasGh = S.data.links.some(function (l) { return /github\.com/i.test(l.url); });
      if (!hasGh) S.data.links.unshift({ label: 'GitHub', url: user.html_url });
      if (user.blog && !S.data.links.some(function (l) { return l.url.indexOf(user.blog) > -1; })) {
        S.data.links.push({ label: 'Website', url: /^https?:/.test(user.blog) ? user.blog : 'https://' + user.blog });
      }
      var mapped = picked.map(function (r, i) {
        var tags = [r.language].concat(r.topics || []).filter(Boolean);
        tags = tags.filter(function (t, j) { return tags.indexOf(t) === j; }).slice(0, 4);
        return { name: r.name, description: r.description || '', url: r.html_url, demo: r.homepage || '', image: '', tags: tags,
          stars: r.stargazers_count, language: r.language || '', featured: i === 0 && r.stargazers_count > 0 };
      });
      if ($('#gh-replace').checked) S.data.projects = mapped;
      else {
        var have = S.data.projects.map(function (x) { return (x.url || '').toLowerCase(); });
        S.data.projects = S.data.projects.concat(mapped.filter(function (m) { return have.indexOf(m.url.toLowerCase()) < 0; }));
      }
      renderAll();
      toast('Imported ' + mapped.length + ' project' + (mapped.length === 1 ? '' : 's') + ' from GitHub.');
    };
  }

  // ---------- auto-fill: JSON Resume (jsonresume.org schema) ----------
  function importJsonResume(r) {
    var b = r.basics || {}, p = S.data.profile, n = 0;
    function fill(k, v) { if (v && !p[k]) { p[k] = v; n++; } }
    fill('name', b.name); fill('title', b.label); fill('email', b.email); fill('bio', b.summary); fill('avatar', b.image);
    if (b.location) fill('location', [b.location.city, b.location.region || b.location.countryCode].filter(Boolean).join(', '));
    (b.profiles || []).forEach(function (pr) {
      if (pr.url && !S.data.links.some(function (l) { return l.url === pr.url; })) { S.data.links.push({ label: pr.network || 'Profile', url: pr.url }); n++; }
    });
    if ((r.work || []).length) {
      S.data.experience = r.work.map(function (w) {
        return { role: w.position || '', company: w.name || w.company || '', start: (w.startDate || '').slice(0, 4), end: w.endDate ? w.endDate.slice(0, 4) : 'Present',
          summary: w.summary || (w.highlights || []).join(' ') };
      }); n += r.work.length;
    }
    if ((r.skills || []).length) {
      var sk = [];
      r.skills.forEach(function (s) { if (s.name) sk.push(s.name); (s.keywords || []).forEach(function (k) { sk.push(k); }); });
      S.data.skills = sk.filter(function (s, i) { return sk.indexOf(s) === i; }).slice(0, 30); n++;
    }
    (r.projects || []).forEach(function (pr) {
      S.data.projects.push({ name: pr.name || '', description: pr.description || '', url: pr.url || '', demo: '', image: '', tags: (pr.keywords || []).slice(0, 4), stars: 0, language: '', featured: false }); n++;
    });
    renderAll();
    $('#jr-msg').textContent = 'Imported ' + n + ' item' + (n === 1 ? '' : 's') + '. Check the Profile and Experience tabs.';
  }

  // ---------- AI help (user's own Anthropic key) ----------
  function wireAI() {
    var key = $('#ai-key'), model = $('#ai-model');
    key.value = localStorage.getItem('ff-ai-key') || '';
    model.value = localStorage.getItem('ff-ai-model') || 'claude-opus-5-5';
    key.addEventListener('input', function () { localStorage.setItem('ff-ai-key', key.value.trim()); });
    model.addEventListener('change', function () { localStorage.setItem('ff-ai-model', model.value); });
    $('#ai-bio').onclick = function () { aiRun(this, 'bio'); };
    $('#ai-headline').onclick = function () { aiRun(this, 'headline'); };
    $('#ai-blurbs').onclick = function () { aiRun(this, 'blurbs'); };
  }

  function claude(content) {
    var key = ($('#ai-key').value || '').trim(), model = $('#ai-model').value;
    if (!key) return Promise.reject(new Error('Add your Anthropic API key first.'));
    var headers = {
      'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true'
    };
    var body = { model: model, max_tokens: 4000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: content }] };
    if (model !== 'claude-haiku-5-5') { headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; body.fallbacks = 'default'; }
    return fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
      .then(function (res) {
        if (!res.ok) {
          var m = (res.j && res.j.error && res.j.error.message) || ('Anthropic said ' + res.status);
          if (res.status === 401) m = 'Anthropic didn\'t accept that API key.';
          throw new Error(m);
        }
        if (res.j.stop_reason === 'refusal') throw new Error('The AI declined this request. Try rewording your notes.');
        return (res.j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
      });
  }

  function profileContext() {
    var d = S.data, p = d.profile;
    return [
      'Name: ' + p.name, 'Current headline: ' + p.title, 'Location: ' + p.location, 'Current bio: ' + p.bio,
      'Skills: ' + (d.skills || []).join(', '),
      'Experience:\n' + (d.experience || []).map(function (e) { return '- ' + e.role + ' at ' + e.company + ' (' + e.start + '–' + e.end + '): ' + e.summary; }).join('\n'),
      'Projects:\n' + (d.projects || []).map(function (x) { return '- ' + x.name + ': ' + x.description + ' [' + (x.tags || []).join(', ') + ']'; }).join('\n'),
      $('#ai-resume').value.trim() ? 'Resume text:\n' + $('#ai-resume').value.trim() : '',
      $('#ai-notes').value.trim() ? 'Notes from the person:\n' + $('#ai-notes').value.trim() : ''
    ].filter(Boolean).join('\n\n');
  }

  // The attached resume PDF, if any, so Claude can read it directly.
  function resumePdf() {
    var r = S.data.profile.resume;
    if (r && S.pending[r] && S.pending[r].pdf) return Promise.resolve(S.pending[r].b64);
    if (r && /\.pdf$/i.test(r) && !/^https?:/i.test(r) && !S.demo) {
      return api('/repos/' + S.repo + '/contents/' + r + '?ref=' + S.branch).then(function (f) { return f.content.replace(/\s/g, ''); }).catch(function () { return null; });
    }
    return Promise.resolve(null);
  }

  function aiRun(btn, kind) {
    var out = $('#ai-out'), label = btn.textContent;
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Writing';
    var job;
    if (kind === 'bio' || kind === 'headline') {
      job = resumePdf().then(function (pdf) {
        var ask = kind === 'bio'
          ? 'Write a portfolio "about me" for this person: 2 to 3 sentences, first person, warm and specific, no buzzwords, no emoji. Use only facts given here. Reply with the bio text only.'
          : 'Suggest 3 short portfolio headlines (max 6 words each) for this person, based only on the facts given. Reply with exactly 3 lines, one headline per line, no numbering or quotes.';
        var content = [];
        if (pdf) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf } });
        content.push({ type: 'text', text: ask + '\n\n' + profileContext() });
        return claude(content);
      }).then(function (text) {
        if (kind === 'bio') {
          out.innerHTML = '<div class="suggest"><div class="k">Suggested bio</div><p></p><button class="btn btn-sm">Use this</button></div>';
          $('p', out).textContent = text;
          $('button', out).onclick = function () { S.data.profile.bio = text; renderAll(); toast('Bio updated.'); };
        } else {
          var lines = text.split('\n').map(function (l) { return l.replace(/^[-*\d.\s"]+|"$/g, '').trim(); }).filter(Boolean).slice(0, 3);
          out.innerHTML = '<div class="suggest"><div class="k">Pick a headline</div>' + lines.map(function (l, i) {
            return '<p><button class="btn btn-ghost btn-sm" data-h="' + i + '">' + esc(l) + '</button></p>';
          }).join('') + '</div>';
          $$('[data-h]', out).forEach(function (b) { b.onclick = function () { S.data.profile.title = lines[+b.dataset.h]; renderAll(); toast('Headline updated.'); }; });
        }
      });
    } else {
      var projects = S.data.projects;
      if (!projects.length) { job = Promise.reject(new Error('Add some projects first, or import them from GitHub.')); }
      else job = Promise.all(projects.map(function (p) {
        var m = /github\.com\/([^/]+\/[^/#?]+)/i.exec(p.url || '');
        if (!m) return Promise.resolve('');
        return api('/repos/' + m[1].replace(/\.git$/, '') + '/readme', { accept: 'application/vnd.github.raw+json' }).catch(function () { return ''; });
      })).then(function (readmes) {
        var list = projects.map(function (p, i) {
          return '<project index="' + i + '" name="' + p.name + '">\nCurrent description: ' + (p.description || '(none)') + '\nREADME:\n' + (readmes[i] || '(no README)').slice(0, 8000) + '\n</project>';
        }).join('\n\n');
        return claude([{ type: 'text', text: 'For each project below, write a one-sentence portfolio blurb (max 22 words) that says what it does and why it is interesting. Plain language, no emoji, no hype words. Reply with only a JSON array like [{"index":0,"blurb":"..."}].\n\n' + list }]);
      }).then(function (text) {
        var arr;
        try { arr = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch (e) { throw new Error('The AI reply wasn\'t in the expected format. Try again.'); }
        arr = arr.filter(function (x) { return projects[x.index] && x.blurb; });
        out.innerHTML = '<div class="suggest"><div class="k">Suggested blurbs</div>' + arr.map(function (x, i) {
          return '<p><b>' + esc(projects[x.index].name) + '</b><br><span data-b="' + i + '"></span><br><button class="link small" data-u="' + i + '">Use this</button></p>';
        }).join('') + '<button class="btn btn-sm" id="ai-all">Use all</button></div>';
        arr.forEach(function (x, i) { $('[data-b="' + i + '"]', out).textContent = x.blurb; });
        $$('[data-u]', out).forEach(function (b) { b.onclick = function () { var x = arr[+b.dataset.u]; projects[x.index].description = x.blurb; renderAll(); b.textContent = 'Used ✓'; }; });
        $('#ai-all').onclick = function () { arr.forEach(function (x) { projects[x.index].description = x.blurb; }); renderAll(); toast('All blurbs updated.'); };
      });
    }
    job.catch(function (e) { out.innerHTML = '<p class="err"></p>'; $('.err', out).textContent = e.message; })
      .then(function () { btn.disabled = false; btn.textContent = label; });
  }

  // ---------- boot ----------
  wire();
  var token = localStorage.getItem('ff-token') || sessionStorage.getItem('ff-token');
  var repo = guessRepo();
  if (/[?&]demo=1/.test(location.search)) startDemo();
  else if (token && repo) {
    S.token = token; S.repo = repo;
    load().catch(function (e) { S.token = ''; showConnect(e.status === 401 ? 'Your saved key expired or was deleted. Make a new one.' : e.message); });
  } else showConnect();
})();
