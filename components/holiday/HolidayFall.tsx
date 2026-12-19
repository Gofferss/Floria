import type { HolidayLook } from "@/lib/holidays";

// ================================================================
// То, что летит по экрану: снег, сердечки, лепестки, листья.
//
// Только CSS, без скриптов и холста: на слабом телефоне это пара десятков
// слоёв, которые двигает видеокарта. Места и скорости посчитаны формулой, а
// не случаем, — иначе сервер и браузер нарисовали бы разное. У кого в
// системе отключена анимация, частицы просто лежат на месте (globals.css).
// ================================================================

const COUNT: Record<HolidayLook, number> = { winter: 46, romance: 18, spring: 20, autumn: 16 };

/** Предсказуемая «случайность» от 0 до 1. */
const rnd = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const SHAPES: Record<Exclude<HolidayLook, "winter">, { path: string; colors: string[] }> = {
  romance: {
    path: "M12 21C5 15.5 2 12 2 8a5 5 0 0 1 10-1.6A5 5 0 0 1 22 8c0 4-3 7.5-10 13Z",
    colors: ["#FFD3DC", "#F79BB0", "#E0526F"],
  },
  spring: { path: "M12 2c5 3.5 7 8 5.5 13-.9 3-3 5.4-5.5 7-2.5-1.6-4.6-4-5.5-7C5 10 7 5.5 12 2Z", colors: ["#F7C6D9", "#FBE3A0", "#D9C2F3"] },
  autumn: { path: "M12 2c1.5 4 6 4.5 7 9-.5 5-4 7-6.4 7.4L12.4 22h-.8l-.2-3.6C9 18 5.5 16 5 11c1-4.5 5.5-5 7-9Z", colors: ["#E0A33B", "#C8643A", "#B98A2B"] },
};

export function HolidayFall({ look }: { look: HolidayLook }) {
  return (
    <div className="holiday-fall pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {Array.from({ length: COUNT[look] }, (_, i) => {
        const depth = rnd(i, 1); // 0 — далеко, 1 — близко
        const size = look === "winter" ? 2.5 + depth * 6 : 11 + depth * 13;
        const time = look === "winter" ? 17 - depth * 8 : 20 - depth * 7;
        const style = {
          left: `${(rnd(i, 2) * 100).toFixed(2)}%`,
          width: `${size.toFixed(1)}px`,
          height: `${size.toFixed(1)}px`,
          opacity: (0.35 + depth * 0.55).toFixed(2),
          animationDuration: `${time.toFixed(1)}s`,
          animationDelay: `-${(rnd(i, 3) * time).toFixed(1)}s`,
          "--drift": `${((rnd(i, 4) - 0.5) * 140).toFixed(0)}px`,
          "--spin": look === "winter" ? "0deg" : `${((rnd(i, 5) - 0.5) * 540).toFixed(0)}deg`,
          "--rest": `${(rnd(i, 6) * 96).toFixed(1)}%`,
        } as React.CSSProperties;

        if (look === "winter") {
          return <span key={i} className={`holiday-bit rounded-full bg-white ${depth < 0.35 ? "blur-[1px]" : ""}`} style={style} />;
        }
        const { path, colors } = SHAPES[look];
        return (
          <svg key={i} viewBox="0 0 24 24" className="holiday-bit" style={{ ...style, color: colors[i % colors.length] }}>
            <path d={path} fill="currentColor" />
          </svg>
        );
      })}
    </div>
  );
}
