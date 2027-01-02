// SPDX-License-Identifier: GPL-3.0-or-later
// Small line icons drawn for the app, on a 24-unit square.
const PATHS = {
  back: 'M20 12H5M11 5.5L4.5 12l6.5 6.5',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9.5 9.5a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1.2-1.5 2.5M12 17.2v.1',
  exit: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
  language: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  eye: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  hidden:
    'M4 4l16 16M9.5 5.8A10 10 0 0 1 12 5.5c6.5 0 10 6.5 10 6.5a17 17 0 0 1-3.2 3.8M6 7.8A17 17 0 0 0 2 12s3.5 6.5 10 6.5a10 10 0 0 0 4.2-.9M9.9 9.9a3 3 0 0 0 4.2 4.2',
  arrived: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14',
  outside: 'M8 6h10v10M18 6L6 18',
  warning: 'M12 4L2.5 20h19zM12 10v4.5M12 17.2v.1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
}

export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
)
