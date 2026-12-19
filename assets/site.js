/* Forkfolio site renderer. No build step, no dependencies.
 * Reads data/portfolio.json and renders the page. The dashboard reuses
 * this file for its live preview by posting draft data into the iframe. */
(function () {
  'use strict';

  var THEMES = ['minimal', 'midnight', 'aurora', 'glass', 'paper', 'terminal'];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Only allow safe link targets: http(s), mailto, or paths inside the site.
  function safeUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^(https?:|mailto:)/i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return ''; // javascript:, data:, etc.
    return u.replace(/^\/+/, '');
  }

  // Images may also be inline previews (data:image/...) while editing.
  function safeImg(u) {
    u = String(u || '').trim();
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(u)) return u;
    return safeUrl(u);
  }

  var ICONS = {
    github: '<path d="M12 .5a11.5 11.5 0 0 0-3.64 22.42c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/>',
    linkedin: '<path d="M20.45 20.45h-3.56v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z"/>',
    x: '<path d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.4l-5.8-7.58-6.63 7.58H.49l8.6-9.83L0 1.15h7.59l5.24 6.93 6.07-6.93Zm-1.29 19.5h2.04L6.48 3.24H4.3l13.31 17.41Z"/>',
    mail: '<path d="M2 4h20a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 2v.4l10 6.25L22 6.4V6H2Zm20 2.75-9.47 5.92a1 1 0 0 1-1.06 0L2 8.75V18h20V8.75Z"/>',
    link: '<path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.4-3.4a1 1 0 1 1 1.4 1.4L12 13.4a1 1 0 0 1-1.4 0Zm-2.12 4.95a3.5 3.5 0 0 1-4.95-4.95l2.83-2.83a1 1 0 0 1 1.41 1.42l-2.83 2.82a1.5 1.5 0 0 0 2.12 2.12l2.83-2.82a1 1 0 0 1 1.41 1.41l-2.82 2.83Zm7.07-7.07a1 1 0 0 1-1.41-1.42l2.83-2.82a1.5 1.5 0 0 0-2.12-2.12l-2.83 2.82a1 1 0 0 1-1.41-1.41l2.82-2.83a3.5 3.5 0 0 1 4.95 4.95l-2.83 2.83Z"/>',
    star: '<path d="M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.53L12 17.5l-5.87 3.07 1.12-6.53L2.5 9.41l6.56-.95L12 2.5Z"/>',
    file: '<path d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm7 1.5V9h5.5L13 3.5ZM8 13h8v2H8v-2Zm0 4h8v2H8v-2Z"/>'
  };

  function icon(name) {
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">' + (ICONS[name] || ICONS.link) + '</svg>';
  }

  function linkIcon(url, label) {
    var s = (url + ' ' + label).toLowerCase();
    if (s.indexOf('github') > -1) return 'github';
    if (s.indexOf('linkedin') > -1) return 'linkedin';
    if (/twitter|x\.com|\bx\b/.test(s)) return 'x';
    if (s.indexOf('mailto:') > -1) return 'mail';
    return 'link';
  }

  function initials(name) {
    return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
      .map(function (w) { return w[0].toUpperCase(); }).join('') || '?';
  }

  function renderHero(d) {
    var p = d.profile || {};
    var avatar = safeImg(p.avatar);
    var links = (d.links || []).filter(function (l) { return safeUrl(l.url); });
    var h = '<header class="hero" id="top"><div class="wrap hero-in">';
    h += '<div class="avatar-ring">' + (avatar
      ? '<img class="avatar" src="' + esc(avatar) + '" alt="' + esc(p.name) + '">'
      : '<div class="avatar avatar-txt" aria-hidden="true">' + esc(initials(p.name)) + '</div>') + '</div>';
    h += '<div class="hero-txt">';
    if (p.available) h += '<span class="badge"><span class="dot"></span>Open to work</span>';
    h += '<h1>' + esc(p.name || 'Your name') + '</h1>';
    if (p.title || p.location) {
      h += '<p class="sub">' + esc(p.title) + (p.title && p.location ? ' <span class="sep">·</span> ' : '') + esc(p.location) + '</p>';
    }
    if (p.bio) h += '<p class="bio">' + esc(p.bio) + '</p>';
    h += '<div class="links">';
    links.forEach(function (l) {
      h += '<a class="btn btn-ghost" href="' + esc(safeUrl(l.url)) + '" target="_blank" rel="noopener">' +
        icon(linkIcon(l.url, l.label)) + '<span>' + esc(l.label || l.url) + '</span></a>';
    });
    if (safeUrl(p.resume)) h += '<a class="btn btn-ghost" href="' + esc(safeUrl(p.resume)) + '" target="_blank" rel="noopener">' + icon('file') + '<span>Resume</span></a>';
    if (p.email) h += '<a class="btn" href="mailto:' + esc(p.email) + '">' + icon('mail') + '<span>Email me</span></a>';
    h += '</div></div></div></header>';
    return h;
  }

  function renderProjects(d) {
    var list = (d.projects || []).slice();
    if (!list.length) return '';
    list.sort(function (a, b) { return (b.featured ? 1 : 0) - (a.featured ? 1 : 0); });
    var h = '<section id="projects"><div class="wrap"><h2 class="reveal">Projects</h2><div class="grid">';
    list.forEach(function (pr, i) {
      var url = safeUrl(pr.url), demo = safeUrl(pr.demo), img = safeImg(pr.image);
      h += '<article class="card reveal' + (pr.featured ? ' featured' : '') + '" style="--d:' + (Math.min(i, 8) * 0.07).toFixed(2) + 's" data-repo="' + esc(pr.url || '') + '">';
      if (img) h += '<img class="card-img" src="' + esc(img) + '" alt="" loading="lazy">';
      h += '<div class="card-body"><div class="card-top"><h3>' + esc(pr.name) + '</h3>';
      if (pr.stars) h += '<span class="stars" title="GitHub stars">' + icon('star') + '<span class="star-n">' + esc(pr.stars) + '</span></span>';
      h += '</div>';
      if (pr.featured) h += '<span class="pill">Featured</span>';
      if (pr.description) h += '<p>' + esc(pr.description) + '</p>';
      var tags = (pr.tags || []).filter(Boolean);
      if (tags.length) h += '<ul class="tags">' + tags.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
      h += '<div class="card-links">';
      if (url) h += '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + icon(linkIcon(url, '')) + 'Code</a>';
      if (demo) h += '<a href="' + esc(demo) + '" target="_blank" rel="noopener">' + icon('link') + 'Live</a>';
      h += '</div></div></article>';
    });
    return h + '</div></div></section>';
  }

  function renderExperience(d) {
    var list = d.experience || [];
    if (!list.length) return '';
    var h = '<section id="experience"><div class="wrap"><h2 class="reveal">Experience</h2><ol class="timeline">';
    list.forEach(function (e, i) {
      h += '<li class="reveal" style="--d:' + (Math.min(i, 6) * 0.08).toFixed(2) + 's"><div class="when">' + esc(e.start) + (e.end ? ' – ' + esc(e.end) : '') + '</div>' +
        '<div class="what"><h3>' + esc(e.role) + (e.company ? ' <span class="at">at ' + esc(e.company) + '</span>' : '') + '</h3>' +
        (e.summary ? '<p>' + esc(e.summary) + '</p>' : '') + '</div></li>';
    });
    return h + '</ol></div></section>';
  }

  function renderSkills(d) {
    var list = (d.skills || []).filter(Boolean);
    if (!list.length) return '';
    return '<section id="skills"><div class="wrap"><h2 class="reveal">Skills</h2><ul class="chips reveal">' +
      list.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div></section>';
  }

  function renderContact(d) {
    var p = d.profile || {}, endpoint = safeUrl((d.contact || {}).formEndpoint);
    if (!endpoint && !p.email) return '';
    var h = '<section id="contact"><div class="wrap narrow reveal"><h2>Get in touch</h2>';
    if (endpoint && /^https:/i.test(endpoint)) {
      h += '<form class="contact" data-endpoint="' + esc(endpoint) + '">' +
        '<label>Name<input name="name" required autocomplete="name"></label>' +
        '<label>Email<input name="email" type="email" required autocomplete="email"></label>' +
        '<label>Message<textarea name="message" rows="5" required></textarea></label>' +
        '<button class="btn" type="submit">Send message</button><p class="form-msg" role="status"></p></form>';
    } else {
      h += '<p class="lead">The fastest way to reach me is by email.</p><a class="btn" href="mailto:' + esc(p.email) + '">' + icon('mail') + '<span>' + esc(p.email) + '</span></a>';
    }
    return h + '</div></section>';
  }

  function renderNav(d) {
    var s = d.sections || {}, items = [];
    if (s.projects !== false && (d.projects || []).length) items.push(['projects', 'Projects']);
    if (s.experience !== false && (d.experience || []).length) items.push(['experience', 'Experience']);
    if (s.skills !== false && (d.skills || []).length) items.push(['skills', 'Skills']);
    if (s.contact !== false) items.push(['contact', 'Contact']);
    var name = (d.profile || {}).name || '';
    return '<nav class="nav"><div class="wrap nav-in"><a class="brand" href="#top">' + esc(initials(name)) + '</a><div class="nav-links">' +
      items.map(function (it) { return '<a href="#' + it[0] + '">' + it[1] + '</a>'; }).join('') + '</div></div></nav>';
  }

  function render(d, root) {
    d = d || {};
    var s = d.sections || {};
    var theme = THEMES.indexOf(d.theme) > -1 ? d.theme : 'minimal';
    document.documentElement.setAttribute('data-theme', theme);
    if (/^#[0-9a-f]{3,8}$/i.test(d.accent || '')) document.documentElement.style.setProperty('--accent', d.accent);
    else document.documentElement.style.removeProperty('--accent');

    var p = d.profile || {}, seo = d.seo || {};
    document.title = seo.title || (p.name ? p.name + (p.title ? ' · ' + p.title : '') : 'Portfolio');
    var md = document.querySelector('meta[name="description"]');
    if (md) md.setAttribute('content', seo.description || p.bio || '');

    var motion = d.motion !== false;
    document.documentElement.classList.toggle('motion', motion);
    var blobs = theme === 'glass' || theme === 'aurora' ? '<div class="bg-blobs" aria-hidden="true"><i></i><i></i><i></i></div>' : '';
    var html = blobs + renderNav(d) + renderHero(d) + '<main>';
    if (s.projects !== false) html += renderProjects(d);
    if (s.experience !== false) html += renderExperience(d);
    if (s.skills !== false) html += renderSkills(d);
    if (s.contact !== false) html += renderContact(d);
    html += '</main><footer><div class="wrap">© ' + new Date().getFullYear() + ' ' + esc(p.name) +
      ' · Built with <a href="https://github.com/GordeLabs/forkfolio" target="_blank" rel="noopener">Forkfolio</a></div></footer>';
    root.innerHTML = html;
    wireContact(root);
    reveal(root);
  }

  // Fade sections in as they scroll into view. Once the page has "settled"
  // (e.g. live preview re-renders while typing), show everything at once.
  var io = null;
  function reveal(root) {
    var els = root.querySelectorAll('.reveal');
    var settled = document.documentElement.classList.contains('settled');
    if (io) io.disconnect();
    if (settled || !('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('in'); });
      return;
    }
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    els.forEach(function (el) { io.observe(el); });
  }

  // Pointer glow and a gentle 3D tilt on project cards (mouse/trackpad only).
  function wireTilt(root) {
    if (!window.matchMedia || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    root.addEventListener('pointermove', function (ev) {
      var card = ev.target.closest && ev.target.closest('.card');
      if (!card) return;
      var r = card.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
      card.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
      card.style.setProperty('--my', (y * 100).toFixed(1) + '%');
      if (document.documentElement.classList.contains('motion') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        card.style.transform = 'perspective(900px) rotateX(' + ((0.5 - y) * 6).toFixed(2) + 'deg) rotateY(' + ((x - 0.5) * 8).toFixed(2) + 'deg) translateY(-3px)';
      }
    });
    root.addEventListener('pointerout', function (ev) {
      var card = ev.target.closest && ev.target.closest('.card');
      if (card && !card.contains(ev.relatedTarget)) card.style.transform = '';
    });
  }

  function wireContact(root) {
    var f = root.querySelector('form.contact');
    if (!f) return;
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = f.querySelector('.form-msg'), btn = f.querySelector('button');
      var body = {};
      new FormData(f).forEach(function (v, k) { body[k] = v; });
      btn.disabled = true; msg.textContent = 'Sending…';
      fetch(f.getAttribute('data-endpoint'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body)
      }).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        f.reset(); msg.textContent = 'Thanks! Your message was sent.';
      }).catch(function () {
        msg.textContent = 'Sorry, that didn\'t go through. Please try email instead.';
      }).then(function () { btn.disabled = false; });
    });
  }

  // Refresh star counts from GitHub in the visitor's browser (cached per session).
  function liveStars(d, root) {
    var gh = d.github || {};
    if (!gh.liveStats || !gh.username || !/^[a-z0-9-]+$/i.test(gh.username)) return;
    var key = 'ff-stars-' + gh.username;
    function apply(map) {
      root.querySelectorAll('.card[data-repo]').forEach(function (card) {
        var m = /github\.com\/([^/]+\/[^/#?]+)/i.exec(card.getAttribute('data-repo') || '');
        var n = m && map[m[1].toLowerCase()];
        var el = card.querySelector('.star-n');
        if (n != null && el) el.textContent = n;
      });
    }
    try {
      var cached = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (cached) return apply(cached);
    } catch (e) {}
    fetch('https://api.github.com/users/' + gh.username + '/repos?per_page=100&sort=updated')
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (repos) {
        var map = {};
        (repos || []).forEach(function (r) { map[r.full_name.toLowerCase()] = r.stargazers_count; });
        try { sessionStorage.setItem(key, JSON.stringify(map)); } catch (e) {}
        apply(map);
      }).catch(function () {});
  }

  function goatcounter(d) {
    var code = ((d.analytics || {}).goatcounter || '').trim();
    if (!/^[a-z0-9-]+$/i.test(code) || document.querySelector('script[data-goatcounter]')) return;
    var s = document.createElement('script');
    s.async = true; s.src = 'https://gc.zgo.at/count.js';
    s.setAttribute('data-goatcounter', 'https://' + code + '.goatcounter.com/count');
    document.body.appendChild(s);
  }

  window.Forkfolio = { render: render, safeUrl: safeUrl, esc: esc, THEMES: THEMES };

  var root = document.getElementById('app');
  if (!root) return;
  var preview = /[?&]preview=1/.test(location.search);
  wireTilt(root);

  if (preview) {
    // Live preview inside the dashboard: wait for draft data from the parent window.
    window.addEventListener('message', function (ev) {
      if (ev.origin !== location.origin) return;
      var m = ev.data || {};
      if (m.type === 'forkfolio:data') {
        var y = window.scrollY;
        if (root.dataset.rendered) document.documentElement.classList.add('settled');
        render(m.data, root);
        root.dataset.rendered = '1';
        window.scrollTo(0, y);
      }
    });
    if (window.parent !== window) window.parent.postMessage({ type: 'forkfolio:ready' }, location.origin);
    return;
  }

  fetch('data/portfolio.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) { render(d, root); liveStars(d, root); goatcounter(d); })
    .catch(function () {
      root.innerHTML = '<div class="wrap" style="padding:4rem 1rem"><h1>Almost there</h1><p>data/portfolio.json could not be loaded. Open <a href="admin/">the dashboard</a> to set up your portfolio.</p></div>';
    });
})();
