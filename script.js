// ---------- Access gate ----------
// Client-side only — this deters casual/accidental access to an unpublished
// prototype, it is NOT real security (anyone can read this file). The password
// itself is never stored in the source, only its SHA-256 hash, so a quick
// "view source" doesn't hand it over directly.
(function () {
  const PASSWORD_HASH = '158a323a7ba44870f23d96f1516dd70aa48e9a72db4ebb026b0a89e212a208ab';
  const SESSION_KEY = 'hems_gate_ok';

  const gate = document.getElementById('gate');
  const selector = document.getElementById('selector');
  const stage = document.getElementById('stage');
  const form = document.getElementById('gateForm');
  const input = document.getElementById('gateInput');
  const error = document.getElementById('gateError');
  if (!gate || !selector || !stage || !form) return;

  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function unlock() {
    gate.hidden = true;
    selector.hidden = false;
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

// ---------- Language / scenario selector ----------
// Every combination currently opens the same prototype — this just wires up the
// picker UI ("the doors") so the different paths can be built behind it later.
// The selection is exposed as window.__hemsTestConfig for that future branching.
(function () {
  const selector = document.getElementById('selector');
  const stage = document.getElementById('stage');
  const continueBtn = document.getElementById('selectorContinue');
  if (!selector || !stage || !continueBtn) return;

  window.__hemsTestConfig = { language: 'en', scenario: 'with-solar' };

  selector.querySelectorAll('.selector-options').forEach((group) => {
    const key = group.dataset.group;
    group.addEventListener('click', (e) => {
      const chip = e.target.closest('.selector-chip');
      if (!chip) return;
      group.querySelectorAll('.selector-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      window.__hemsTestConfig[key] = chip.dataset.value;
    });
  });

  continueBtn.addEventListener('click', () => {
    const { language, scenario } = window.__hemsTestConfig;
    if (typeof translateStatic === 'function') translateStatic(language);
    if (typeof applyScenario === 'function') applyScenario(scenario, language);
    selector.hidden = true;
    stage.hidden = false;
  });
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

function buildChart(scenario) {
  const barsGroup = document.getElementById('barsGroup');
  if (!barsGroup) return;
  const chartX = 28, chartW = 278, baseline = 98;
  const slot = chartW / 24;
  const barW = slot - 2;
  const pxPerKwh = 64 / 15; // matches the 15 kWh gridline spanning the 64px half-height
  // "Without solar" retells the same day as if every charge hour came from the grid —
  // same bars, same heights, just none of it attributed to solar.
  const solarFill = scenario === 'without-solar' ? '#36B7A8' : '#F9BB03';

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
      svg += `<rect x="${x.toFixed(2)}" y="${(baseline - h).toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}" rx="2" fill="${solarFill}"/>`;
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
buildChart('with-neogrid');

// ---------- Scenario content (Cost breakdown + header) ----------
// Same three "doors" as the selector. Each scenario tells the same underlying day
// (same bar chart data) but frames the cost breakdown differently.
const COST_ICON = {
  price: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M9.18097 2.27678C9.61328 1.77922 10.3866 1.77926 10.819 2.27678L11.8305 3.44237C12.0759 3.72473 12.45 3.86036 12.8195 3.8018L14.3435 3.56047C14.9944 3.45721 15.5869 3.95315 15.5984 4.61207L15.6241 6.15558C15.6305 6.52962 15.8302 6.87386 16.1509 7.06649L17.4736 7.86135C18.0387 8.20071 18.173 8.9615 17.7581 9.47367L16.7866 10.6731C16.5512 10.9638 16.4819 11.3557 16.6038 11.7093L17.107 13.1686C17.3213 13.7915 16.9351 14.46 16.2885 14.5858L14.7727 14.8806C14.4056 14.952 14.1005 15.2071 13.9666 15.5563L13.4141 16.9971C13.178 17.6125 12.4521 17.8774 11.8757 17.5578L10.5263 16.8092C10.1991 16.6278 9.8008 16.6278 9.47365 16.8092L8.12424 17.5578C7.54782 17.8774 6.82191 17.6125 6.58586 16.9971L6.03233 15.5563C5.89831 15.2073 5.59424 14.9519 5.2272 14.8806L3.71142 14.5858C3.06483 14.46 2.67862 13.7915 2.89294 13.1686L3.39614 11.7093C3.51802 11.3557 3.44879 10.9638 3.21335 10.6731L2.24185 9.47367C1.82699 8.96153 1.96133 8.20073 2.52631 7.86135L3.84903 7.06649C4.16977 6.87387 4.36839 6.52966 4.37483 6.15558L4.40153 4.61207C4.41305 3.9532 5.00559 3.45731 5.65647 3.56047L7.18047 3.8018C7.54993 3.86039 7.92405 3.72473 8.16942 3.44237L9.18097 2.27678ZM10.3065 5.80436C8.73403 5.80443 7.7519 6.88067 7.68162 8.70345H7.28932C7.00884 8.70353 6.84465 8.83544 6.84465 9.08034C6.84489 9.31924 7.01488 9.45613 7.28932 9.45621H7.6693V10.3445H7.28932C7.00893 10.3446 6.84475 10.4813 6.84465 10.7204C6.84465 10.9596 7.01468 11.1023 7.28932 11.1024H7.68162C7.7635 12.9424 8.68679 13.911 10.3353 13.9111C11.7266 13.9111 12.925 12.9655 12.9252 11.849C12.9252 11.5187 12.7617 11.3305 12.4754 11.3304C12.2241 11.3304 12.0894 11.4674 11.9958 11.7864C11.7678 12.5837 11.212 13.0054 10.3527 13.0054C9.30647 13.0052 8.76263 12.3727 8.6983 11.1024H10.5632C10.838 11.1024 11.0079 10.9597 11.0079 10.7204C11.0078 10.4812 10.8438 10.3445 10.5632 10.3445H8.68084V9.45621H10.5632C10.8378 9.45621 11.0077 9.31931 11.0079 9.08034C11.0079 8.83537 10.8439 8.70345 10.5632 8.70345H8.6983C8.75685 7.39931 9.32399 6.70424 10.3291 6.70397C11.1124 6.70397 11.6388 7.13706 11.9312 7.98561C12.0422 8.28741 12.1945 8.43014 12.4282 8.43028C12.6971 8.43028 12.879 8.24806 12.879 7.94043C12.879 6.86377 11.5984 5.80455 10.3065 5.80436Z" fill="#758092"/></svg>',
  solar: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M13.2096 15.6244C13.193 15.6678 13.1767 15.7117 13.1598 15.7553L13.1569 15.7621C12.9028 16.4254 12.6489 17.0883 12.3952 17.7513C12.392 17.7601 12.3892 17.7679 12.3864 17.7758C12.2728 18.0714 12.1598 18.3674 12.0465 18.6625C12.0335 18.6963 12.0135 18.7287 11.987 18.7582C11.8451 18.9164 11.5568 18.9601 11.3434 18.8549L9.89614 18.1449L8.17153 17.2972L9.53969 14.1303L13.2096 15.6244ZM8.79848 13.8285L7.45278 16.9437L6.37661 16.4154L4.70376 15.5931L6.05044 12.7103L8.79848 13.8285ZM5.30923 12.4086L3.98598 15.2406L1.79946 14.1674C1.62203 14.0804 1.54667 13.9149 1.61684 13.766L2.7438 11.3636L5.30923 12.4086ZM14.6374 11.8969C14.2569 12.8904 13.8766 13.8838 13.4957 14.8773L9.8561 13.3959L11.0241 10.6918L14.6374 11.8969ZM10.2624 10.4379L9.11489 13.0941L6.3893 11.9847L7.53579 9.52966L10.2624 10.4379ZM6.77212 9.27478L5.64712 11.683L3.08462 10.64C3.43585 9.89223 3.78729 9.14464 4.13833 8.39685L6.77212 9.27478ZM16.151 7.94861C15.9163 8.56142 15.682 9.1744 15.4469 9.78748C15.4345 9.81921 15.4222 9.85117 15.4098 9.88318C15.3643 10.0022 15.3186 10.1216 15.2731 10.2406C15.255 10.2877 15.2375 10.3348 15.2194 10.3822C15.1212 10.638 15.0224 10.8937 14.9245 11.1498L11.3424 9.95545L12.6002 7.04138L16.151 7.94861ZM11.8161 6.84021L10.5807 9.70154L7.87661 8.80017L9.11391 6.15076L11.8161 6.84021ZM8.32583 5.94861L7.11294 8.54529L4.48012 7.66736L5.61196 5.25525L8.32583 5.94861ZM17.2956 3.63513C17.3045 3.63678 17.314 3.6381 17.3229 3.64002C17.5687 3.69301 17.7102 3.88429 17.6393 4.06677L17.2057 5.19666V5.19861C17.1421 5.36479 17.0779 5.53146 17.0143 5.69763C16.8225 6.19704 16.6299 6.69627 16.4381 7.19568L12.9215 6.29724L14.2887 3.1322L17.2956 3.63513ZM13.4762 2.99549L12.1364 6.09705L9.45864 5.41248L10.7965 2.54724L13.4762 2.99549ZM7.57192 2.00818L9.97817 2.41052L8.66958 5.21131L5.95766 4.51892C6.31549 3.75686 6.67337 2.99458 7.03091 2.23181C7.10851 2.06642 7.34196 1.97006 7.57192 2.00818Z" fill="#D29D00"/></svg>',
  grid: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12.991 2.05469C13.305 2.05469 13.5922 2.23263 13.7322 2.51367L14.1883 3.42871C14.3908 3.83558 14.2255 4.32973 13.8191 4.5332C13.412 4.73672 12.9163 4.57209 12.7127 4.16504L12.4851 3.70996H11.242L12.0642 7.02148H14.9558C15.2683 7.02161 15.5545 7.19753 15.6951 7.47656L16.1599 8.39941C16.3656 8.80763 16.1999 9.30506 15.7908 9.50879C15.3828 9.71163 14.8871 9.54573 14.6844 9.1377L14.4558 8.67676H12.4373L14.5535 17.6543C14.6681 18.1419 14.2977 18.6094 13.7967 18.6094C13.5453 18.6093 13.3096 18.4871 13.1638 18.2822L12.866 17.8643L10.0027 13.5596L7.12967 17.8643L6.79666 18.3057C6.65249 18.4964 6.42642 18.6094 6.18729 18.6094C5.69621 18.6091 5.33262 18.1512 5.44412 17.6729L7.54178 8.67676H5.53299L5.31033 9.12695C5.10834 9.53587 4.61234 9.70309 4.20389 9.5C3.79559 9.29665 3.6303 8.80035 3.83475 8.39258L4.29373 7.47754C4.43408 7.19794 4.72018 7.02172 5.03299 7.02148H7.97928L8.75858 3.70996H7.51932L7.29373 4.16504C7.08975 4.57577 6.58973 4.742 6.18045 4.53516C5.77606 4.33061 5.61173 3.83799 5.81229 3.43164L6.26541 2.51562C6.40489 2.2336 6.69201 2.05489 7.00662 2.05469H12.991Z" fill="#36B7A8"/></svg>',
  neogrid: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M16.3763 3.19814C16.5038 3.19814 16.6072 3.30179 16.6074 3.42925V8.76117C16.6073 11.29 14.8375 15.8424 10.286 15.8427C8.66199 15.8426 7.41195 15.4812 6.45006 14.92L4.74648 16.6245C4.31441 17.0564 3.61302 17.0565 3.18103 16.6245C2.74965 16.1925 2.74946 15.4919 3.18103 15.06L4.76544 13.4747C3.74594 12.2992 3.3318 11.1123 3.3318 9.52042C3.33191 4.46325 8.758 3.19831 10.8656 3.19814H16.3763ZM10.9072 5.91104C10.907 5.43309 9.57634 5.40036 9.38324 5.83972L7.81328 9.41299C7.6859 9.70303 7.90406 10.0251 8.22766 10.0251H9.34713V12.5782C9.34713 13.0622 10.3698 13.1197 10.5542 12.6703L12.4627 8.76839C12.5811 8.47968 12.3635 8.16542 12.0447 8.16532H10.9072V5.91104Z" fill="url(#paint0_linear_neogrid)"/><defs><linearGradient id="paint0_linear_neogrid" x1="25.6586" y1="0.421109" x2="0.361198" y2="20.4395" gradientUnits="userSpaceOnUse"><stop stop-color="#3BEFE0"/><stop offset="1" stop-color="#0B6976"/></linearGradient></defs></svg>',
};

const SOLAR_TAG_ICON = '<img src="assets/86967408-e50d-4a85-957a-fea6b1e856bd.svg" width="16" height="16" alt="" />';
const SOLAR_TAG_TEXT = {
  en: 'Charging with solar saved you 1,80€',
  de: 'Laden mit Solar hat dir 1,80€ gespart',
};

const SCENARIOS = {
  en: {
    'without-solar': {
      header1: { label: 'Charging cost', value: '2,61', unit: '€', gradient: false },
      header2: { label: 'Charged into the battery', value: '20', unit: 'kWh', gradient: false },
      showSolarTag: false,
      showSolarLegend: false,
      rows: [
        { icon: 'grid', cls: 'grid', label: '20 kWh from grid', value: '2,61 €' },
      ],
    },
    'with-solar': {
      header1: { label: 'Charging cost', value: '0,81', unit: '€', gradient: false },
      header2: { label: 'Saved', value: '1,80', unit: '€', gradient: false },
      showSolarTag: true,
      showSolarLegend: true,
      rows: [
        { icon: 'solar', cls: 'solar', label: '12 kWh from solar', value: '-1,80 €' },
        { icon: 'grid', cls: 'grid', label: '8 kWh from grid', value: '0,81 €' },
      ],
    },
    'with-neogrid': {
      header1: { label: 'NeoGrid AI Credits', value: '0,23', unit: '€', gradient: true },
      header2: { label: 'Effective charging cost', value: '0,58', unit: '€', gradient: false },
      showSolarTag: true,
      showSolarLegend: true,
      rows: [
        { icon: 'solar', cls: 'solar', label: '12 kWh from solar', value: '-1,80 €' },
        { icon: 'grid', cls: 'grid', label: '8 kWh from grid', value: '0,81 €' },
        { icon: 'neogrid', cls: 'neogrid', label: 'NeoGrid AI Credits', value: '-0,23 €' },
      ],
    },
  },
  de: {
    'without-solar': {
      header1: { label: 'Ladekosten', value: '2,61', unit: '€', gradient: false },
      header2: { label: 'In die Batterie geladen', value: '20', unit: 'kWh', gradient: false },
      showSolarTag: false,
      showSolarLegend: false,
      rows: [
        { icon: 'grid', cls: 'grid', label: '20 kWh vom Netz', value: '2,61 €' },
      ],
    },
    'with-solar': {
      header1: { label: 'Ladekosten', value: '0,81', unit: '€', gradient: false },
      header2: { label: 'Gespart', value: '1,80', unit: '€', gradient: false },
      showSolarTag: true,
      showSolarLegend: true,
      rows: [
        { icon: 'solar', cls: 'solar', label: '12 kWh von Solar', value: '-1,80 €' },
        { icon: 'grid', cls: 'grid', label: '8 kWh vom Netz', value: '0,81 €' },
      ],
    },
    'with-neogrid': {
      header1: { label: 'NeoGrid AI Credits', value: '0,23', unit: '€', gradient: true },
      header2: { label: 'Effektive Ladekosten', value: '0,58', unit: '€', gradient: false },
      showSolarTag: true,
      showSolarLegend: true,
      rows: [
        { icon: 'solar', cls: 'solar', label: '12 kWh von Solar', value: '-1,80 €' },
        { icon: 'grid', cls: 'grid', label: '8 kWh vom Netz', value: '0,81 €' },
        { icon: 'neogrid', cls: 'neogrid', label: 'NeoGrid AI Credits', value: '-0,23 €' },
      ],
    },
  },
};

function applyScenario(scenario, lang) {
  lang = lang === 'de' ? 'de' : 'en';
  const table = SCENARIOS[lang] || SCENARIOS.en;
  const cfg = table[scenario] || table['with-neogrid'];

  const label1 = document.getElementById('accentLabel1');
  const value1 = document.getElementById('accentValue1');
  const label2 = document.getElementById('accentLabel2');
  const value2 = document.getElementById('accentValue2');
  if (label1 && value1) {
    label1.textContent = cfg.header1.label;
    value1.classList.toggle('gradient', cfg.header1.gradient);
    value1.style.color = cfg.header1.gradient ? '' : 'var(--navy)';
    value1.innerHTML = `${cfg.header1.value}<span class="unit" style="${cfg.header1.gradient ? '' : 'color:rgba(22,41,90,.4)'}">${cfg.header1.unit}</span>`;
  }
  if (label2 && value2) {
    label2.textContent = cfg.header2.label;
    value2.innerHTML = `${cfg.header2.value}<span class="unit" style="color:rgba(22,41,90,.4)">${cfg.header2.unit}</span>`;
  }

  const solarCounter = document.getElementById('solarCounter');
  if (solarCounter) {
    solarCounter.hidden = !cfg.showSolarTag;
    solarCounter.innerHTML = `${SOLAR_TAG_ICON}${SOLAR_TAG_TEXT[lang]}`;
  }

  const legendSolar = document.getElementById('legendSolar');
  if (legendSolar) legendSolar.hidden = !cfg.showSolarLegend;

  const indentBlock = document.getElementById('costIndentBlock');
  if (indentBlock) {
    indentBlock.innerHTML = cfg.rows.map(row => `
      <div class="stats-row ${row.cls}">
        <span class="row-label">${COST_ICON[row.icon]}${row.label}</span>
        <span class="row-value">${row.value}</span>
      </div>
    `).join('');
  }

  buildChart(scenario);
}

// ---------- Static text translation (English / German) ----------
// Every other string on the four screens is fixed regardless of scenario, so it's
// covered by data-i18n attributes in the HTML rather than being scenario data.
// Product/feature names (SimplyDynamic, NeoGrid AI, Ostrom, IQ Series, etc.) are
// intentionally left untranslated, matching Ostrom's brand guide.
const HINT_ICON = '<img src="assets/2c9c864a-70b0-44f0-ac90-1ac33ea0a2bc.svg" width="12" height="12" alt="" />';

const I18N = {
  en: {
    'home.consumption.title': 'Your Consumption',
    'home.month.jun': 'Jun', 'home.month.jul': 'Jul', 'home.month.aug': 'Aug',
    'home.month.sep': 'Sep', 'home.month.oct': 'Oct', 'home.month.nov': 'Nov',
    'home.consumption.legendConsumption': 'Consumption',
    'home.consumption.legendPayment': 'Monthly Payment',
    'home.consumption.addMeter': 'Add Meter Reading',
    'home.consumption.viewMeter': 'View Meter Readings',
    'home.tariff.title': 'SimplyDynamic, The Smarter Choice',
    'home.tariff.fixed': 'Fixed tariff',
    'home.tariff.dynamic': 'Dynamic tariff',
    'home.tariff.copy': 'Did you know that you can save up to <b>35%</b> if you switch to the <b>SimplyDynamic</b> tariff? All you need is a smart meter, which Ostrom can help you order.',
    'home.tariff.learnMore': 'Learn More',
    'home.payments.title': 'Payments',
    'home.payments.caption': 'Last Month’s Invoice',
    'home.co2.title': 'CO₂ Saved',
    'home.co2.caption': 'kg CO₂',
    'home.wallet.title': 'Wallet',
    'home.wallet.share': 'Share Referral Code',
    'home.wallet.invoiceCredit': 'Invoice Credit',
    'home.wallet.storeCredit': 'Store Credit',
    'home.extras.perksTitle': 'Partner Perks',
    'home.extras.metersTitle': 'Smart Meters',
    'home.extras.guaranteeTitle': 'Price cap add-ons',
    'home.extras.body': 'Join us in shaping a sustainable future while enjoying exclusive perks and benefits from our partners.',
    'nav.home': 'Home', 'nav.devices': 'Devices', 'nav.wallet': 'Wallet',
    'nav.store': 'Store', 'nav.more': 'More', 'nav.rewards': 'Rewards',
    'devices.title': 'Devices',
    'devices.now': 'Now',
    'devices.solarStatistics': 'Solar Statistics',
    'devices.energyMeter': 'Energy Meter',
    'devices.energyMeterHint': 'Household power is a calculated value and may have minor inaccuracies.\n              ' + HINT_ICON,
    'devices.kind.meter': 'Meter',
    'devices.householdPower': 'Household Power',
    'devices.feedIn': 'Feed-in',
    'devices.solarOrBattery': 'Solar or Battery',
    'devices.kind.solar': 'Solar',
    'devices.producedToday': 'Produced Today',
    'devices.notProducing': 'Not producing',
    'devices.kind.battery': 'Battery',
    'devices.batteryLevel': 'Battery Level',
    'devices.charging': 'Charging',
    'devices.evCharger': 'EV & Charger',
    'devices.kind.ev': 'EV',
    'devices.notCharging': 'Not Charging',
    'devices.smartHvac': 'Smart HVAC',
    'devices.kind.hvac': 'HVAC',
    'devices.currentTemp': 'Current Temperature',
    'devices.off': 'Off',
    'battery.title': 'Battery',
    'battery.charging': 'Charging',
    'battery.level': 'Battery Level',
    'battery.capacity': 'Battery Capacity',
    'battery.chargeRate': 'Charge Rate',
    'battery.statistics': 'Statistics',
    'battery.modes': 'Modes',
    'battery.neogridDesc': 'Prioritizes charging with solar surplus. Enables intelligent grid charging. Save money with credits.',
    'battery.solarOnly': 'Solar Only',
    'battery.solarOnlyDesc': 'Charges during solar surplus and delivers power when solar production is insufficient.',
    'stats.title': 'Statistics',
    'stats.date': '21 June',
    'stats.cost': 'Cost',
    'stats.avgUnitPrice': 'Avg unit price',
    'stats.chargedTotal': 'Charged 20 kWh in total',
    'stats.chargingInsights': 'Charging insights',
    'stats.chargeAxis': 'Charge, kWh',
    'stats.batteryAxis': 'Battery, %',
    'stats.dischargeLabel': 'Discharge, kWh',
    'stats.legendSolar': 'Solar', 'stats.legendGrid': 'Grid', 'stats.legendHousehold': 'Household',
    'stats.batteryLevel': 'Battery level',
    'stats.day': 'Day',
  },
  de: {
    'home.consumption.title': 'Ihr Verbrauch',
    'home.month.jun': 'Jun', 'home.month.jul': 'Jul', 'home.month.aug': 'Aug',
    'home.month.sep': 'Sep', 'home.month.oct': 'Okt', 'home.month.nov': 'Nov',
    'home.consumption.legendConsumption': 'Verbrauch',
    'home.consumption.legendPayment': 'Monatlicher Abschlag',
    'home.consumption.addMeter': 'Zählerstand hinzufügen',
    'home.consumption.viewMeter': 'Zählerstände ansehen',
    'home.tariff.title': 'SimplyDynamic, Die klügere Wahl',
    'home.tariff.fixed': 'Festpreis',
    'home.tariff.dynamic': 'Dynamischer Tarif',
    'home.tariff.copy': 'Wusstest du, dass du bis zu <b>35%</b> sparen kannst, wenn du zum <b>SimplyDynamic</b> Tarif wechselst? Du brauchst nur einen Smart Meter, den Ostrom dir gerne bestellen hilft.',
    'home.tariff.learnMore': 'Mehr erfahren',
    'home.payments.title': 'Zahlungen',
    'home.payments.caption': 'Rechnung letzter Monat',
    'home.co2.title': 'CO₂ gespart',
    'home.co2.caption': 'kg CO₂',
    'home.wallet.title': 'Wallet',
    'home.wallet.share': 'Empfehlungscode teilen',
    'home.wallet.invoiceCredit': 'Rechnungsguthaben',
    'home.wallet.storeCredit': 'Store-Guthaben',
    'home.extras.perksTitle': 'Partner-Vorteile',
    'home.extras.metersTitle': 'Smart Meter',
    'home.extras.guaranteeTitle': 'Preisgarantie',
    'home.extras.body': 'Gestalte mit uns eine nachhaltige Zukunft und genieße exklusive Vorteile unserer Partner.',
    'nav.home': 'Startseite', 'nav.devices': 'Geräte', 'nav.wallet': 'Wallet',
    'nav.store': 'Store', 'nav.more': 'Mehr', 'nav.rewards': 'Prämien',
    'devices.title': 'Geräte',
    'devices.now': 'Jetzt',
    'devices.solarStatistics': 'Solar-Statistik',
    'devices.energyMeter': 'Energiezähler',
    'devices.energyMeterHint': 'Der Hausverbrauch ist ein berechneter Wert und kann leichte Ungenauigkeiten aufweisen.\n              ' + HINT_ICON,
    'devices.kind.meter': 'Zähler',
    'devices.householdPower': 'Hausverbrauch',
    'devices.feedIn': 'Einspeisung',
    'devices.solarOrBattery': 'Solar oder Batterie',
    'devices.kind.solar': 'Solar',
    'devices.producedToday': 'Heute erzeugt',
    'devices.notProducing': 'Erzeugt nicht',
    'devices.kind.battery': 'Batterie',
    'devices.batteryLevel': 'Batteriestand',
    'devices.charging': 'Lädt',
    'devices.evCharger': 'E-Auto & Ladegerät',
    'devices.kind.ev': 'E-Auto',
    'devices.notCharging': 'Lädt nicht',
    'devices.smartHvac': 'Smartes Heizen',
    'devices.kind.hvac': 'Heizung',
    'devices.currentTemp': 'Aktuelle Temperatur',
    'devices.off': 'Aus',
    'battery.title': 'Batterie',
    'battery.charging': 'Lädt',
    'battery.level': 'Batteriestand',
    'battery.capacity': 'Batteriekapazität',
    'battery.chargeRate': 'Laderate',
    'battery.statistics': 'Statistik',
    'battery.modes': 'Modi',
    'battery.neogridDesc': 'Priorisiert das Laden mit Solarüberschuss. Ermöglicht intelligentes Netzladen. Spare Geld mit Credits.',
    'battery.solarOnly': 'Nur Solar',
    'battery.solarOnlyDesc': 'Lädt bei Solarüberschuss und liefert Strom, wenn die Solarproduktion nicht ausreicht.',
    'stats.title': 'Statistik',
    'stats.date': '21. Juni',
    'stats.cost': 'Kosten',
    'stats.avgUnitPrice': 'Ø Strompreis',
    'stats.chargedTotal': 'Insgesamt 20 kWh geladen',
    'stats.chargingInsights': 'Ladeeinblicke',
    'stats.chargeAxis': 'Laden, kWh',
    'stats.batteryAxis': 'Batterie, %',
    'stats.dischargeLabel': 'Entladen, kWh',
    'stats.legendSolar': 'Solar', 'stats.legendGrid': 'Netz', 'stats.legendHousehold': 'Haushalt',
    'stats.batteryLevel': 'Batteriestand',
    'stats.day': 'Tag',
  },
};

function translateStatic(lang) {
  lang = lang === 'de' ? 'de' : 'en';
  document.documentElement.lang = lang;
  const dict = I18N[lang] || I18N.en;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (dict[key] !== undefined) el.textContent = dict[key];
  });
  document.querySelectorAll('[data-i18n-html]').forEach((el) => {
    const key = el.getAttribute('data-i18n-html');
    if (dict[key] !== undefined) el.innerHTML = dict[key];
  });
}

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
