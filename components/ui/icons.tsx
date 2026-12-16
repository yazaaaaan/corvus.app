// One consistent line-icon set (24px grid, 1.75 stroke, currentColor) used
// instead of emoji/text glyphs. Decorative by default; pass `label` to make an
// icon meaningful to screen readers.  Tags: UX-A11Y
import type { SVGProps } from 'react'

type IconProps = { className?: string; label?: string } & Omit<SVGProps<SVGSVGElement>, 'children'>

function make(paths: string[], { fill = false }: { fill?: boolean } = {}) {
  return function Icon({ className = 'size-4', label, ...rest }: IconProps) {
    return (
      <svg
        viewBox="0 0 24 24"
        className={className}
        fill={fill ? 'currentColor' : 'none'}
        stroke={fill ? 'none' : 'currentColor'}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        focusable="false"
        {...rest}
      >
        {paths.map((d) => <path key={d} d={d} />)}
      </svg>
    )
  }
}

export const IconCheck = make(['M5 12.5l4.5 4.5L19 7.5'])
export const IconCheckDouble = make(['M2.5 12.5L7 17l9.5-9.5', 'M11.5 15.5L13 17l9-9.5'])
export const IconPencil = make(['M4 20h4L19 9a2.1 2.1 0 00-3-3L5 17v3z', 'M14 7l3 3'])
export const IconTrash = make(['M4 7h16', 'M9 7V5h6v2', 'M6.5 7l1 12.5h9l1-12.5', 'M10 11v5', 'M14 11v5'])
export const IconTag = make(['M3 12V4h8l9 9-8 8-9-9z', 'M7.5 8.5h.01'])
export const IconLink = make(['M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1', 'M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1'])
export const IconPaperclip = make(['M20 11.5l-8.2 8.2a5 5 0 01-7.1-7.1L13 4.3a3.3 3.3 0 014.7 4.7l-8.3 8.3a1.7 1.7 0 01-2.4-2.4l7.6-7.6'])
export const IconBell = make(['M18 9a6 6 0 10-12 0c0 6.5-2.5 8.5-2.5 8.5h17S18 15.5 18 9', 'M13.7 21a2 2 0 01-3.4 0'])
export const IconMail = make(['M3.5 6h17v12h-17z', 'M3.5 7l8.5 6.5L20.5 7'])
export const IconCalendar = make(['M4 6h16v14H4z', 'M4 10h16', 'M8 3.5v4', 'M16 3.5v4'])
export const IconDownload = make(['M12 4v11', 'M7.5 10.5L12 15l4.5-4.5', 'M5 19.5h14'])
export const IconSun = make(['M12 16a4 4 0 100-8 4 4 0 000 8z', 'M12 2.5v2', 'M12 19.5v2', 'M4.6 4.6l1.4 1.4', 'M18 18l1.4 1.4', 'M2.5 12h2', 'M19.5 12h2', 'M4.6 19.4L6 18', 'M18 6l1.4-1.4'])
export const IconMoon = make(['M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z'])
export const IconMonitor = make(['M3.5 5h17v11h-17z', 'M9 20h6', 'M12 16v4'])
export function IconMore({ className = 'size-4', label }: { className?: string; label?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <circle cx="5.5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18.5" cy="12" r="1.7" />
    </svg>
  )
}
export const IconClose = make(['M6 6l12 12', 'M18 6L6 18'])
export const IconChevronDown = make(['M6.5 9.5L12 15l5.5-5.5'])
export const IconUndo = make(['M4 9h11a5 5 0 010 10h-3', 'M8 5L4 9l4 4'])
export const IconAlert = make(['M12 4l9 16H3l9-16z', 'M12 10v4', 'M12 17h.01'])
export const IconClock = make(['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M12 7.5V12l3 2'])
export const IconArrowUp = make(['M12 19V5', 'M6.5 10.5L12 5l5.5 5.5'])
export const IconHelp = make(['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M9.2 9.2a2.9 2.9 0 015.6.8c0 2-2.8 2.6-2.8 4', 'M12 17h.01'])
export const IconSend = make(['M4 12l16-8-6 16-2.5-6.5L4 12z'])
export const IconRefresh = make(['M20 11a8 8 0 00-14.3-4.9L4 8', 'M4 3.5V8h4.5', 'M4 13a8 8 0 0014.3 4.9L20 16', 'M20 20.5V16h-4.5'])

/** Corvus mark: a raven's head drawn as a C (public/brand/mark.svg). Inline
 *  SVG in currentColor, so it takes the text colour and never flashes. */
export function LogoMark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 256 256" aria-hidden="true" className={`inline-block shrink-0 ${className}`}>
      <path fill="currentColor" fillRule="evenodd" d="M189.5 74.3 L244 118 L152.8 105.1 A48 48 0 1 0 152.8 166.9 L189.5 197.7 A96 96 0 1 1 189.5 74.3 Z M125.6 66.5 a9 9 0 1 0 18 0 a9 9 0 1 0 -18 0 Z" />
    </svg>
  )
}
