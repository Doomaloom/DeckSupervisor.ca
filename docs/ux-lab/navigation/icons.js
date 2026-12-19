const groupedIcons = {
  home: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  manage: '<path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4"/>',
  schematic: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14m6-14v14"/>',
  devices: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 17h4"/>',
  results: '<path d="M8 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3"/><rect x="8" y="2" width="8" height="5" rx="1"/><path d="m8 13 3 3 5-6"/>',
  rosters: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h.01M8 12h.01M8 16h.01m4-8h4m-4 4h4m-4 4h4"/>',
  print: '<path d="M7 8V3h10v5M7 17H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-3"/><path d="M7 14h10v7H7zm10-3h.01"/>',
  planning: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18m-13 5h3m2 0h3"/>',
  cards: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h4m-4 4h4m4-1 1.5 1.5L19 11"/>',
  notes: '<path d="M14 21H5V3h14v13zm0 0v-5h5M8 8h8m-8 4h6"/>',
  coverage: '<path d="M3 12h14m-3-4 4 4-4 4m7-12v16"/>',
  requests: '<path d="M4 5h16v11H9l-5 4zm4 5h8m-8 3h5"/>',
  tools: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  staff: '<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  teams: '<circle cx="9" cy="8" r="3"/><path d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 5a3 3 0 0 1 0 6m2 3a4 4 0 0 1 4 4v2"/>',
  account: '<path d="m9 6 6 6-6 6"/>',
  classes: '<path d="M4 5h16v11H4zm5 15h6m-3-4v4m-4-9h8"/>',
  lessons: '<path d="M5 3h14v18H5zm3 5h8m-8 4h8m-8 4h5"/>',
  library: '<path d="M3 4h5v16H3zm5 0h5v16H8zm6 2 4-2 5 14-5 2z"/>'
};

const groupedSections = [
  ['Run the session', ['manage', 'planning', 'schematic', 'rosters', 'results']],
  ['Teach classes', ['classes', 'lessons', 'library', 'cards', 'notes']],
  ['Coordinate staff', ['coverage', 'requests', 'staff', 'teams', 'tools']],
  ['Print & export', ['print', 'devices']]
];

function groupedIcon(id) {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.65" stroke-linecap="round"
    stroke-linejoin="round" aria-hidden="true">${groupedIcons[id]}</svg>`;
}

