/** Line icons (24 px grid, 1.75 px stroke, current colour). */
const P: Record<string, string> = {
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4',
  locate: 'M12 2v4M12 18v4M2 12h4M18 12h4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
  layers: 'm12 3 9 5-9 5-9-5 9-5ZM3 13l9 5 9-5',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  play: 'M8 5.5v13l10.5-6.5L8 5.5Z',
  pause: 'M8.5 5v14M15.5 5v14',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5ZM14 3v5h5M9 13h6M9 17h4',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  // roads
  straight: 'M8 3v18M16 3v18M12 5v3M12 11v3M12 17v3',
  curve: 'M5 21C5 12 11 6 20 6M11 21c0-5 4-9 9-9',
  cross: 'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6',
  tee: 'M3 8h18M3 14h6v7M21 14h-6v7',
  roundabout: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 2v5M12 17v5M2 12h5M17 12h5',
  free: 'M4 18c4-10 6 4 10-4 2-4 1-8 6-9M4 18h.01',
  photo: 'M4 7h3l2-3h6l2 3h3v12H4V7ZM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  kerb: 'M3 16h8v-5h10M3 20h18',
  object: 'M12 21v-8M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM8 21h8',
  car: 'M3 16v-4l2-1 2.5-4.5h8L18.5 11l2.5 1v4h-2M9 16h6M3 16h2M5 16a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM15 16a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM5 11h13.5',
  person: 'M12 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8 13l2-4h4l2 4M10 9v6l-2 7M14 9v6l2 7M10 15h4',
  // crash
  path: 'M5 19h7a4 4 0 0 0 0-8h-1a4 4 0 0 1 0-8h8M16 0l3 3-3 3',
  skid: 'M7 3v5M7 11v5M7 19v2M16 3c0 7-2 10-2 18',
  skidAfter: 'M5 4c0 9 6 9 6 17M13 4c0 9 6 9 6 17',
  roll: 'M20 12a8 8 0 1 1-3-6.2M20 3v4h-4',
};
export type IconName = keyof typeof P;
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={P[name]} />
    </svg>
  );
}
