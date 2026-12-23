/**
 * Lightweight technical SVG previews for each of the six print divisions.
 *
 * Using clean inline SVGs gives us:
 *  1. Instant load with zero external image requests or broken URLs.
 *  2. Authentic industrial print-house look (crop marks, bleed guides, specs).
 *  3. Crisp rendering on mobile, retina, and desktop displays.
 */

export default function DivisionArtwork({ variant, className = "" }) {
  switch (variant) {
    case "labels-stickers":
    case "label":
      return (
        <svg viewBox="0 0 360 220" className={`h-full w-full ${className}`} role="img" aria-label="Custom vinyl label preview">
          <rect width="360" height="220" fill="#ECE7DC" />
          {/* subtle bleed frame */}
          <rect x="34" y="28" width="292" height="164" fill="none" stroke="#5F8D6A" strokeWidth="1" strokeDasharray="5 4" />
          {/* crop marks */}
          <path d="M24 36H34M42 18V28M336 36H326M318 18V28M24 184H34M42 202V192M336 184H326M318 202V192" stroke="#0D0E1B" strokeOpacity="0.4" strokeWidth="1" />
          {/* die-cut sticker */}
          <rect x="52" y="46" width="256" height="128" rx="18" fill="#203230" />
          <rect x="64" y="58" width="232" height="104" rx="12" fill="none" stroke="#5F8D6A" strokeWidth="1.5" />
          <circle cx="96" cy="110" r="18" fill="#C87A3B" />
          <circle cx="96" cy="110" r="6" fill="#F4F0E8" />
          <text x="128" y="99" fill="#F4F0E8" fontSize="19" fontWeight="700" fontFamily="sans-serif">MONSOON</text>
          <text x="128" y="121" fill="#DDE7DF" fontSize="11" letterSpacing="2.4" fontFamily="monospace">MATTE VINYL · 90×60</text>
          <text x="128" y="141" fill="#C87A3B" fontSize="9.5" fontFamily="monospace">3MM BLEED · 300 DPI</text>
        </svg>
      );

    case "race-event-numbers":
    case "race-bib":
      return (
        <svg viewBox="0 0 360 220" className={`h-full w-full ${className}`} role="img" aria-label="Race bib number preview">
          <rect width="360" height="220" fill="#E8E1D2" />
          <rect x="56" y="26" width="248" height="168" rx="6" fill="#FBF9F5" stroke="#0D0E1B" strokeWidth="2" />
          {/* pin holes */}
          <circle cx="72" cy="42" r="4" fill="#D5CCB8" stroke="#0D0E1B" strokeOpacity="0.3" />
          <circle cx="288" cy="42" r="4" fill="#D5CCB8" stroke="#0D0E1B" strokeOpacity="0.3" />
          <circle cx="72" cy="178" r="4" fill="#D5CCB8" stroke="#0D0E1B" strokeOpacity="0.3" />
          <circle cx="288" cy="178" r="4" fill="#D5CCB8" stroke="#0D0E1B" strokeOpacity="0.3" />
          {/* header bar */}
          <rect x="56" y="54" width="248" height="26" fill="#0D0E1B" />
          <text x="180" y="71" textAnchor="middle" fill="#F4F0E8" fontSize="11" letterSpacing="2.5" fontWeight="600" fontFamily="monospace">DECCAN TRAIL 50K</text>
          {/* bib number */}
          <text x="180" y="142" textAnchor="middle" fill="#0D0E1B" fontSize="62" fontWeight="800" fontFamily="sans-serif">1042</text>
          {/* footer accent */}
          <rect x="86" y="156" width="188" height="18" rx="3" fill="#C87A3B" />
          <text x="180" y="168" textAnchor="middle" fill="#FFFFFF" fontSize="9.5" letterSpacing="1.6" fontWeight="600" fontFamily="monospace">CSV VARIABLE · TYVEK</text>
        </svg>
      );

    case "mtb-boards":
    case "mtb":
      return (
        <svg viewBox="0 0 360 220" className={`h-full w-full ${className}`} role="img" aria-label="MTB handlebar race board preview">
          <rect width="360" height="220" fill="#182321" />
          {/* grid */}
          <path d="M0 55H360M0 110H360M0 165H360M90 0V220M180 0V220M270 0V220" stroke="#F4F0E8" strokeOpacity="0.06" />
          {/* board shape */}
          <path d="M84 36H276L294 64L270 184H90L66 64L84 36Z" fill="#0D0E1B" stroke="#5F8D6A" strokeWidth="2.5" />
          {/* zip tie slots */}
          <rect x="108" y="47" width="22" height="5" rx="2.5" fill="#F4F0E8" fillOpacity="0.7" />
          <rect x="230" y="47" width="22" height="5" rx="2.5" fill="#F4F0E8" fillOpacity="0.7" />
          <rect x="100" y="62" width="160" height="24" rx="3" fill="#C87A3B" />
          <text x="180" y="78" textAnchor="middle" fill="#FFFFFF" fontSize="10.5" letterSpacing="2" fontWeight="700" fontFamily="monospace">ENDURO PRO</text>
          <text x="180" y="148" textAnchor="middle" fill="#F4F0E8" fontSize="58" fontWeight="800" fontFamily="sans-serif">407</text>
          <text x="180" y="170" textAnchor="middle" fill="#5F8D6A" fontSize="9.5" letterSpacing="1.8" fontFamily="monospace">3MM CORFLUTE</text>
        </svg>
      );

    case "stamps":
    case "stamp":
      return (
        <svg viewBox="0 0 360 220" className={`h-full w-full ${className}`} role="img" aria-label="Custom rubber stamp impression preview">
          <rect width="360" height="220" fill="#F0EBE0" />
          {/* outer stamp frame */}
          <g transform="rotate(-4 180 110)">
            <rect x="64" y="54" width="232" height="112" rx="8" fill="none" stroke="#203230" strokeWidth="4" />
            <rect x="74" y="64" width="212" height="92" rx="4" fill="none" stroke="#203230" strokeWidth="1.5" strokeDasharray="6 3" />
            <text x="180" y="96" textAnchor="middle" fill="#203230" fontSize="10.5" letterSpacing="3" fontWeight="700" fontFamily="monospace">APPROVED BY</text>
            <text x="180" y="126" textAnchor="middle" fill="#C87A3B" fontSize="26" fontWeight="800" fontFamily="sans-serif">KALA STUDIO</text>
            <text x="180" y="146" textAnchor="middle" fill="#203230" fontSize="9.5" letterSpacing="2" fontFamily="monospace">600 DPI LASER DIE</text>
          </g>
        </svg>
      );

    case "trophies":
    case "trophy":
      return (
        <svg viewBox="0 0 360 220" className={`h-full w-full ${className}`} role="img" aria-label="Custom acrylic and walnut trophy preview">
          <rect width="360" height="220" fill="#101222" />
          <circle cx="180" cy="112" r="78" fill="#203230" fillOpacity="0.65" />
          {/* acrylic plaque */}
          <path d="M138 38H222L236 154H124L138 38Z" fill="#F4F0E8" fillOpacity="0.1" stroke="#F4F0E8" strokeOpacity="0.65" strokeWidth="1.8" />
          <path d="M150 52H210L220 140H140L150 52Z" fill="none" stroke="#5F8D6A" strokeWidth="1" />
          <polygon points="180,68 188,84 205,86 192,98 195,114 180,106 165,114 168,98 155,86 172,84" fill="#C87A3B" />
          <text x="180" y="131" textAnchor="middle" fill="#F4F0E8" fontSize="10" letterSpacing="2" fontFamily="monospace">1ST PLACE</text>
          {/* walnut base */}
          <rect x="108" y="156" width="144" height="32" rx="4" fill="#7D4F2E" />
          <rect x="134" y="165" width="92" height="14" rx="2" fill="#E3C7A3" />
          <text x="180" y="175" textAnchor="middle" fill="#0D0E1B" fontSize="7.5" letterSpacing="1.4" fontWeight="700" fontFamily="monospace">APEX SUMMIT 2026</text>
        </svg>
      );

    case "laser-cut-work":
    case "laser":
    default:
      return (
        <svg viewBox="0 0 360 220" className={`h-full w-full ${className}`} role="img" aria-label="Laser-cut signage panel preview">
          <rect width="360" height="220" fill="#E5DEC9" />
          {/* laser cut panel */}
          <rect x="44" y="42" width="272" height="136" rx="10" fill="#0D0E1B" />
          {/* screw standoffs */}
          <circle cx="62" cy="60" r="6" fill="#C87A3B" />
          <circle cx="298" cy="60" r="6" fill="#C87A3B" />
          <circle cx="62" cy="160" r="6" fill="#C87A3B" />
          <circle cx="298" cy="160" r="6" fill="#C87A3B" />
          {/* inner geometric cut pattern */}
          <path d="M90 110H270" stroke="#5F8D6A" strokeWidth="1.2" strokeDasharray="4 4" />
          <text x="180" y="96" textAnchor="middle" fill="#F4F0E8" fontSize="22" letterSpacing="3.5" fontWeight="700" fontFamily="sans-serif">STUDIO 04</text>
          <text x="180" y="134" textAnchor="middle" fill="#5F8D6A" fontSize="10.5" letterSpacing="2.4" fontFamily="monospace">CO₂ LASER · ±0.1 MM</text>
        </svg>
      );
  }
}
