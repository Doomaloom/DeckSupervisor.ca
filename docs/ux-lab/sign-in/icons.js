const paths = {
    arrow: 'M4 12h16m-7-7 7 7-7 7',
    back: 'M20 12H4m7 7-7-7 7-7',
    login: 'M3 12h13m-5-5 5 5-5 5M5 8V4h16v16H5v-4',
    home: 'M2 11 12 2l10 9M5 9v12h5v-7h4v7h5V9',
    people: 'M5 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 20v-2a6 5 0 0 1 12 0v2H2m13-16a3 3 0 1 1 0 6m2 3a5 5 0 0 1 5 5v2h-5',
    plus: 'M5 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 20v-2a6 5 0 0 1 12 0v2H2m13-11h7m-3.5-3.5v7',
    check: 'M4 12l5 5L20 6',
    mail: 'M2 5h20v14H2z M2 6l10 8 10-8',
    close: 'M5 5l14 14M5 19 19 5',
    menu: 'M3 6h18M3 12h18M3 18h18',
    moon: 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z',
    sun: 'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
    phone: 'M6 2h12v20H6zM11 19h2',
    restart: 'M4 5v6h6M4 11a8 8 0 1 1 2 7',
    upload: 'M12 16V2m-5 5 5-5 5 5M3 14v7h18v-7',
    download: 'M12 2v14m-5-5 5 5 5-5M3 14v7h18v-7',
    settings: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h4m4 0h10M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    calendar: 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h1m3 0h1m3 0h1M7 17h1m3 0h1',
    swap: 'M3 7h18l-4-4m4 14H3l4 4',
    report: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM9 12h6m-6 4h6',
    note: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6',
    print: 'M6 8V3h12v5M6 17H2V8h20v9h-4M6 13h12v8H6z',
    play: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M10 8l6 4-6 4z'
};

export function icon(name, size = 20) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
