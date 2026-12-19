import type { HolidayLook } from "@/lib/holidays";

/** Предмет игры: снежинка, сердечко, тюльпан, листик. Контур тёмный — видно и на белом, и на праздничном фоне. */
export function FindIcon({ look, className = "" }: { look: HolidayLook; className?: string }) {
  if (look === "winter") {
    return (
      <svg viewBox="0 0 48 48" className={className} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {[
          { width: 6, color: "#5E4A94" },
          { width: 3, color: "#E9F3FF" },
        ].map(({ width, color }) => (
          <g key={color} stroke={color} strokeWidth={width}>
            {[0, 60, 120].map((a) => (
              <path key={a} transform={`rotate(${a} 24 24)`} d="M24 4v40M18 8l6 6 6-6M18 40l6-6 6 6" />
            ))}
          </g>
        ))}
      </svg>
    );
  }
  if (look === "romance") {
    return (
      <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
        <path d="M24 42C10 31 5 24 5 16a10 10 0 0 1 19-4 10 10 0 0 1 19 4c0 8-5 15-19 26Z" fill="#E0526F" stroke="#8E1F3A" strokeWidth="2.5" />
        <path d="M12 18c0-4 2-6 5-6.5" stroke="#FFD3DC" strokeWidth="3" strokeLinecap="round" fill="none" />
      </svg>
    );
  }
  if (look === "spring") {
    return (
      <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
        <path d="M24 25v20" stroke="#4F8A4C" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M24 43c-9 0-13-6-13-14 7 1 12 6 13 14ZM24 43c9 0 13-6 13-14-7 1-12 6-13 14Z" fill="#6FAE6A" stroke="#3D6E3B" strokeWidth="1.5" />
        <path d="M12 6c4 1 6 3 8 5 1-4 2-6 4-9 2 3 3 5 4 9 2-2 4-4 8-5 2 13-3 22-12 22S10 19 12 6Z" fill="#EF6F98" stroke="#A23A62" strokeWidth="2" />
        <path d="M24 5c4 7 4 14 0 21-4-7-4-14 0-21Z" fill="#FBB4CB" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path
        d="M24 3c2 6 5 7 9 6-1 5 1 7 7 7-2 4-2 7 2 11-6 0-8 3-7 7-5-1-8 0-9 3h-4c-1-3-4-4-9-3 1-4-1-7-7-7 4-4 4-7 2-11 6 0 8-2 7-7 4 1 7 0 9-6Z"
        fill="#E08A3B"
        stroke="#8A4A17"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M24 12v33M24 24l-8-6M24 24l8-6M24 32l-7-4M24 32l7-4" stroke="#8A4A17" strokeWidth="2" strokeLinecap="round" fill="none" />
    </svg>
  );
}
