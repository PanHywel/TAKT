import type { ReactNode } from 'react';

export type IconName =
  | 'play'
  | 'pause'
  | 'skip'
  | 'previous'
  | 'settings'
  | 'plus'
  | 'trash'
  | 'copy'
  | 'up'
  | 'down'
  | 'back'
  | 'sound'
  | 'mute'
  | 'edit'
  | 'home'
  | 'clock'
  | 'check'
  | 'flag'
  | 'drag'
  | 'voice'
  | 'star';

function iconPath(name: IconName): ReactNode {
  switch (name) {
    case 'play':
      return <path d="M8 5v14l11-7z" />;
    case 'pause':
      return (
        <>
          <rect x="6" y="5" width="4" height="14" rx="1" />
          <rect x="14" y="5" width="4" height="14" rx="1" />
        </>
      );
    case 'skip':
      return (
        <>
          <path d="M5 5v14l10-7z" />
          <rect x="16" y="5" width="3" height="14" rx="1" />
        </>
      );
    case 'previous':
      return (
        <>
          <rect x="5" y="5" width="3" height="14" rx="1" />
          <path d="M19 5v14l-10-7z" />
        </>
      );
    case 'settings':
      return (
        <path
          fillRule="evenodd"
          d="M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zm0 5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM10.3 3.5h3.4l.5 2.1 1.7.9 1.9-1 2.4 2.4-1 1.9.9 1.7 2.1.5v3.4l-2.1.5-.9 1.7 1 1.9-2.4 2.4-1.9-1-1.7.9-.5 2.1h-3.4l-.5-2.1-1.7-.9-1.9 1-2.4-2.4 1-1.9-.9-1.7-2.1-.5v-3.4l2.1-.5.9-1.7-1-1.9 2.4-2.4 1.9 1 1.7-.9z"
        />
      );
    case 'plus':
      return <path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" />;
    case 'trash':
      return (
        <path d="M7 8h10l-.8 12H7.8L7 8zm2-4h6l1 2h4v2H4V6h4l1-2zm1 5h2v8h-2V9zm4 0h2v8h-2V9z" />
      );
    case 'copy':
      return (
        <path d="M8 4h9a2 2 0 012 2v9h-2V6H8V4zm-3 4h9a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2v-8a2 2 0 012-2zm0 2v8h9v-8H5z" />
      );
    case 'up':
      return <path d="M12 6l7 8h-4v4H9v-4H5z" />;
    case 'down':
      return <path d="M12 18l-7-8h4V6h6v4h4z" />;
    case 'back':
      return <path d="M14.5 5L8 12l6.5 7h-2.8L5 12l6.7-7z" />;
    case 'sound':
      return (
        <path d="M4 9h4l5-4v14l-5-4H4V9zm12.5-.5a5 5 0 010 7l-1.4-1.4a3 3 0 000-4.2l1.4-1.4zm2.5-2.5a8 8 0 010 12l-1.4-1.4a6 6 0 000-9.2L19 6z" />
      );
    case 'mute':
      return (
        <path d="M4 9h4l5-4v14l-5-4H4V9zm12 1.5L18.5 8 20 9.5 17.5 12 20 14.5 18.5 16 16 13.5 13.5 16 12 14.5 14.5 12 12 9.5 13.5 8z" />
      );
    case 'edit':
      return (
        <path d="M4 17.2V20h2.8l8.3-8.3-2.8-2.8L4 17.2zM18.7 6.3a1 1 0 000-1.4l-1.6-1.6a1 1 0 00-1.4 0l-1.4 1.4 3 3 1.4-1.4z" />
      );
    case 'home':
      return <path d="M12 4l9 8h-3v7h-5v-5h-2v5H6v-7H3z" />;
    case 'clock':
      return <path d="M12 3a9 9 0 100 18 9 9 0 000-18zm1 4v5l4 2-1 1.7-5-2.5V7h2z" />;
    case 'check':
      return <path d="M9.2 16.2L4.8 11.8l-1.6 1.6 4.4 4.4L20.8 4.6 19.2 3z" />;
    case 'flag':
      return <path d="M5 4h2v17H5V4zm2 1h11l-2 4 2 4H7V5z" />;
    case 'drag':
      return (
        <path d="M9 5h2v2H9V5zm4 0h2v2h-2V5zM9 9h2v2H9V9zm4 0h2v2h-2V9zm-4 4h2v2H9v-2zm4 0h2v2h-2v-2zm-4 4h2v2H9v-2zm4 0h2v2h-2v-2z" />
      );
    case 'voice':
      return (
        <path d="M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zm-6 8h2a4 4 0 008 0h2a6 6 0 01-5 5.9V20h3v2H8v-2h3v-3.1A6 6 0 016 11z" />
      );
    case 'star':
      return <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.2 1 5.9L12 17l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />;
  }
}

export function Icon({
  name,
  size = 22,
  className,
}: {
  readonly name: IconName;
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      className={className}
    >
      {iconPath(name)}
    </svg>
  );
}
