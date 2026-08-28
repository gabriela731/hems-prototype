// ---------- Access gate ----------
// Client-side only — this deters casual/accidental access to an unpublished
// prototype, it is NOT real security (anyone can read this file). The password
// itself is never stored in the source, only its SHA-256 hash, so a quick
// "view source" doesn't hand it over directly.
(function () {
  const PASSWORD_HASH = 'efc47323acd67e10fdee42cf1dbeff6bf77980d49f3282e428991bc64affb746';
  const SESSION_KEY = 'hems_gate_ok';

  const gate = document.getElementById('gate');
  const stage = document.getElementById('stage');
  const form = document.getElementById('gateForm');
  const input = document.getElementById('gateInput');
  const error = document.getElementById('gateError');
  if (!gate || !stage || !form) return;

  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function unlock() {
    gate.hidden = true;
    stage.hidden = false;
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch (e) {}
  }

  try {
    if (sessionStorage.getItem(SESSION_KEY) === '1') unlock();
  } catch (e) {}

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hash = await sha256Hex(input.value.trim());
    if (hash === PASSWORD_HASH) {
      unlock();
    } else {
      error.classList.add('visible');
      input.select();
    }
  });

  input.addEventListener('input', () => error.classList.remove('visible'));
})();

// ---------- Screen navigation stack ----------
const screens = {};
document.querySelectorAll('.screen').forEach(el => { screens[el.dataset.screen] = el; });
let stack = ['home'];

function push(name) {
  if (!screens[name] || stack[stack.length - 1] === name) return;
  const from = screens[stack[stack.length - 1]];
  const to = screens[name];
  stack.push(name);
  to.style.display = 'flex';
  to.style.zIndex = 20;
  to.style.transition = 'none';
  to.style.transform = 'translateX(100%)';
  from.style.zIndex = 10;
  // force reflow so the transition applies
  void to.offsetHeight;
  to.style.transition = 'transform .38s cubic-bezier(.32,.72,0,1)';
  requestAnimationFrame(() => { to.style.transform = 'translateX(0)'; });
  screens.__scrollTops = screens.__scrollTops || {};
}

function pop() {
  if (stack.length < 2) return;
  const name = stack.pop();
  const from = screens[name];
  const to = screens[stack[stack.length - 1]];
  to.style.display = 'flex';
  to.style.zIndex = 10;
  to.style.transform = 'translateX(0)';
  from.style.zIndex = 20;
  from.style.transition = 'transform .38s cubic-bezier(.32,.72,0,1)';
  from.style.transform = 'translateX(100%)';
  setTimeout(() => { from.style.display = 'none'; }, 400);
}

function popTo(name) {
  if (!screens[name]) return;
  while (stack.length > 1 && stack[stack.length - 1] !== name) {
    const top = stack.pop();
    screens[top].style.display = 'none';
  }
  const to = screens[stack[stack.length - 1]];
  to.style.display = 'flex';
  to.style.zIndex = 10;
  to.style.transform = 'translateX(0)';
}

document.addEventListener('click', (e) => {
  const pushEl = e.target.closest('[data-push]');
  const popEl = e.target.closest('[data-pop]');
  const popToEl = e.target.closest('[data-pop-to]');
  if (pushEl) { push(pushEl.dataset.push); return; }
  if (popToEl) { popTo(popToEl.dataset.popTo); return; }
  if (popEl) { pop(); return; }
});

// ---------- Statistics chart ----------
// Simulated realistic summer day of charging/discharging a home battery, hour by hour.
// Discharge (navy, below the zero line): household drawing power FROM the battery —
// a small overnight base load, then the evening peak (cooking, lights) once solar is gone.
const DISCHARGE = {0:3, 1:2, 2:1, 6:1, 19:3, 20:5, 21:4, 22:3, 23:2};
// Charge, split by source (above the zero line):
// teal = grid — a small cheap overnight top-up ahead of the morning
const GRID_CHARGE = {3:2, 4:3, 5:1};
// yellow = solar — ramps up after sunrise, peaks around midday, tapers off by evening
const SOLAR_CHARGE = {7:1, 8:4, 9:7, 10:10, 11:12, 12:13, 13:13, 14:12, 15:10, 16:7, 17:4, 18:1};

// Battery level (%): dips overnight, gets a small lift from the night grid charge,
// climbs through the day as solar charges it, peaks in late afternoon once solar tapers,
// then draws back down through the evening as the household pulls from it.
const BATTERY_PCT = [40,37,35,38,43,46,44,46,52,60,68,76,83,90,95,98,99,99,97,90,78,68,60,50];

function buildChart() {
  const barsGroup = document.getElementById('barsGroup');
  if (!barsGroup) return;
  const chartX = 28, chartW = 278, baseline = 98;
  const slot = chartW / 24;
  const barW = slot - 2;
  const pxPerKwh = 64 / 15; // matches the 15 kWh gridline spanning the 64px half-height

  let svg = '';
  for (let i = 0; i < 24; i++) {
    const x = chartX + i * slot;
    if (DISCHARGE[i]) {
      const h = DISCHARGE[i] * pxPerKwh;
      svg += `<rect x="${x.toFixed(2)}" y="${baseline}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="#17295A"/>`;
    }
    if (GRID_CHARGE[i]) {
      const h = GRID_CHARGE[i] * pxPerKwh;
      svg += `<rect x="${x.toFixed(2)}" y="${(baseline - h).toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="#36B7A8"/>`;
    }
    if (SOLAR_CHARGE[i]) {
      const h = SOLAR_CHARGE[i] * pxPerKwh;
      svg += `<rect x="${x.toFixed(2)}" y="${(baseline - h).toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="#F9BB03"/>`;
    }
  }
  barsGroup.innerHTML = svg;

  // Battery % line (decorative, toggled) — plotted straight from BATTERY_PCT so it always
  // agrees with the charge/discharge bars above; bold teal so it reads clearly over them.
  const lineGroup = document.getElementById('battLineGroup');
  const topY = 34, bottomY = 162; // 100% .. 0% on the right axis
  const pts = BATTERY_PCT.map((pct, i) => {
    const px = chartX + i * slot + slot / 2;
    const py = bottomY - (pct / 100) * (bottomY - topY);
    return [px, py];
  });
  const d = pts.map((p, i) => (i === 0 ? 'M' : 'L') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ');
  const lastX = pts[pts.length - 1][0].toFixed(2);
  const firstX = pts[0][0].toFixed(2);
  lineGroup.innerHTML = `
    <path id="battAreaPath" d="${d} L${lastX} 162 L${firstX} 162 Z" fill="#DEEFEF" opacity="0"/>
    <path id="battLinePath" d="${d}" fill="none" stroke="#00C1B1" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
  `;
  const linePath = document.getElementById('battLinePath');
  const len = linePath.getTotalLength();
  linePath.style.strokeDasharray = String(len);
  linePath.style.strokeDashoffset = String(len);
}
buildChart();

// ---------- Battery level toggle ----------
// Reveal is animated like a spring (approximating Victory Native's animConfig:
// https://nearform.com/open-source/victory-native/docs/animated-paths#animconfig) —
// the line "draws in" via stroke-dashoffset and the area fades in, both eased with
// an overshoot curve so it settles like a damped spring rather than linearly.
const SPRING_EASE = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const battToggle = document.getElementById('battToggle');
const battSwitch = document.getElementById('battSwitch');
const battLineGroup = document.getElementById('battLineGroup');
const battAxisR = document.getElementById('battAxisR');
const battTicksR = document.getElementById('battTicksR');

if (battToggle) {
  battToggle.addEventListener('click', () => {
    const on = battSwitch.classList.toggle('on');
    [battAxisR, battTicksR, battLineGroup].forEach(el => el.classList.toggle('visible', on));

    const linePath = document.getElementById('battLinePath');
    const areaPath = document.getElementById('battAreaPath');
    if (!linePath || !areaPath) return;

    if (on) {
      const len = linePath.getTotalLength();
      linePath.style.transition = 'none';
      linePath.style.strokeDasharray = String(len);
      linePath.style.strokeDashoffset = String(len);
      areaPath.style.transition = 'none';
      areaPath.style.opacity = '0';
      void linePath.getBoundingClientRect(); // force reflow before animating
      linePath.style.transition = `stroke-dashoffset .8s ${SPRING_EASE}`;
      areaPath.style.transition = 'opacity .6s ease .15s';
      requestAnimationFrame(() => {
        linePath.style.strokeDashoffset = '0';
        areaPath.style.opacity = '0.45';
      });
    } else {
      linePath.style.transition = 'stroke-dashoffset .3s ease';
      areaPath.style.transition = 'opacity .25s ease';
      const len = linePath.getTotalLength();
      linePath.style.strokeDashoffset = String(len);
      areaPath.style.opacity = '0';
    }
  });
}

// ---------- Day navigation (visual only) ----------
const nextDay = document.getElementById('nextDay');
if (nextDay) {
  nextDay.addEventListener('click', () => {
    nextDay.classList.toggle('light');
    nextDay.classList.toggle('dark');
  });
}
