const navSymbols = {
  home: '<path d="m3 10 9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  classes: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M10 9v11"/>',
  coverage: '<path d="M4 8h16m-4-4 4 4-4 4m4 4H4m4-4-4 4 4 4"/>',
  session: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  teaching: '<path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zm0 0v14"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m5 9v-2a4 4 0 0 0-3-4"/>',
  tools: '<path d="M5 8V4m0 16v-8m7 8v-4m0-4V4m7 16v-9m0-4V4M2 8h6m1 8h6m1-9h6"/>',
  sheet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h6"/>',
  map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zm6-2v16m6-14v16"/>',
  printer: '<path d="M6 8V3h12v5M6 17H3v-7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7h-3"/><path d="M6 14h12v7H6zm11-3h1"/>',
  check: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 12 3 3 5-6"/>',
  device: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10 17h4"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M9 2h6m-3 7v5l3 2"/>',
  caret: '<path d="m5 9 7 7 7-7"/>'
};
function topIcon(name, size = 18, className = '') {
  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${navSymbols[name]}</svg>`;
}

const topGroups = {
  session: {
    name: 'Session',
    summary: 'Set up swim sessions and keep classes, rosters and results in order.',
    entries: [
      ['manage', 'session', 'Edit the session schedule and class assignments.'],
      ['schematic', 'map', 'See how classes fit across pool time and lanes.'],
      ['rosters', 'people', 'Review swimmer lists and class assignments.'],
      ['results', 'check', 'Record attendance and review swimmer progress.'],
      ['planning', 'classes', 'Prepare class offerings for the next session.']
    ]
  },
  teaching: {
    name: 'Teaching',
    summary: 'Prepare lessons, track progress and share feedback with swimmers.',
    entries: [
      ['lessons', 'teaching', 'Build lesson plans for upcoming classes.'],
      ['library', 'classes', 'Browse activities by swimming skill.'],
      ['cards', 'check', 'Prepare, review and update swimmer report cards.'],
      ['notes', 'sheet', 'Keep track of swimmer and class observations.'],
      ['results', 'check', 'Take attendance and record class results.'],
      ['print', 'printer', 'Print teaching materials and class sheets.'],
      ['coverage', 'coverage', 'Find an instructor to cover a class.'],
      ['devices', 'device', 'Export class information for deck devices.']
    ]
  },
  people: {
    name: 'People',
    summary: 'Manage access and coordinate with instructors and teams.',
    entries: [
      ['staff', 'people', 'View staff roles and instructor assignments.'],
      ['teams', 'classes', 'Manage team membership and invitations.'],
      ['requests', 'sheet', 'See which instructors families requested.']
    ]
  },
  tools: {
    name: 'Tools',
    summary: 'Prepare paperwork, tablet files and program schedules.',
    entries: [
      ['print', 'printer', 'Print rosters and attendance sheets.'],
      ['devices', 'device', 'Download session files for deck devices.'],
      ['tools', 'session', 'Review staffing and plan program schedules.']
    ]
  }
};

let topOpen = null;
const topCurrent = id => page === id ? ' aria-current="page"' : '';
function topDirect(id, icon) {
  return `<button type="button" class="top-item" data-go="${id}"${topCurrent(id)}>${topIcon(icon)}${labels[id]}</button>`;
}
function topTrigger(id, current) {
  const group = topGroups[id];
  const primaryGroup = { results: 'session', print: 'tools', devices: 'tools', coverage: null };
  const isCurrent = typeof current === "boolean" ? current : (Object.hasOwn(primaryGroup, page) ? primaryGroup[page] === id : group.entries.some(([item]) => item === page));
  return `<button type="button" class="top-item${isCurrent ? ' top-parent-current' : ''}" id="top-trigger-${id}" data-top-trigger="${id}" aria-expanded="false" aria-controls="top-panel-${id}">${topIcon(id)}${group.name}${topIcon('caret', 13, 'top-caret')}</button>`;
}
function topDropdown(id) {
  const group = topGroups[id];
  return `<section class="top-dropdown" id="top-panel-${id}" aria-labelledby="top-trigger-${id}" hidden>
    <div class="top-intro">
      <span class="top-intro-icon">${topIcon(id, 21)}</span>
      <h2>${group.name}</h2>
      <p>${group.summary}</p>
    </div>
    <div class="top-links">
      ${group.entries.map(([item, icon, description]) => `<button type="button" class="top-link" data-go="${item}"${topCurrent(item)}><span class="top-link-icon">${topIcon(icon, 17)}</span><span><strong>${labels[item]}</strong><small>${description}</small></span></button>`).join('')}
    </div>
  </section>`;
}
function topToggle(id, focusTarget) {
  const previous = topOpen;
  topOpen = id;
  for (const key of [previous, id]) {
    if (!key) continue;
    document.getElementById(`top-trigger-${key}`).setAttribute('aria-expanded', String(key === id));
    document.getElementById(`top-panel-${key}`).hidden = key !== id;
  }
  if (focusTarget === 'trigger') document.getElementById(`top-trigger-${previous}`)?.focus();
  if (id && focusTarget === 'first') document.querySelector(`#top-panel-${id} button`).focus();
  if (id && focusTarget === 'last') document.querySelector(`#top-panel-${id} button:last-child`).focus();
}
document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-top-trigger]');
  if (trigger) {
    const id = trigger.dataset.topTrigger;
    topToggle(id === topOpen ? null : id, id === topOpen ? null : 'first');
  } else if (topOpen && !event.target.closest('.top-dropdown')) {
    topToggle(null);
  }
});
document.addEventListener('focusin', event => {
  if (topOpen && !event.target.closest(`#top-panel-${topOpen}, #top-trigger-${topOpen}`)) topToggle(null);
});
document.addEventListener('keydown', event => {
  const trigger = event.target.closest('[data-top-trigger]');
  if (event.key === 'Escape' && topOpen) {
    event.preventDefault();
    topToggle(null, 'trigger');
  } else if (trigger && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    topToggle(trigger.dataset.topTrigger, event.key === 'ArrowDown' ? 'first' : 'last');
  } else if (topOpen && event.target.closest('.top-dropdown') && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const links = Array.from(document.querySelectorAll(`#top-panel-${topOpen} button`));
    const offset = event.key === 'ArrowDown' ? 1 : -1;
    const next = (links.indexOf(event.target) + offset + links.length) % links.length;
    const target = event.key === 'Home' ? links[0] : event.key === 'End' ? links.at(-1) : links[next];
    target.focus();
  }
});
window.addEventListener('navchange', () => { topOpen = null; });
