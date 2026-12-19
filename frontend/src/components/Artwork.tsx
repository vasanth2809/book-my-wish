import { useState } from 'react';
import type { films } from '../lib/films';
import type { WishCategory } from '../types';

interface ArtworkProps {
  category: WishCategory;
  film?: (typeof films)[number];
  photoIndex: number;
  variant?: 'landscape' | 'portrait';
}

export function CinemaArtwork({ variant = 'landscape' }: { variant: 'landscape' | 'portrait' }) {
  const isPortrait = variant === 'portrait';
  return (
    <svg
      className="artwork-svg"
      viewBox={isPortrait ? '0 0 360 320' : '0 0 680 340'}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="Hyderabad film poster artwork with amber sun, skyline silhouette, and crossed projector beams"
    >
      <defs>
        <linearGradient id={`cinema-sky-${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1B1610" />
          <stop offset="55%" stopColor="#141312" />
          <stop offset="100%" stopColor="#101112" />
        </linearGradient>
        <radialGradient id={`cinema-sun-${variant}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFD27A" />
          <stop offset="52%" stopColor="#F5A623" />
          <stop offset="100%" stopColor="#C96F12" />
        </radialGradient>
        <linearGradient id={`beam-a-${variant}`} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#F5A623" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#F5A623" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`beam-b-${variant}`} x1="1" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#FAF8EF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FAF8EF" stopOpacity="0" />
        </linearGradient>
        <pattern
          id={`cinema-grid-${variant}`}
          width="28"
          height="28"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 28 0 L 0 0 0 28"
            fill="none"
            stroke="#FAF8EF"
            strokeOpacity="0.06"
            strokeWidth="1"
          />
        </pattern>
      </defs>

      {/* Base ink and subtle poster grid */}
      <rect width="100%" height="100%" fill={`url(#cinema-sky-${variant})`} />
      <rect width="100%" height="100%" fill={`url(#cinema-grid-${variant})`} />

      {/* Crossed projector beams */}
      {isPortrait ? (
        <g>
          <polygon points="35,320 110,320 360,40 270,0" fill={`url(#beam-a-${variant})`} />
          <polygon points="275,320 350,320 140,0 40,35" fill={`url(#beam-b-${variant})`} />
        </g>
      ) : (
        <g>
          <polygon points="210,340 315,340 680,10 560,0" fill={`url(#beam-a-${variant})`} />
          <polygon points="560,340 660,340 340,0 210,45" fill={`url(#beam-b-${variant})`} />
        </g>
      )}

      {/* Giant amber sun cropped boldly to the right */}
      <circle
        cx={isPortrait ? '252' : '500'}
        cy={isPortrait ? '156' : '168'}
        r={isPortrait ? '122' : '142'}
        fill={`url(#cinema-sun-${variant})`}
      />
      {/* Graphic poster scan bands inside the sun */}
      <g opacity="0.22" fill="#101112">
        <rect x={isPortrait ? '120' : '340'} y={isPortrait ? '206' : '226'} width="320" height="5" />
        <rect x={isPortrait ? '120' : '340'} y={isPortrait ? '220' : '242'} width="320" height="7" />
        <rect x={isPortrait ? '120' : '340'} y={isPortrait ? '238' : '262'} width="320" height="10" />
      </g>

      {/* Crisp geometric halo ring */}
      <circle
        cx={isPortrait ? '252' : '500'}
        cy={isPortrait ? '156' : '168'}
        r={isPortrait ? '138' : '162'}
        fill="none"
        stroke="#F5A623"
        strokeOpacity="0.45"
        strokeWidth="1.5"
        strokeDasharray="10 8"
      />

      {/* Silhouetted Hyderabad skyline with Charminar motif */}
      {isPortrait ? (
        <g fill="#101112">
          <path d="M0 320V256H28V232H46V256H68V218H82V256H118V242H138V200H148V182L153 166L158 182V200H168V224H212V200H222V182L227 166L232 182V200H242V242H260V212H286V238H306V204H336V236H360V320H0Z" />
          <path d="M168 258C168 240 180 232 190 232C200 232 212 240 212 258V320H168V258Z" fill="#F5A623" fillOpacity="0.18" />
          <rect x="0" y="294" width="360" height="26" fill="#0B0C0D" />
          <line x1="0" y1="294" x2="360" y2="294" stroke="#F5A623" strokeOpacity="0.35" strokeWidth="1.5" />
        </g>
      ) : (
        <g fill="#101112">
          <path d="M190 340V272H228V244H252V272H278V228H306V272H334V250H360V284H390V232H402V194L410 174L418 194V232H430V258H486V232H498V194L506 174L514 194V232H526V258H552V214H580V242H602V202H636V236H658V196H680V340H190Z" />
          {/* Charminar central arch warm glow */}
          <path
            d="M430 288C430 264 446 250 458 250C470 250 486 264 486 288V340H430V288Z"
            fill="#F5A623"
            fillOpacity="0.22"
          />
          {/* Subtle skyline horizon line */}
          <rect x="0" y="308" width="680" height="32" fill="#0C0D0E" />
          <line x1="0" y1="308" x2="680" y2="308" stroke="#F5A623" strokeOpacity="0.38" strokeWidth="1.5" />
        </g>
      )}

      {/* Subtle left-side ink scrim so bold typography stays sharp */}
      <linearGradient id={`scrim-c-${variant}`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#101112" stopOpacity="0.96" />
        <stop offset={isPortrait ? '60%' : '48%'} stopColor="#101112" stopOpacity="0.82" />
        <stop offset="100%" stopColor="#101112" stopOpacity="0" />
      </linearGradient>
      <rect width="100%" height="100%" fill={`url(#scrim-c-${variant})`} />

      {/* Crisp film sprocket accent along top right */}
      <g opacity="0.35" fill="#F5A623">
        <rect x={isPortrait ? '332' : '646'} y="18" width="12" height="8" rx="2" />
        <rect x={isPortrait ? '332' : '646'} y="34" width="12" height="8" rx="2" />
        <rect x={isPortrait ? '332' : '646'} y="50" width="12" height="8" rx="2" />
      </g>
    </svg>
  );
}

export function CricketArtwork({ variant = 'landscape' }: { variant: 'landscape' | 'portrait' }) {
  const isPortrait = variant === 'portrait';
  return (
    <svg
      className="artwork-svg"
      viewBox={isPortrait ? '0 0 360 320' : '0 0 680 340'}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="Cricket stadium artwork with floodlights, lilac batter mid-swing, and red ball crossing the seam"
    >
      <defs>
        <linearGradient id={`cricket-bg-${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#14111D" />
          <stop offset="60%" stopColor="#121216" />
          <stop offset="100%" stopColor="#101112" />
        </linearGradient>
        <radialGradient id={`flood-a-${variant}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FAF8EF" stopOpacity="0.55" />
          <stop offset="45%" stopColor="#C9A8FF" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#C9A8FF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`light-cone-${variant}`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0%" stopColor="#C9A8FF" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#C9A8FF" stopOpacity="0" />
        </linearGradient>
        <pattern
          id={`cricket-grid-${variant}`}
          width="28"
          height="28"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 28 0 L 0 0 0 28"
            fill="none"
            stroke="#C9A8FF"
            strokeOpacity="0.08"
            strokeWidth="1"
          />
        </pattern>
      </defs>

      <rect width="100%" height="100%" fill={`url(#cricket-bg-${variant})`} />
      <rect width="100%" height="100%" fill={`url(#cricket-grid-${variant})`} />

      {/* Floodlight glow & cones */}
      <circle cx={isPortrait ? '292' : '560'} cy={isPortrait ? '54' : '56'} r="82" fill={`url(#flood-a-${variant})`} />
      <polygon
        points={isPortrait ? '284,48 308,48 250,320 120,320' : '548,48 580,48 480,340 290,340'}
        fill={`url(#light-cone-${variant})`}
      />
      {/* Stadium tower */}
      <g fill="#1D1F21" stroke="#C9A8FF" strokeOpacity="0.4" strokeWidth="1.2">
        <rect x={isPortrait ? '276' : '538'} y={isPortrait ? '36' : '38'} width="38" height="20" rx="3" />
        <line x1={isPortrait ? '295' : '557'} y1={isPortrait ? '56' : '58'} x2={isPortrait ? '295' : '557'} y2={isPortrait ? '210' : '220'} />
      </g>
      <g fill="#FAF8EF">
        <circle cx={isPortrait ? '284' : '546'} cy={isPortrait ? '43' : '45'} r="2.5" />
        <circle cx={isPortrait ? '295' : '557'} cy={isPortrait ? '43' : '45'} r="2.5" />
        <circle cx={isPortrait ? '306' : '568'} cy={isPortrait ? '43' : '45'} r="2.5" />
        <circle cx={isPortrait ? '284' : '546'} cy={isPortrait ? '50' : '52'} r="2.5" />
        <circle cx={isPortrait ? '295' : '557'} cy={isPortrait ? '50' : '52'} r="2.5" />
        <circle cx={isPortrait ? '306' : '568'} cy={isPortrait ? '50' : '52'} r="2.5" />
      </g>

      {/* Stadium bowl arc */}
      <path
        d={isPortrait ? 'M0 245 Q180 205 360 232 V320 H0 Z' : 'M170 265 Q440 210 680 244 V340 H170 Z'}
        fill="#171620"
        stroke="#C9A8FF"
        strokeOpacity="0.24"
        strokeWidth="1.5"
      />
      {/* Pitch seam strip */}
      <path
        d={isPortrait ? 'M0 294 L360 278' : 'M200 310 L680 288'}
        stroke="#FAF8EF"
        strokeOpacity="0.32"
        strokeWidth="2"
        strokeDasharray="10 8"
      />

      {/* Graphic lilac circle backdrop behind batter */}
      <circle
        cx={isPortrait ? '248' : '486'}
        cy={isPortrait ? '174' : '178'}
        r={isPortrait ? '96' : '116'}
        fill="#C9A8FF"
        fillOpacity="0.16"
        stroke="#C9A8FF"
        strokeOpacity="0.55"
        strokeWidth="1.5"
      />

      {/* Stumps */}
      <g
        transform={isPortrait ? 'translate(284, 210)' : 'translate(544, 212)'}
        stroke="#FAF8EF"
        strokeWidth="3"
        strokeLinecap="round"
      >
        <line x1="0" y1="0" x2="0" y2="56" />
        <line x1="10" y1="0" x2="10" y2="56" />
        <line x1="20" y1="0" x2="20" y2="56" />
        <line x1="-2" y1="-2" x2="10" y2="-2" stroke="#C9A8FF" strokeWidth="2.5" />
        <line x1="10" y1="-2" x2="22" y2="-2" stroke="#C9A8FF" strokeWidth="2.5" />
      </g>

      {/* Stylized lilac batter mid-swing */}
      <g
        transform={
          isPortrait
            ? 'translate(208, 126) scale(0.95)'
            : 'translate(432, 118) scale(1.12)'
        }
      >
        {/* Helmet & visor */}
        <circle cx="38" cy="24" r="14" fill="#C9A8FF" />
        <path d="M24 22H52" stroke="#101112" strokeWidth="3.5" />
        {/* Torso leaning into shot */}
        <path
          d="M28 40L52 46L44 98L16 92Z"
          fill="#C9A8FF"
        />
        {/* Trailing & leading legs */}
        <path d="M22 92L6 144" stroke="#C9A8FF" strokeWidth="14" strokeLinecap="round" />
        <path d="M40 94L62 142" stroke="#FAF8EF" strokeWidth="13" strokeLinecap="round" />
        {/* Pads outline */}
        <path d="M54 114L62 140" stroke="#101112" strokeWidth="4" strokeLinecap="round" />
        {/* Arms holding bat */}
        <path d="M36 52L12 72L-4 82" stroke="#FAF8EF" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        {/* Bat sweeping upward */}
        <g transform="translate(-14, 72) rotate(-32)">
          <rect x="-5" y="-58" width="10" height="22" rx="2" fill="#FAF8EF" />
          <rect x="-9" y="-38" width="18" height="58" rx="4" fill="#C9A8FF" stroke="#101112" strokeWidth="2" />
        </g>
      </g>

      {/* Ball arc crossing the seam */}
      <path
        d={
          isPortrait
            ? 'M95 152 Q210 92 344 128'
            : 'M290 156 Q445 78 656 122'
        }
        fill="none"
        stroke="#FF5C5C"
        strokeOpacity="0.65"
        strokeWidth="2.5"
        strokeDasharray="6 6"
      />
      <g transform={isPortrait ? 'translate(318, 118)' : 'translate(612, 112)'}>
        <circle r="11" fill="#E53935" stroke="#FAF8EF" strokeWidth="1.5" />
        <path d="M-7 -6C-2 0 2 0 7 6" stroke="#FAF8EF" strokeWidth="1.6" fill="none" strokeDasharray="2 2" />
      </g>

      {/* Subtle left scrim */}
      <linearGradient id={`scrim-k-${variant}`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#101112" stopOpacity="0.96" />
        <stop offset={isPortrait ? '60%' : '48%'} stopColor="#101112" stopOpacity="0.82" />
        <stop offset="100%" stopColor="#101112" stopOpacity="0" />
      </linearGradient>
      <rect width="100%" height="100%" fill={`url(#scrim-k-${variant})`} />
    </svg>
  );
}

export const cricketPhotos = [
  { id: 'virat-kohli', alt: 'Virat Kohli raising his bat for RCB' },
  { id: 'rcb-srh', alt: 'RCB batters running between wickets against Sunrisers Hyderabad' },
  { id: 'kohli-shot', alt: 'Virat Kohli hitting a lofted shot in RCB colours' },
];

export function PosterArtwork({ category, photoIndex, film, variant = 'landscape' }: ArtworkProps) {
  const [failed, setFailed] = useState<string>();
  if (category === 'cricket') {
    return (
      <>
        {cricketPhotos.map(({ id, alt }, index) => (
          <img key={id} className="feature-poster" src={`/art/${id}.jpg`}
            data-photo={id} alt={alt} hidden={index !== photoIndex || failed === id}
            onError={() => setFailed(id)} />
        ))}
        {failed === cricketPhotos[photoIndex].id && <CricketArtwork variant={variant} />}
      </>
    );
  }
  const id = film?.id;
  if (id && failed !== id) {
    return (
      <img key={id} className="feature-poster" src={`/art/${id}.jpg`}
        alt={`${film?.title} film poster`}
        onError={() => setFailed(id)} />
    );
  }
  return <CinemaArtwork variant={variant} />;
}
