import type { ReactNode, SVGProps } from 'react';

interface IconMarkProps extends SVGProps<SVGSVGElement> {
  size?: number;
  filled?: boolean;
}

export function BookmarkMark({ size = 20, filled = false, ...props }: IconMarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M7.5 4.8c0-.9.7-1.6 1.6-1.6h5.8c.9 0 1.6.7 1.6 1.6v15l-4.5-2.7-4.5 2.7v-15Z" />
      {!filled && <path d="M10 7.5h4" />}
    </svg>
  );
}

export function GhostMark({ size = 20, ...props }: IconMarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M6.2 19V10.6a5.8 5.8 0 0 1 11.6 0V19l-2.3-1.5L13.8 19 12 17.5 10.2 19l-1.7-1.5L6.2 19Z" />
      <path d="M9.4 10.2h.1" />
      <path d="M14.5 10.2h.1" />
      <path d="M10 14.2c1.2.8 2.8.8 4 0" />
    </svg>
  );
}

function LineIcon({ size = 20, children, ...props }: IconMarkProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function StarMark({ filled = false, ...props }: IconMarkProps & { filled?: boolean }) {
  return (
    <LineIcon {...props}>
      <path
        fill={filled ? 'currentColor' : 'none'}
        d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.9-5.2-2.7-5.2 2.7 1-5.9-4.3-4.1 5.9-.9Z"
      />
    </LineIcon>
  );
}

export function PlayMark(props: IconMarkProps) {
  return <LineIcon {...props}><path d="m9 7 8 5-8 5V7Z" /></LineIcon>;
}

export function QueueMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <path d="M5 6h14M5 12h9M5 18h6" />
      <path d="m16 15 4 3-4 3v-6Z" />
    </LineIcon>
  );
}

export function LibraryMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </LineIcon>
  );
}

export function MoreMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <path d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth="3" />
    </LineIcon>
  );
}

export function CloseMark(props: IconMarkProps) {
  return <LineIcon {...props}><path d="m7 7 10 10M17 7 7 17" /></LineIcon>;
}

export function CheckMark(props: IconMarkProps) {
  return <LineIcon {...props}><path d="m6 12 4 4 8-9" /></LineIcon>;
}

export function PlusMark(props: IconMarkProps) {
  return <LineIcon {...props}><path d="M12 5v14M5 12h14" /></LineIcon>;
}

export function ChevronMark({ direction = 'down', ...props }: IconMarkProps & { direction?: 'up' | 'down' }) {
  return (
    <LineIcon {...props}>
      <path d={direction === 'up' ? 'm7 14 5-5 5 5' : 'm7 10 5 5 5-5'} />
    </LineIcon>
  );
}

export function VideoMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <path d="m10 9 5 3-5 3V9Z" />
    </LineIcon>
  );
}

export function SparkleMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <path d="M12 3.5c.7 3.2 2.3 4.8 5.5 5.5-3.2.7-4.8 2.3-5.5 5.5-.7-3.2-2.3-4.8-5.5-5.5 3.2-.7 4.8-2.3 5.5-5.5Z" />
      <path d="M18.5 15.5c.3 1.4 1.1 2.2 2.5 2.5-1.4.3-2.2 1.1-2.5 2.5-.3-1.4-1.1-2.2-2.5-2.5 1.4-.3 2.2-1.1 2.5-2.5Z" />
    </LineIcon>
  );
}

export function InfoMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </LineIcon>
  );
}

export function EditMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <path d="M4 20h4l11-11-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </LineIcon>
  );
}

export function TrashMark(props: IconMarkProps) {
  return (
    <LineIcon {...props}>
      <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" />
    </LineIcon>
  );
}
