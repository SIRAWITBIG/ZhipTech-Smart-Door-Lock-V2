const paths = {
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20m-15 5h2"/>',
  keypad: '<circle cx="5" cy="5" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="19" cy="5" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="19" r="1"/><circle cx="12" cy="19" r="1"/><circle cx="19" cy="19" r="1"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 7v5l3 2"/>',
  settings: '<path d="M12 2h-1l-.8 2.1-2 .8-2.1-.9L4 6.1l.9 2.1-.8 2L2 11v2l2.1.8.8 2-.9 2.1L6.1 20l2.1-.9 2 .8.8 2.1h2l.8-2.1 2-.8 2.1.9 2.1-2.1-.9-2.1.8-2 2.1-.8v-2l-2.1-.8-.8-2 .9-2.1L17.9 4l-2.1.9-2-.8L13 2z"/><circle cx="12" cy="12" r="3"/>',
  upload: '<path d="M7 17H6a4 4 0 1 1 .7-7.9 5.5 5.5 0 0 1 10.7 1.4A3.3 3.3 0 0 1 18 17h-1m-5 4v-8m-3 3 3-3 3 3"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-8h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19m0-14-1.4 1.4M6.4 17.6 5 19"/>',
  moon: '<path d="M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  logout: '<path d="M10 17l5-5-5-5m5 5H3m9-8h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7"/>',
  lock: '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V6a4 4 0 1 1 8 0v4"/>',
  unlock: '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 7.7-1.6"/>',
  timer: '<circle cx="12" cy="14" r="8"/><path d="M12 10v4h3M9 2h6m-3 0v4m6 2 2-2"/>',
  wifi: '<path d="M2 8.7a16 16 0 0 1 20 0M5 12.5a11 11 0 0 1 14 0m-11 3.8a6 6 0 0 1 8 0M12 20h.01"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  circleCheck: '<circle cx="12" cy="12" r="9.5"/><path d="m8 12 2.6 2.6L16 9"/>',
  circleX: '<circle cx="12" cy="12" r="9.5"/><path d="m9 9 6 6m-6 0 6-6"/>',
  activity: '<path d="M2 12h4l3-7 5 14 3-7h5"/>',
  stats: '<path d="M4 20v-5m5 5v-9m5 9V8m5 12V4"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4m-6 12v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  bulb: '<path d="M9 18h6m-5 4h4m-5-8a6 6 0 1 1 6 0c-1 .6-1 1.3-1 2h-4c0-.7 0-1.4-1-2Z"/>',
  volume: '<path d="M2 9h4l5-4v14l-5-4H2zm13 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  power: '<path d="M12 2v9M7 5a9 9 0 1 0 10 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18M8 6V3h8v3m3 0-1 15H6L5 6m5 4v7m4-7v7"/>',
  edit: '<path d="m14 5 5 5M4 20l4-1 12-12a2 2 0 0 0-3-3L5 16z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m10-2a8 8 0 0 0-13-4m-1 8a8 8 0 0 0 13 4"/>',
  map: '<path d="M20 10c0 5-8 10-8 10S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  telegram: '<path d="m22 3-7 18-4-8-8-4 19-6Zm0 0L11 13"/>',
  eye: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  eyeOff: '<path d="M3 3l18 18M10.5 6.1A10 10 0 0 1 12 6c6.4 0 10 6 10 6a13 13 0 0 1-2.3 2.9M6.6 6.6C3.7 8.5 2 12 2 12s3.6 6 10 6a9.9 9.9 0 0 0 5.4-1.6M10 10a2.8 2.8 0 0 0 4 4"/>',
};
export function icon(name, size = 22) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.info}</svg>`;
}

export function mechanismIcon(locked) {
  const shackle = locked ? 'M27 37V29a13 13 0 0 1 26 0v8' : 'M27 37V28a13 13 0 0 1 24-6';
  return `<svg class="lock-drawing" viewBox="0 0 80 80" aria-hidden="true"><path d="${shackle}" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><rect x="17" y="34" width="46" height="36" rx="7" fill="currentColor"/><path d="M40 44a5.8 5.8 0 0 0-2.7 10.9v6h5.4v-6A5.8 5.8 0 0 0 40 44Z" class="keyhole"/></svg>`;
}
