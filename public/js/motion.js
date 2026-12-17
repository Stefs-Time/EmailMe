// Axiom motion: reveal, parallax, and the construct / destroy / explode flows.
// Progressive enhancement only: every page reads and works without this file, and when a device asks for less
// motion every flow jumps straight to its end state. No inline styles or scripts are involved; positions are set
// through the CSS object model, which the app's content security policy allows.
//
//   Markup                                   What it does
//   data-ax-reveal="up|down|left|right|zoom|fade"   fades and moves in when scrolled into view
//   data-ax-stagger                          on a parent: its reveal children arrive one after another
//   data-ax-count="1284"                     counts up to the number when scrolled into view
//   data-ax-parallax="0.2"                   drifts against the scroll (negative = slower than the page)
//   data-ax-scene + data-ax-depth="24"       layers that shift with the pointer, by depth in pixels
//   data-ax-progress="pin|view"              sets --ax-p (0 to 1) from the scroll position, for CSS to use
//   data-ax-tilt                             leans towards the pointer
//   data-ax-construct="tiles|materialise|boot|chars|decode|wire|expand"   builds itself when scrolled into view
//   data-ax-do="construct|destroy|explode|burst|toggle|replay|cycle" data-ax-target="#id" data-ax-type="…"   buttons
//
//   Script:  Axiom.construct(el, type)  Axiom.destroy(el, type)  Axiom.explode(el)  Axiom.burst(x, y)
//            Each returns a promise that settles when the flow has finished.
(function () {
  'use strict';

  const root = document.documentElement;
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mq.matches;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  const $$ = (sel, scope) => Array.from((scope || document).querySelectorAll(sel));
  const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
  const EASE = 'cubic-bezier(.2, .7, .2, 1)';
  const EASE_IN = 'cubic-bezier(.6, 0, .9, .4)';
  const done = (anims) => Promise.all(anims.map((a) => a.finished.catch(() => {})));
  const canAnimate = typeof Element.prototype.animate === 'function';

  /* ---------------------------------------------------------------- Reveal, stagger, count-up */

  function initReveal() {
    $$('[data-ax-stagger]').forEach((parent) => {
      Array.from(parent.children).forEach((child, i) => child.style.setProperty('--ax-i', i));
    });
    const targets = $$('[data-ax-reveal], [data-ax-count], [data-ax-construct]');
    if (!('IntersectionObserver' in window)) { targets.forEach(enter); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        io.unobserve(entry.target);
        enter(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    targets.forEach((el) => io.observe(el));
  }

  function enter(el) {
    el.classList.add('is-in');
    if (el.hasAttribute('data-ax-count')) countUp(el);
    if (el.hasAttribute('data-ax-construct')) construct(el, el.getAttribute('data-ax-construct'));
    el.dispatchEvent(new CustomEvent('ax:in', { bubbles: true }));
  }

  // South African number style: a space between thousands, a full stop for decimals.
  function formatNumber(n, decimals) {
    const parts = n.toFixed(decimals).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return parts.join('.');
  }

  function countUp(el) {
    const end = Number(el.getAttribute('data-ax-count'));
    const decimals = Number(el.getAttribute('data-ax-decimals') || 0);
    if (!Number.isFinite(end)) return;
    if (reduced()) { el.textContent = formatNumber(end, decimals); return; }
    const start = performance.now();
    const duration = 1100;
    (function tick(now) {
      const t = clamp((now - start) / duration, 0, 1);
      el.textContent = formatNumber(end * (1 - Math.pow(1 - t, 3)), decimals);
      if (t < 1) requestAnimationFrame(tick);
    })(start);
  }

  /* ---------------------------------------------------------------- Parallax, scroll progress, pointer depth */

  let parallaxItems = [];
  let progressItems = [];
  let ticking = false;

  function measureParallax() {
    parallaxItems = $$('[data-ax-parallax]').map((el) => {
      el.style.setProperty('--ax-py', 0);
      const rect = el.getBoundingClientRect();
      return { el, speed: Number(el.getAttribute('data-ax-parallax')) || 0, centre: rect.top + window.scrollY + rect.height / 2 };
    });
    progressItems = $$('[data-ax-progress]');
  }

  function updateScroll() {
    ticking = false;
    const vh = window.innerHeight;
    const mid = window.scrollY + vh / 2;
    if (!reduced()) {
      parallaxItems.forEach((item) => {
        const offset = item.centre - mid;
        if (Math.abs(offset) > vh * 1.5) return; // far off screen: leave it
        item.el.style.setProperty('--ax-py', (offset * -item.speed).toFixed(1));
      });
    }
    progressItems.forEach((el) => {
      const rect = el.getBoundingClientRect();
      const p = el.getAttribute('data-ax-progress') === 'pin'
        ? -rect.top / Math.max(1, rect.height - vh)
        : (vh - rect.top) / (vh + rect.height);
      el.style.setProperty('--ax-p', clamp(p, 0, 1).toFixed(4));
    });
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(updateScroll);
  }

  function initScroll() {
    measureParallax();
    if (!parallaxItems.length && !progressItems.length) return;
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', () => { measureParallax(); onScroll(); });
    window.addEventListener('load', () => { measureParallax(); onScroll(); });
    updateScroll();
  }

  function initPointer() {
    $$('[data-ax-scene]').forEach((scene) => {
      const layers = $$('[data-ax-depth]', scene);
      scene.addEventListener('pointermove', (event) => {
        if (reduced() || event.pointerType === 'touch') return;
        const rect = scene.getBoundingClientRect();
        const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
        const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
        layers.forEach((layer) => {
          const depth = Number(layer.getAttribute('data-ax-depth')) || 0;
          layer.style.setProperty('--ax-dx', (-nx * depth).toFixed(1));
          layer.style.setProperty('--ax-dy', (-ny * depth).toFixed(1));
        });
      });
      scene.addEventListener('pointerleave', () => {
        layers.forEach((layer) => { layer.style.setProperty('--ax-dx', 0); layer.style.setProperty('--ax-dy', 0); });
      });
    });

    $$('[data-ax-tilt]').forEach((el) => {
      const max = Number(el.getAttribute('data-ax-tilt')) || 8;
      el.addEventListener('pointermove', (event) => {
        if (reduced() || event.pointerType === 'touch') return;
        const rect = el.getBoundingClientRect();
        const x = (event.clientX - rect.left) / rect.width;
        const y = (event.clientY - rect.top) / rect.height;
        el.style.setProperty('--ax-rx', ((x - 0.5) * 2 * max).toFixed(2));
        el.style.setProperty('--ax-ry', ((0.5 - y) * 2 * max).toFixed(2));
        el.style.setProperty('--ax-mx', (x * 100).toFixed(1) + '%');
        el.style.setProperty('--ax-my', (y * 100).toFixed(1) + '%');
      });
      el.addEventListener('pointerleave', () => { el.style.setProperty('--ax-rx', 0); el.style.setProperty('--ax-ry', 0); });
    });

    // Spotlight cards: one listener for the whole page.
    document.addEventListener('pointermove', (event) => {
      const card = event.target.closest && event.target.closest('.ax-card-spot');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--ax-mx', (event.clientX - rect.left).toFixed(0) + 'px');
      card.style.setProperty('--ax-my', (event.clientY - rect.top).toFixed(0) + 'px');
    }, { passive: true });
  }

  /* ---------------------------------------------------------------- Shared pieces: shards, particles, shockwave */

  // Cuts a copy of the element into triangular shards that sit exactly over it. The element itself is hidden while
  // the shards move, and keeps its place in the page so nothing around it jumps.
  function makeShards(el, options) {
    const rect = el.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const cols = options.cols || clamp(Math.round(w / 90), 3, 7);
    const rows = options.rows || clamp(Math.round(h / 90), 2, 5);
    const layer = document.createElement('div');
    layer.className = 'ax-fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.left = (rect.left + window.scrollX) + 'px';
    layer.style.top = (rect.top + window.scrollY) + 'px';
    layer.style.width = w + 'px';
    layer.style.height = h + 'px';

    const points = [];
    for (let y = 0; y <= rows; y++) {
      points.push([]);
      for (let x = 0; x <= cols; x++) {
        const edgeX = x === 0 || x === cols;
        const edgeY = y === 0 || y === rows;
        points[y].push([
          (x / cols) * w + (edgeX ? 0 : rand(-0.3, 0.3) * (w / cols)),
          (y / rows) * h + (edgeY ? 0 : rand(-0.3, 0.3) * (h / rows)),
        ]);
      }
    }

    const template = el.cloneNode(true);
    template.removeAttribute('id');
    template.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    ['data-ax-construct', 'data-ax-reveal', 'data-ax-parallax', 'data-ax-tilt', 'data-ax-gone'].forEach((a) => template.removeAttribute(a));
    template.classList.add('ax-shard-copy');
    template.style.width = w + 'px';
    template.style.height = h + 'px';
    template.style.visibility = 'visible';

    const shards = [];
    const add = (a, b, c) => {
      const shard = document.createElement('div');
      shard.className = 'ax-shard';
      shard.style.clipPath = 'polygon(' + [a, b, c].map((p) => p[0].toFixed(1) + 'px ' + p[1].toFixed(1) + 'px').join(',') + ')';
      const cx = (a[0] + b[0] + c[0]) / 3;
      const cy = (a[1] + b[1] + c[1]) / 3;
      shard.style.transformOrigin = cx.toFixed(1) + 'px ' + cy.toFixed(1) + 'px';
      shard.appendChild(template.cloneNode(true));
      layer.appendChild(shard);
      shards.push({ node: shard, cx, cy });
    };
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const tl = points[y][x], tr = points[y][x + 1], bl = points[y + 1][x], br = points[y + 1][x + 1];
        if ((x + y) % 2) { add(tl, tr, bl); add(tr, br, bl); } else { add(tl, tr, br); add(tl, br, bl); }
      }
    }
    document.body.appendChild(layer);
    return { layer, shards, rect, w, h };
  }

  let canvas = null;
  let ctx = null;
  let particles = [];
  let looping = false;

  function ensureCanvas() {
    if (canvas) return;
    canvas = document.createElement('canvas');
    canvas.className = 'ax-fx-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
    const size = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * ratio;
      canvas.height = window.innerHeight * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    size();
    window.addEventListener('resize', size);
  }

  function loop() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.globalCompositeOperation = 'lighter';
    particles = particles.filter((p) => p.life < p.ttl);
    particles.forEach((p) => {
      p.life += 1;
      if (p.life < 0) return; // still waiting for its turn
      if (p.to) { // homing particle (materialise): eases towards its place
        p.x += (p.to[0] - p.x) * 0.14;
        p.y += (p.to[1] - p.y) * 0.14;
      } else {
        p.vx *= p.drag; p.vy = p.vy * p.drag + p.gravity;
        p.x += p.vx; p.y += p.vy;
      }
      const fade = 1 - p.life / p.ttl;
      ctx.globalAlpha = clamp(fade * 1.4, 0, 1);
      ctx.fillStyle = ctx.strokeStyle = p.colour;
      if (p.line) {
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 2.2, p.y - p.vy * 2.2);
        ctx.stroke();
      } else {
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
    });
    ctx.globalAlpha = 1;
    if (particles.length) requestAnimationFrame(loop);
    else { looping = false; ctx.clearRect(0, 0, window.innerWidth, window.innerHeight); }
  }

  function emit(list) {
    if (!list.length) return;
    ensureCanvas();
    particles = particles.concat(list);
    if (!looping) { looping = true; requestAnimationFrame(loop); }
  }

  const palette = () => [css('--ax-blue') || '#00AEEF', css('--ax-cyan') || '#00E5FF', css('--ax-silver') || '#C0C6D4', '#FFFFFF'];

  /** A burst of sparks from a point on screen (viewport coordinates). For a win worth marking, not for every save. */
  function burst(x, y, options) {
    const o = options || {};
    if (reduced()) return Promise.resolve();
    const colours = o.colours || palette();
    const count = o.count || 70;
    const power = o.power || 11;
    const list = [];
    for (let i = 0; i < count; i++) {
      const angle = rand(0, Math.PI * 2);
      const speed = rand(0.25, 1) * power;
      list.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, drag: 0.94, gravity: o.gravity === undefined ? 0.12 : o.gravity,
        life: 0, ttl: rand(35, 75), size: rand(1.2, 2.6), line: i % 3 !== 0, colour: colours[i % colours.length] });
    }
    emit(list);
    if (o.ring !== false) shockwave(x, y);
    return new Promise((resolve) => setTimeout(resolve, 900));
  }

  /** A ring of light that spreads from a point and fades. */
  function shockwave(x, y) {
    if (reduced() || !canAnimate) return;
    const ring = document.createElement('div');
    ring.className = 'ax-shock';
    ring.setAttribute('aria-hidden', 'true');
    ring.style.left = x + 'px';
    ring.style.top = y + 'px';
    document.body.appendChild(ring);
    ring.animate([{ transform: 'translate(-50%, -50%) scale(.1)', opacity: 0.9 }, { transform: 'translate(-50%, -50%) scale(1)', opacity: 0 }],
      { duration: 700, easing: EASE }).finished.catch(() => {}).then(() => ring.remove());
  }

  /* ---------------------------------------------------------------- Text helpers */

  // Splits text into letters, keeping words whole so lines still wrap between words. Screen readers get the
  // original sentence from aria-label; the letters are hidden from them.
  function splitChars(el) {
    if (el.axChars) return el.axChars;
    const text = el.textContent;
    el.setAttribute('aria-label', text);
    el.textContent = '';
    const chars = [];
    text.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { el.appendChild(document.createTextNode(' ')); return; }
      const word = document.createElement('span');
      word.className = 'ax-word';
      word.setAttribute('aria-hidden', 'true');
      Array.from(part).forEach((ch) => {
        const span = document.createElement('span');
        span.className = 'ax-char';
        span.textContent = ch;
        word.appendChild(span);
        chars.push(span);
      });
      el.appendChild(word);
    });
    el.axChars = chars;
    return chars;
  }

  /* ---------------------------------------------------------------- Construct: something arrives */

  function show(el) {
    el.hidden = false;
    el.style.visibility = '';
    el.style.clipPath = '';
    el.style.opacity = '';
    el.removeAttribute('data-ax-gone');
  }

  const constructors = {
    // Shards fly in from around the element and lock together.
    tiles(el, o) {
      show(el);
      const { layer, shards, w, h } = makeShards(el, o);
      el.style.visibility = 'hidden';
      const anims = shards.map((s) => {
        const far = Math.max(w, h) * 0.6;
        const dx = (s.cx - w / 2) * rand(0.6, 1.6) + rand(-far, far) * 0.35;
        const dy = (s.cy - h / 2) * rand(0.6, 1.6) - rand(40, 160);
        const order = (s.cx / w) * 0.6 + (1 - s.cy / h) * 0.4; // bottom-left first, like something being built up
        return s.node.animate([
          { transform: 'translate(' + dx + 'px,' + dy + 'px) rotate(' + rand(-140, 140) + 'deg) scale(' + rand(0.3, 0.8) + ')', opacity: 0 },
          { opacity: 1, offset: 0.6 },
          { transform: 'none', opacity: 1 },
        ], { duration: 780, delay: order * 520, easing: EASE, fill: 'both' });
      });
      return done(anims).then(() => { el.style.visibility = ''; layer.remove(); });
    },

    // A line of light sweeps across; particles gather into the element behind it.
    materialise(el) {
      show(el);
      const rect = el.getBoundingClientRect();
      const colours = palette();
      const list = [];
      const count = clamp(Math.round((rect.width * rect.height) / 900), 40, 220);
      for (let i = 0; i < count; i++) {
        const tx = rect.left + Math.random() * rect.width;
        const ty = rect.top + Math.random() * rect.height;
        const delay = ((tx - rect.left) / rect.width) * 36;
        list.push({ x: tx + rand(40, 180), y: ty + rand(-90, 90), to: [tx, ty], vx: 0, vy: 0, life: -delay, ttl: 26, size: rand(1.5, 3), colour: colours[i % 3] });
      }
      emit(list);
      return done([el.animate([{ clipPath: 'inset(0 100% 0 0)', opacity: 0.4 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }], { duration: 900, delay: 200, easing: 'linear', fill: 'backwards' })]);
    },

    // A point of light opens into a line, then into the element: a screen switching on.
    boot(el) {
      show(el);
      return done([el.animate([
        { transform: 'scale(0, .006)', opacity: 0, filter: 'brightness(3)' },
        { transform: 'scale(1, .006)', opacity: 1, filter: 'brightness(3)', offset: 0.45 },
        { transform: 'none', opacity: 1, filter: 'brightness(1)' },
      ], { duration: 620, easing: EASE })]);
    },

    // Letters drop into place one after another.
    chars(el) {
      show(el);
      const chars = splitChars(el);
      return done(chars.map((span, i) => span.animate([
        { transform: 'translate(' + rand(-30, 30) + 'px,' + rand(-70, -30) + 'px) rotate(' + rand(-50, 50) + 'deg)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ], { duration: 620, delay: i * 26, easing: EASE, fill: 'both' })));
    },

    // Random characters settle into the real words, left to right: a signal resolving.
    decode(el) {
      show(el);
      const chars = splitChars(el);
      const glyphs = '01<>/\\[]{}#+=-';
      const original = chars.map((c) => c.dataset.axChar || (c.dataset.axChar = c.textContent));
      const start = performance.now();
      const per = 34;
      return new Promise((resolve) => {
        (function tick(now) {
          const elapsed = now - start;
          let open = false;
          chars.forEach((span, i) => {
            const settleAt = 260 + i * per;
            if (elapsed >= settleAt) { span.textContent = original[i]; span.classList.remove('is-noise'); }
            else { span.textContent = glyphs[Math.floor(Math.random() * glyphs.length)]; span.classList.add('is-noise'); open = true; }
          });
          if (open) requestAnimationFrame(tick); else resolve();
        })(start);
      });
    },

    // The outline is drawn first, then the contents fade in: a plan becoming the real thing.
    wire(el) {
      show(el);
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'ax-wire');
      svg.setAttribute('aria-hidden', 'true');
      const outline = document.createElementNS(ns, 'rect');
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      outline.setAttribute('x', 1); outline.setAttribute('y', 1);
      outline.setAttribute('width', Math.max(0, el.offsetWidth - 2)); outline.setAttribute('height', Math.max(0, el.offsetHeight - 2));
      outline.setAttribute('rx', radius); outline.setAttribute('pathLength', 1);
      svg.appendChild(outline);
      el.classList.add('ax-wire-host', 'is-wiring');
      el.appendChild(svg);
      const draw = outline.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 800, easing: 'cubic-bezier(.65, 0, .35, 1)', fill: 'both' });
      const kids = Array.from(el.children).filter((k) => k !== svg);
      const fades = kids.map((k, i) => k.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 620 + i * 90, easing: EASE, fill: 'both' }));
      const skin = el.animate([{ backgroundColor: 'transparent', borderColor: 'transparent', backgroundImage: 'none' }, { backgroundColor: 'transparent', borderColor: 'transparent', backgroundImage: 'none', offset: 0.99 }, {}], { duration: 800 });
      return done(fades.concat(draw, skin)).then(() => {
        return done([svg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'both' })]);
      }).then(() => {
        fades.forEach((a) => a.cancel());
        svg.remove();
        el.classList.remove('is-wiring');
      });
    },

    // A row opens up in a list and slides in: the opposite of "collapse".
    expand(el) {
      show(el);
      const height = el.offsetHeight;
      return done([el.animate([
        { height: '0px', opacity: 0, transform: 'translateX(-16px)', overflow: 'hidden' },
        { height: height + 'px', opacity: 0, transform: 'translateX(-16px)', overflow: 'hidden', offset: 0.5 },
        { height: height + 'px', opacity: 1, transform: 'none', overflow: 'hidden' },
      ], { duration: 520, easing: EASE })]);
    },
  };

  /* ---------------------------------------------------------------- Destroy: something is removed */

  function gone(el, collapse) {
    el.setAttribute('data-ax-gone', '');
    if (collapse) el.hidden = true; else el.style.visibility = 'hidden';
  }

  const destroyers = {
    // Breaks into shards that fall away. o.origin = [x, y] in viewport pixels makes it break from that point.
    shatter(el, o) {
      const { layer, shards, rect, w, h } = makeShards(el, o);
      el.style.visibility = 'hidden';
      const ox = o.origin ? o.origin[0] - rect.left : w / 2;
      const oy = o.origin ? o.origin[1] - rect.top : h / 2;
      const reach = Math.hypot(w, h);
      const force = o.force || 1;
      const anims = shards.map((s) => {
        const ax = s.cx - ox, ay = s.cy - oy;
        const dist = Math.hypot(ax, ay) || 1;
        const push = (0.35 + (1 - dist / reach)) * 120 * force;
        const dx = (ax / dist) * push * rand(0.7, 1.5);
        const dy = (ay / dist) * push * rand(0.7, 1.5) + (o.gravity === 0 ? 0 : rand(90, 230));
        const spin = rand(-160, 160) * force;
        return s.node.animate([
          { transform: 'none', opacity: 1 },
          { transform: 'translate(' + dx * 0.25 + 'px,' + (dy * 0.12 - 6) + 'px) rotate(' + spin * 0.2 + 'deg)', opacity: 1, offset: 0.22 },
          { transform: 'translate(' + dx + 'px,' + dy + 'px) rotate(' + spin + 'deg) scale(.7)', opacity: 0 },
        ], { duration: o.duration || 900, delay: (dist / reach) * 180, easing: o.gravity === 0 ? EASE : 'cubic-bezier(.3, .1, .7, .6)', fill: 'both' });
      });
      return done(anims).then(() => { layer.remove(); gone(el, o.collapse); });
    },

    // Wipes away from one side as dust drifts off the edge.
    dissolve(el, o) {
      const rect = el.getBoundingClientRect();
      const colours = palette();
      const list = [];
      const count = clamp(Math.round((rect.width * rect.height) / 700), 50, 260);
      for (let i = 0; i < count; i++) {
        const fx = Math.random();
        list.push({ x: rect.left + fx * rect.width, y: rect.top + Math.random() * rect.height, vx: rand(0.6, 3.4), vy: rand(-1.6, 0.6), drag: 0.985, gravity: -0.015,
          life: -Math.round(fx * 44), ttl: rand(34, 70), size: rand(1.4, 3), colour: colours[i % 3] });
      }
      emit(list);
      return done([el.animate([{ clipPath: 'inset(0 0 0 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 100%)', opacity: 0.5 }], { duration: 760, easing: 'linear', fill: 'forwards' })])
        .then(() => { gone(el, o.collapse); el.getAnimations().forEach((a) => a.cancel()); });
    },

    // Squeezes to a bright line, then to a point: a screen switching off.
    powerdown(el, o) {
      return done([el.animate([
        { transform: 'none', opacity: 1, filter: 'brightness(1)' },
        { transform: 'scale(1, .006)', opacity: 1, filter: 'brightness(3)', offset: 0.55 },
        { transform: 'scale(0, .006)', opacity: 0, filter: 'brightness(3)' },
      ], { duration: 520, easing: EASE_IN, fill: 'forwards' })]).then(() => { gone(el, o.collapse); el.getAnimations().forEach((a) => a.cancel()); });
    },

    // Slides out and the gap closes: the everyday way to remove a row from a list.
    collapse(el) {
      const height = el.offsetHeight;
      const style = getComputedStyle(el);
      return done([el.animate([
        { height: height + 'px', opacity: 1, transform: 'none', overflow: 'hidden', marginTop: style.marginTop, marginBottom: style.marginBottom, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom },
        { height: height + 'px', opacity: 0, transform: 'translateX(24px)', overflow: 'hidden', marginTop: style.marginTop, marginBottom: style.marginBottom, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, offset: 0.45 },
        { height: '0px', opacity: 0, transform: 'translateX(24px)', overflow: 'hidden', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px' },
      ], { duration: 460, easing: EASE })]).then(() => gone(el, true));
    },

    // Letters lose their grip and fall.
    scatter(el, o) {
      const chars = splitChars(el);
      return done(chars.map((span, i) => span.animate([
        { transform: 'none', opacity: 1 },
        { transform: 'translate(' + rand(-40, 40) + 'px,' + rand(60, 150) + 'px) rotate(' + rand(-120, 120) + 'deg)', opacity: 0 },
      ], { duration: 700, delay: i * 18, easing: EASE_IN, fill: 'forwards' }))).then(() => {
        gone(el, o.collapse);
        chars.forEach((span) => span.getAnimations().forEach((a) => a.cancel()));
      });
    },
  };

  /* ---------------------------------------------------------------- Public flows */

  const busy = new WeakSet();
  function run(el, table, type, fallback, options, instant) {
    if (!el) return Promise.resolve();
    if (busy.has(el)) return Promise.resolve();
    const fn = table[type] || table[fallback];
    if (reduced() || !canAnimate) { instant(el); return Promise.resolve(); }
    busy.add(el);
    let result;
    try { result = fn(el, options || {}); } catch (_err) { instant(el); result = Promise.resolve(); }
    return result.then(() => { busy.delete(el); });
  }

  /** Build an element in. Types: tiles, materialise, boot, chars, decode, wire, expand. */
  function construct(el, type, options) {
    return run(el, constructors, type, 'tiles', options, show).then(() => { if (el) el.dispatchEvent(new CustomEvent('ax:constructed', { bubbles: true })); });
  }

  /** Take an element away. Types: shatter, dissolve, powerdown, collapse, scatter. It stays in the page, hidden, until you remove it. */
  function destroy(el, type, options) {
    const o = options || {};
    if (el && el.hasAttribute('data-ax-gone')) return Promise.resolve();
    return run(el, destroyers, type, 'shatter', o, (node) => gone(node, o.collapse || type === 'collapse'))
      .then(() => { if (el) el.dispatchEvent(new CustomEvent('ax:destroyed', { bubbles: true })); });
  }

  /** Blow an element apart from its centre, with sparks and a ring of light. */
  function explode(el, options) {
    if (!el || busy.has(el)) return Promise.resolve();
    const o = Object.assign({ gravity: 0, force: 1.5, duration: 760 }, options || {});
    const rect = el.getBoundingClientRect();
    const x = o.origin ? o.origin[0] : rect.left + rect.width / 2;
    const y = o.origin ? o.origin[1] : rect.top + rect.height / 2;
    burst(x, y, { count: 110, power: 15, gravity: 0.05 });
    return destroy(el, 'shatter', o);
  }

  /* ---------------------------------------------------------------- Buttons that run a flow */

  function initActions() {
    document.addEventListener('click', (event) => {
      const button = event.target.closest('[data-ax-do]');
      if (!button) return;
      const action = button.getAttribute('data-ax-do');
      const type = button.getAttribute('data-ax-type') || undefined;
      const selector = button.getAttribute('data-ax-target');
      const targets = selector ? $$(selector) : [button];
      const point = [event.clientX || 0, event.clientY || 0];
      const rect = button.getBoundingClientRect();
      const centre = [rect.left + rect.width / 2, rect.top + rect.height / 2];
      if (action === 'burst') { burst(centre[0], centre[1]); return; }
      targets.forEach((target, i) => {
        const wait = i * Number(button.getAttribute('data-ax-gap') || 90);
        setTimeout(() => {
          if (action === 'construct') construct(target, type || target.getAttribute('data-ax-construct') || undefined);
          // "replay": send a reveal, count-up or self-building element back to its start and let it arrive again.
          else if (action === 'replay') { target.classList.remove('is-in'); void target.offsetWidth; requestAnimationFrame(() => enter(target)); }
          else if (action === 'destroy') destroy(target, type, button === target && point[0] ? { origin: point } : {});
          else if (action === 'explode') explode(target);
          else if (action === 'toggle') target.classList.toggle(type || 'is-on');
          // "cycle": destroy if it's there, build it back if it's gone. Handy for demos and undo.
          else if (action === 'cycle') {
            if (target.hasAttribute('data-ax-gone')) construct(target, button.getAttribute('data-ax-back') || 'tiles');
            else if (type === 'explode') explode(target);
            else destroy(target, type);
          }
        }, wait);
      });
      if (action === 'toggle') button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    });
  }

  function init() {
    initReveal();
    initScroll();
    initPointer();
    initActions();
  }

  window.Axiom = Object.assign(window.Axiom || {}, { construct, destroy, explode, burst, shockwave, countUp, reduced, formatNumber, refresh: measureParallax });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
