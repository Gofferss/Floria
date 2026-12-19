// Мелкие праздничные детали: колпак на логотип, бант, сугробы, гирлянда.
// Рисунки свои, в цветах студии: фиолетовый, золото и красная лента — как на
// новогодних карточках Floria в Telegram.

/** Колпак на углу логотипа — как на карточках студии. */
export function SantaHat({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 40" className={className} aria-hidden="true">
      <path d="M6 30C8 14 18 4 31 5c8 .6 12.5 7 13 17-3-5.5-6.5-8-10-8 3 4 4.5 9 4.5 15Z" fill="#A51D24" />
      <path d="M31 5c8 .6 12.5 7 13 17-3-5.5-6.5-8-10-8-1.5-3.5-3-6.5-3-9Z" fill="#7F1219" />
      <rect x="2" y="27" width="40" height="9.5" rx="4.75" fill="#fff" stroke="#E4DCEF" strokeWidth=".8" />
      <circle cx="43" cy="24" r="4.6" fill="#fff" stroke="#E4DCEF" strokeWidth=".8" />
    </svg>
  );
}

/** Атласный бант на среднем фото — букет как подарок. */
export function Bow({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 120" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="bow-a" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#E2474F" />
          <stop offset=".55" stopColor="#A51D24" />
          <stop offset="1" stopColor="#6E0F15" />
        </linearGradient>
        <linearGradient id="bow-b" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#E2474F" />
          <stop offset=".55" stopColor="#A51D24" />
          <stop offset="1" stopColor="#6E0F15" />
        </linearGradient>
      </defs>
      <path d="M74 52C66 74 52 96 34 114l20-5 9 9c12-20 18-42 19-64Z" fill="url(#bow-a)" />
      <path d="M86 52c8 22 22 44 40 62l-20-5-9 9C85 98 79 76 78 54Z" fill="url(#bow-b)" />
      <path d="M80 46C62 16 30 2 12 10-2 17 2 58 18 66c18 8 46-4 62-20Z" fill="url(#bow-a)" />
      <path d="M80 46c18-30 50-44 68-36 14 7 10 48-6 56-18 8-46-4-62-20Z" fill="url(#bow-b)" />
      <path d="M74 44C58 28 38 22 24 26c-8 3-6 24 2 28 12 5 34-2 48-10Z" fill="#5E0C12" opacity=".45" />
      <path d="M86 44c16-16 36-22 50-18 8 3 6 24-2 28-12 5-34-2-48-10Z" fill="#5E0C12" opacity=".45" />
      <rect x="67" y="32" width="26" height="28" rx="8" fill="#C22A32" />
      <path d="M73 35c-2 7-2 15 0 22M87 35c2 7 2 15 0 22" stroke="#7F1219" strokeWidth="1.5" fill="none" opacity=".6" />
    </svg>
  );
}

/** Нижний край праздничного блока: сугроб зимой, мягкая волна в остальное время. */
export function HeroEdge({ snow }: { snow: boolean }) {
  return (
    <>
      <Edge snow={snow} />
      {/* Дальше у страницы свой фон с переливами — без этого слоя был бы виден ровный шов. */}
      <div className="absolute inset-x-0 top-full h-28 bg-gradient-to-b from-[#F7F4FC] to-transparent" aria-hidden="true" />
    </>
  );
}

function Edge({ snow }: { snow: boolean }) {
  return snow ? (
    <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="absolute inset-x-0 -bottom-px z-10 h-14 w-full sm:h-20 lg:h-24" aria-hidden="true">
      <path d="M0 62c120-40 250-46 390-18s240 40 380 10 250-56 380-34 200 40 290 26v74H0Z" fill="#E6DAF6" />
      <path d="M0 84c150-34 280-30 430-8s260 22 400-6 260-34 370-14 170 26 240 16v48H0Z" fill="#F7F4FC" />
    </svg>
  ) : (
    <svg viewBox="0 0 1440 90" preserveAspectRatio="none" className="absolute inset-x-0 -bottom-px z-10 h-10 w-full sm:h-16" aria-hidden="true">
      <path d="M0 50c240 50 480 50 720 18s480-40 720 6v16H0Z" fill="#F7F4FC" />
    </svg>
  );
}

/** Снег на кромке подвала: верх и низ волной, чтобы лёг на любой фон страницы. */
export function FooterSnow() {
  return (
    <svg viewBox="0 0 1440 64" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -top-6 h-11 w-full sm:-top-7 sm:h-16" aria-hidden="true">
      <path d="M0 18.4Q60 18.1 90 16.2Q120 14.4 150 13.6Q180 12.7 210 13.0Q240 13.2 270 12.4Q300 11.6 330 9.8Q360 7.9 390 7.8Q420 7.7 450 10.6Q480 13.6 510 17.0Q540 20.4 570 20.4Q600 20.4 630 17.0Q660 13.5 690 10.6Q720 7.6 750 7.7Q780 7.9 810 9.8Q840 11.6 870 12.4Q900 13.3 930 13.0Q960 12.8 990 13.6Q1020 14.4 1050 16.2Q1080 18.1 1110 18.2Q1140 18.3 1170 15.4Q1200 12.4 1230 9.0Q1260 5.6 1290 5.6Q1320 5.6 1350 9.0Q1380 12.5 1410 15.4L1440 18.4L1440 51.4Q1410 44.0 1395 39.5Q1380 35.0 1365 34.4Q1350 33.8 1335 37.7Q1320 41.6 1305 45.7Q1290 49.9 1275 50.7Q1260 51.6 1245 50.2Q1230 48.9 1215 48.0Q1200 47.1 1185 46.9Q1170 46.7 1155 45.9Q1140 45.1 1125 43.9Q1110 42.7 1095 42.1Q1080 41.5 1065 41.4Q1050 41.3 1035 40.9Q1020 40.5 1005 41.0Q990 41.5 975 44.5Q960 47.5 945 51.2Q930 54.9 915 55.2Q900 55.5 885 51.3Q870 47.1 855 42.4Q840 37.7 825 36.9Q810 36.0 795 38.3Q780 40.7 765 42.7Q750 44.8 735 45.3Q720 45.8 705 46.1Q690 46.5 675 47.4Q660 48.3 645 48.7Q630 49.0 615 48.5Q600 47.9 585 47.4Q570 46.8 555 46.2Q540 45.6 525 43.5Q510 41.5 495 38.9Q480 36.2 465 36.2Q450 36.1 435 40.3Q420 44.4 405 49.2Q390 54.1 375 54.8Q360 55.6 345 52.4Q330 49.2 315 46.0Q300 42.8 285 42.0Q270 41.3 255 41.7Q240 42.1 225 42.0Q210 41.8 195 41.7Q180 41.6 165 42.5Q150 43.3 135 44.4Q120 45.5 105 46.2Q90 46.9 75 47.9Q60 48.9 45 50.4Q30 51.9 15 51.6L0 51.4Z" fill="#fff" />
    </svg>
  );
}

/** Еловая гирлянда под шапкой; два слоя огоньков мигают по очереди. */
export function Garland() {
  return (
    <div className="holiday-garland pointer-events-none absolute inset-x-0 top-0 z-10" aria-hidden="true">
      <span className="holiday-garland-layer" style={{ backgroundImage: "url(/holiday/garland.webp)" }} />
      <span className="holiday-garland-layer holiday-lights" style={{ backgroundImage: "url(/holiday/lights-1.webp)" }} />
      <span className="holiday-garland-layer holiday-lights holiday-lights-2" style={{ backgroundImage: "url(/holiday/lights-2.webp)" }} />
    </div>
  );
}
