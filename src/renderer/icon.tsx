import type { ReactNode, SVGProps } from "react";

export type IconName =
  | "arrow-left"
  | "arrow-right"
  | "bookmark"
  | "check"
  | "chevron-down"
  | "close"
  | "command"
  | "compass"
  | "canvas"
  | "dashboard"
  | "desktop"
  | "edit"
  | "file"
  | "filter"
  | "folder"
  | "globe"
  | "grid"
  | "home"
  | "inbox"
  | "library"
  | "lock"
  | "more"
  | "plus"
  | "papers"
  | "reload"
  | "search"
  | "settings"
  | "sun"
  | "moon"
  | "move"
  | "leaf"
  | "apps"
  | "sparkle"
  | "calendar"
  | "timer"
  | "queue"
  | "trash"
  | "image"
  | "layers"
  | "cursor"
  | "hand"
  | "text"
  | "link"
  | "undo"
  | "redo"
  | "eye"
  | "eye-off"
  | "unlock"
  | "camera"
  | "fit"
  | "minus"
  | "frame"
  | "arrow-up"
  | "arrow-down"
  | "connect"
  | "pin"
  | "target"
  | "list"
  | "panel-left"
  | "panel-right"
  | "panel-top"
  | "panel-bottom"
  | "square-dashed";

const paths: Record<IconName, ReactNode> = {
  "panel-left": (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
      <path d="M5.8 8h1.6M5.8 11h1.6" />
    </>
  ),
  "panel-right": (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M14.5 4.5v15" />
      <path d="M16.6 8h1.6M16.6 11h1.6" />
    </>
  ),
  "panel-top": (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 9.5h17" />
    </>
  ),
  "panel-bottom": (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 14.5h17" />
    </>
  ),
  "square-dashed": (
    <path d="M6 4.5H5A1.5 1.5 0 0 0 3.5 6v1M10 4.5h4M18 4.5h1A1.5 1.5 0 0 1 20.5 6v1M20.5 10.5v3M20.5 17v1a1.5 1.5 0 0 1-1.5 1.5h-1M14 19.5h-4M6 19.5H5A1.5 1.5 0 0 1 3.5 18v-1M3.5 13.5v-3" />
  ),
  "arrow-left": <path d="m15 18-6-6 6-6" />,
  "arrow-right": <path d="m9 18 6-6-6-6" />,
  bookmark: <path d="M6 4.8A1.8 1.8 0 0 1 7.8 3h8.4A1.8 1.8 0 0 1 18 4.8V21l-6-3.6L6 21Z" />,
  check: <path d="m5 12.5 4.2 4.2L19 7" />,
  "chevron-down": <path d="m7 10 5 5 5-5" />,
  close: <path d="m7 7 10 10M17 7 7 17" />,
  command: (
    <path d="M9 6V4.5a2.5 2.5 0 1 0-2.5 2.5H18M15 18v1.5a2.5 2.5 0 1 0 2.5-2.5H6M6 7a2.5 2.5 0 1 0 0 5h12a2.5 2.5 0 1 0 0 5H6" />
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.8 8.2-2.1 5.5-5.5 2.1 2.1-5.5Z" />
      <circle cx="12" cy="12" r=".8" fill="currentColor" stroke="none" />
    </>
  ),
  canvas: (
    <>
      <rect x="3.5" y="3.5" width="6" height="6" rx="1.4" />
      <rect x="14.5" y="14.5" width="6" height="6" rx="1.4" />
      <circle cx="17.5" cy="6.5" r="2.5" />
      <path d="M9.5 6.5H15M17.5 9v5.5M9.2 9.2l5.6 5.6" />
    </>
  ),
  dashboard: (
    <>
      <path d="M4 11V5a1 1 0 0 1 1-1h5v7ZM14 4h5a1 1 0 0 1 1 1v10h-6ZM4 15h6v5H5a1 1 0 0 1-1-1Z" />
      <path d="M14 19h6" />
    </>
  ),
  desktop: <path d="M4 5h16v11H4zM9 20h6M12 16v4" />,
  edit: <path d="M4 20h4l11-11-4-4L4 16v4ZM13.5 6.5l4 4" />,
  file: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path className="icon-paper-corner" d="M14 3v5h5" />
      <path className="icon-paper-lines" d="M9 13h6M9 17h6" />
    </>
  ),
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  folder: <path d="M3.5 6.5h6l2-2h9v15h-17z" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  grid: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
  home: <path d="m3 11 9-8 9 8M5.5 9.5V21h13V9.5M9.5 21v-7h5v7" />,
  inbox: (
    <>
      <path d="M5.5 5h13l2 8.5v5A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5v-5Z" />
      <path className="icon-inbox-item" d="M3.5 13.5h5l1.5 2h4l1.5-2h5" />
    </>
  ),
  library: <path d="M5 4h3v16H5zM10.5 4h3v16h-3zM16 5l3-1 4 15-3 1z" />,
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="19" cy="12" r="1" fill="currentColor" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  papers: (
    <>
      <path className="icon-paper-back" d="M4 7v14h10" />
      <path className="icon-paper-middle" d="M7 5v14h10" />
      <path d="M10 3h6l4 4v10H10zM16 3v4h4M13 11h4M13 14h4" />
    </>
  ),
  reload: <path d="M20 7v5h-5M4 17v-5h5M6.1 8A7 7 0 0 1 18.8 9.5M17.9 16A7 7 0 0 1 5.2 14.5" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M20.5 15.7A8.5 8.5 0 0 1 8.3 3.5 8.5 8.5 0 1 0 20.5 15.7Z" />,
  move: <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />,
  leaf: (
    <>
      <path d="M20 4C11 4 5 8.4 5 14.4 5 18 7.8 20 11.2 20 17.2 20 20 13.8 20 4Z" />
      <path d="M4 21c3.2-5 7.1-8.6 12.8-12" />
    </>
  ),
  apps: (
    <>
      <path d="M8 3.5h8M12 3.5v3M7 9.5h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3Z" />
      <path d="M8 13v4M6 15h4M15.5 14h.01M17.5 16h.01" />
    </>
  ),
  sparkle: (
    <path d="m12 2 1.2 4.2L17 8l-3.8 1.8L12 14l-1.2-4.2L7 8l3.8-1.8ZM5 14l.7 2.3L8 17l-2.3.7L5 20l-.7-2.3L2 17l2.3-.7ZM19 14l.6 1.8 1.9.7-1.9.7L19 19l-.6-1.8-1.9-.7 1.9-.7Z" />
  ),
  calendar: (
    <>
      <rect className="icon-calendar-page" x="3.5" y="5.5" width="17" height="15" rx="2" />
      <path d="M8 3v5M16 3v5M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" />
    </>
  ),
  timer: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M9 2h6M12 5V2M17.7 7.3 19 6M12 9v4l2.6 1.6" />
    </>
  ),
  queue: (
    <>
      <path d="M5 5h14M5 10h10M5 15h7" />
      <path d="m15 15 2.5 2.5L21 14" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" />
    </>
  ),
  image: (
    <>
      <path d="M4 5.5h16v13H4z" />
      <path d="m4 15.5 4.5-4.5 4 4 2.5-2.5 5 5" />
      <circle cx="15.5" cy="9.5" r="1.4" />
    </>
  ),
  layers: <path d="m12 4 8 4.5-8 4.5-8-4.5Z M4 13l8 4.5 8-4.5M4 17l8 4.5 8-4.5" />,
  cursor: <path d="M5 4l14 6.5-6 1.8-1.8 6z" />,
  hand: (
    <path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5.5v-1a1.5 1.5 0 0 1 3 0V11m0-4a1.5 1.5 0 0 1 3 0v6.5c0 3.6-2.4 6.5-6 6.5-2.6 0-4-1.2-5.4-3.4L4 13.4a1.4 1.4 0 0 1 2.2-1.6L8 13.5" />
  ),
  text: <path d="M5 6V4h14v2M12 4v16M9 20h6" />,
  link: (
    <path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1.5 1.5M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1.5-1.5" />
  ),
  undo: <path d="M9 14 4 9l5-5M4 9h9.5a5.5 5.5 0 0 1 0 11H11" />,
  redo: <path d="m15 14 5-5-5-5M20 9h-9.5a5.5 5.5 0 0 0 0 11H13" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  "eye-off": (
    <path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3.2 3.8M6.6 6.8A16 16 0 0 0 2.5 12S6 18 12 18c1.6 0 3-.4 4.3-1M9.9 9.9a2.9 2.9 0 0 0 4.1 4.1" />
  ),
  unlock: <path d="M6 11h12v9H6zM8.5 11V7.5A3.5 3.5 0 0 1 15 6" />,
  camera: (
    <>
      <path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.2" />
    </>
  ),
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 9h6v6H9z" />,
  minus: <path d="M5 12h14" />,
  frame: <path d="M7 3v18M17 3v18M3 7h18M3 17h18" />,
  "arrow-up": <path d="m6 15 6-6 6 6" />,
  "arrow-down": <path d="m6 9 6 6 6-6" />,
  connect: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M8 7.5c3 1 5 3.5 6 6.5l1 2.5" />
    </>
  ),
  pin: <path d="M9 3h6M10 3v6l-3 4h10l-3-4V3M12 13v8" />,
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" />
    </>
  ),
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
};

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-icon={name}
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
