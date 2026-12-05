import type { SVGProps } from 'react';

interface MascotProps {
  variant?: 'badge' | 'card' | 'hero';
  mood?: 'default' | 'excited' | 'oops';
  className?: string;
  decorative?: boolean;
  label?: string;
}

/**
 * Custom cartoon DOOM flame mascot ("Ember") — coral-red flame with butter-yellow core,
 * thick ink outlines, rubber-hose arms, and mischievous expression.
 */
export function DoomMascot({
  variant = 'card',
  mood = 'default',
  className = '',
  decorative = true,
  label = 'Doom flame mascot',
}: MascotProps) {
  const accessibilityProps: SVGProps<SVGSVGElement> = decorative
    ? { 'aria-hidden': true }
    : { role: 'img', 'aria-label': label };

  if (variant === 'badge') {
    return (
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        {...accessibilityProps}
      >
        {!decorative && <title>{label}</title>}
        <circle cx="32" cy="32" r="29" fill="#FF7657" stroke="#141414" strokeWidth="3.5" />
        {/* Inner flame shape */}
        <path
          d="M33 11C33 11 45 21 45 34C45 43.5 39.5 50 32 50C24.5 50 19 43.5 19 34C19 25 26 20 26 20C26 20 26.5 24.5 29.5 25C29.5 19.5 33 11 33 11Z"
          fill="#FFE074"
          stroke="#141414"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Mischievous eyes */}
        <ellipse cx="27" cy="33" rx="3.4" ry="4.2" fill="#FFFDF8" stroke="#141414" strokeWidth="2.2" />
        <ellipse cx="37" cy="33" rx="3.4" ry="4.2" fill="#FFFDF8" stroke="#141414" strokeWidth="2.2" />
        <circle cx="27.8" cy="33.6" r="1.7" fill="#141414" />
        <circle cx="37.8" cy="33.6" r="1.7" fill="#141414" />
        {/* Slanted mischievous brows */}
        <path d="M23 28.2L30 30.2" stroke="#141414" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M41 28.2L34 30.2" stroke="#141414" strokeWidth="2.6" strokeLinecap="round" />
        {/* Cheeky grin */}
        <path
          d="M26.5 40.5C29 43.5 35 43.5 37.5 40.5"
          stroke="#141414"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path d="M29.2 41.7L30.2 43.8L31.4 42" fill="#FFFDF8" stroke="#141414" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 140 132"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...accessibilityProps}
    >
      {!decorative && <title>{label}</title>}

      {/* Floating 4-point sparkles */}
      <path
        d="M20 28L23 21L26 28L33 31L26 34L23 41L20 34L13 31L20 28Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M115 22L117 17L119 22L124 24L119 26L117 31L115 26L110 24L115 22Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="118" cy="48" r="4" fill="#FFE074" stroke="#141414" strokeWidth="2.2" />

      {/* Ground shadow pill */}
      <ellipse cx="70" cy="121" rx="34" ry="5.5" fill="#141414" fillOpacity="0.16" />

      {/* Rubber-hose legs */}
      <path d="M58 96C56 105 55 110 53 114" stroke="#141414" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M82 96C84 105 86 110 89 114" stroke="#141414" strokeWidth="5.5" strokeLinecap="round" />

      {/* Cartoon boots / sneakers */}
      <path
        d="M41 117C41 112 47 109 54 111C59 112.5 60 116 59 119C54 120.5 44 120.5 41 117Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <path
        d="M82 119C81 116 82 112.5 87 111C94 109 100 112 100 117C97 120.5 87 120.5 82 119Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Left noodle arm + gloved fist */}
      <path
        d="M40 72C28 70 23 61 27 52"
        stroke="#141414"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <path
        d="M21 53C19 48 23 44 28 45C32 45.5 34 50 32 54C30 57 23 57 21 53Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Right noodle arm + downward mischievous point */}
      <path
        d="M100 72C113 73 118 81 113 89"
        stroke="#141414"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <path
        d="M106 87C109 84 116 85 117 90C118 94 114 97 109 96C106 95 104 90 106 87Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Flame Outer Body */}
      <path
        d="M72 13C72 13 84 26 83 37C88 33 93 29 94 24C99 33 102 45 100 57C103 55 106 52 107 49C110 64 106 85 92 95C86 99 78 101 70 101C61 101 52 98 46 93C32 82 29 61 36 45C37 49 40 52 42 54C42 40 49 27 57 21C56 26 57 31 61 34C61 24 66 17 72 13Z"
        fill="#FF7657"
        stroke="#141414"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Butter-yellow inner flame belly */}
      <path
        d="M71 44C71 44 85 57 85 73C85 86 78 94 70 94C61 94 54 86 54 73C54 61 62 54 62 54C62 54 62.5 59 66 60C66 53 71 44 71 44Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Rosy peach cheeks */}
      <ellipse cx="52" cy="70" rx="5.2" ry="3.2" fill="#F9C97C" />
      <ellipse cx="88" cy="70" rx="5.2" ry="3.2" fill="#F9C97C" />

      {/* Eyes */}
      {mood === 'oops' ? (
        <>
          <path d="M54 57L63 63M63 57L54 63" stroke="#141414" strokeWidth="3" strokeLinecap="round" />
          <path d="M77 57L86 63M86 57L77 63" stroke="#141414" strokeWidth="3" strokeLinecap="round" />
        </>
      ) : (
        <>
          <ellipse cx="59.5" cy="58.5" rx="6.5" ry="8" fill="#FFFDF8" stroke="#141414" strokeWidth="2.8" />
          <ellipse cx="80.5" cy="58.5" rx="6.5" ry="8" fill="#FFFDF8" stroke="#141414" strokeWidth="2.8" />
          {/* Pie-cut cartoon pupils */}
          <path d="M61 54A4.2 4.2 0 1 1 56.8 58.2L61 58.2Z" fill="#141414" />
          <path d="M82 54A4.2 4.2 0 1 1 77.8 58.2L82 58.2Z" fill="#141414" />
          {/* Mischievous slanted eyebrows */}
          <path d="M51 48L64 52" stroke="#141414" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M89 48L76 52" stroke="#141414" strokeWidth="3.2" strokeLinecap="round" />
        </>
      )}

      {/* Grin */}
      {mood === 'oops' ? (
        <ellipse cx="70" cy="77" rx="5" ry="4" fill="#141414" />
      ) : (
        <>
          <path
            d="M57 73C61 81 79 81 83 73C79 75 61 75 57 73Z"
            fill="#141414"
            stroke="#141414"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          {/* Cute tooth + cheeky pink tongue */}
          <path d="M61 74.5L64.2 74.5L62.8 78Z" fill="#FFFDF8" />
          <ellipse cx="72" cy="78" rx="4.2" ry="2.6" fill="#FFB5E8" />
        </>
      )}

      {variant === 'hero' && (
        <circle cx="24" cy="82" r="3" fill="#FFB5E8" stroke="#141414" strokeWidth="1.8" />
      )}
    </svg>
  );
}

/**
 * Custom cartoon BLOOM flower/sprout mascot ("Sunny") — lime-green flower petals,
 * butter-yellow center, pastel pink cheeks, rubber-hose arms, and joyful smile.
 */
export function BloomMascot({
  variant = 'card',
  mood = 'default',
  className = '',
  decorative = true,
  label = 'Bloom flower mascot',
}: MascotProps) {
  const accessibilityProps: SVGProps<SVGSVGElement> = decorative
    ? { 'aria-hidden': true }
    : { role: 'img', 'aria-label': label };

  if (variant === 'badge') {
    return (
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        {...accessibilityProps}
      >
        {!decorative && <title>{label}</title>}
        {/* 6 chunky rounded lime petals */}
        <circle cx="32" cy="14" r="10.5" fill="#C4EC6B" stroke="#141414" strokeWidth="3" />
        <circle cx="48" cy="23" r="10.5" fill="#C4EC6B" stroke="#141414" strokeWidth="3" />
        <circle cx="48" cy="41" r="10.5" fill="#C4EC6B" stroke="#141414" strokeWidth="3" />
        <circle cx="32" cy="50" r="10.5" fill="#C4EC6B" stroke="#141414" strokeWidth="3" />
        <circle cx="16" cy="41" r="10.5" fill="#C4EC6B" stroke="#141414" strokeWidth="3" />
        <circle cx="16" cy="23" r="10.5" fill="#C4EC6B" stroke="#141414" strokeWidth="3" />
        {/* Sunny butter-yellow center */}
        <circle cx="32" cy="32" r="17" fill="#FFE074" stroke="#141414" strokeWidth="3.2" />
        <ellipse cx="22.5" cy="36" rx="3" ry="2" fill="#FFB5E8" />
        <ellipse cx="41.5" cy="36" rx="3" ry="2" fill="#FFB5E8" />
        {/* Happy eyes */}
        <ellipse cx="27" cy="29.5" rx="3.3" ry="4.2" fill="#FFFDF8" stroke="#141414" strokeWidth="2.2" />
        <ellipse cx="37" cy="29.5" rx="3.3" ry="4.2" fill="#FFFDF8" stroke="#141414" strokeWidth="2.2" />
        <circle cx="27.4" cy="29.8" r="1.7" fill="#141414" />
        <circle cx="37.4" cy="29.8" r="1.7" fill="#141414" />
        {/* Joyful smile */}
        <path
          d="M26.5 37C29 41 35 41 37.5 37"
          stroke="#141414"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 140 132"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...accessibilityProps}
    >
      {!decorative && <title>{label}</title>}

      {/* Floating sparkles */}
      <path
        d="M116 20L119 13L122 20L129 23L122 26L119 33L116 26L109 23L116 20Z"
        fill="#FFB5E8"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M21 24L23 19L25 24L30 26L25 28L23 33L21 28L16 26L21 24Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="20" cy="48" r="4" fill="#B9A3FE" stroke="#141414" strokeWidth="2.2" />

      {/* Ground shadow pill */}
      <ellipse cx="70" cy="121" rx="33" ry="5.5" fill="#141414" fillOpacity="0.16" />

      {/* Rubber-hose legs */}
      <path d="M58 94C57 104 55 110 53 114" stroke="#141414" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M82 94C83 104 85 110 88 114" stroke="#141414" strokeWidth="5.5" strokeLinecap="round" />

      {/* Cute sneakers */}
      <path
        d="M41 117C41 112 47 109 54 111C59 112.5 60 116 59 119C54 120.5 44 120.5 41 117Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <path
        d="M82 119C81 116 82 112.5 87 111C94 109 100 112 100 117C97 120.5 87 120.5 82 119Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Stem torso with cute side leaf */}
      <path
        d="M57 76H83V94C83 98 77 101 70 101C63 101 57 98 57 94V76Z"
        fill="#C4EC6B"
        stroke="#141414"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />

      {/* Left waving arm + white cartoon glove */}
      <path
        d="M55 83C38 82 28 73 27 59"
        stroke="#141414"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <path
        d="M21 56C20 51 24 47 29 48C33 49 35 53 33 58C31 61 23 61 21 56Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Right thumbs-up arm + glove */}
      <path
        d="M85 83C101 82 111 72 113 58"
        stroke="#141414"
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <path
        d="M108 55C108 50 111 45 115 46C118 47 118 51 117 53C120 54 121 59 117 61C112 63 108 60 108 55Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Flower head: 6 bold lime-green rounded petals */}
      <circle cx="70" cy="24" r="14" fill="#C4EC6B" stroke="#141414" strokeWidth="3.2" />
      <circle cx="93" cy="36" r="14" fill="#C4EC6B" stroke="#141414" strokeWidth="3.2" />
      <circle cx="93" cy="60" r="14" fill="#C4EC6B" stroke="#141414" strokeWidth="3.2" />
      <circle cx="70" cy="72" r="14" fill="#C4EC6B" stroke="#141414" strokeWidth="3.2" />
      <circle cx="47" cy="60" r="14" fill="#C4EC6B" stroke="#141414" strokeWidth="3.2" />
      <circle cx="47" cy="36" r="14" fill="#C4EC6B" stroke="#141414" strokeWidth="3.2" />

      {/* Sunny butter-yellow face disc */}
      <circle cx="70" cy="48" r="24.5" fill="#FFE074" stroke="#141414" strokeWidth="3.2" />

      {/* Rosy pastel pink cheeks */}
      <ellipse cx="53.5" cy="54" rx="4.8" ry="3" fill="#FFB5E8" />
      <ellipse cx="86.5" cy="54" rx="4.8" ry="3" fill="#FFB5E8" />

      {/* Joyful pie-cut cartoon eyes */}
      {mood === 'excited' ? (
        <>
          <path d="M55 47C57 42 62 42 64 47" stroke="#141414" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M76 47C78 42 83 42 85 47" stroke="#141414" strokeWidth="3.2" strokeLinecap="round" />
        </>
      ) : (
        <>
          <ellipse cx="60" cy="45" rx="6" ry="7.6" fill="#FFFDF8" stroke="#141414" strokeWidth="2.8" />
          <ellipse cx="80" cy="45" rx="6" ry="7.6" fill="#FFFDF8" stroke="#141414" strokeWidth="2.8" />
          <path d="M61.5 41A4 4 0 1 1 57.5 45L61.5 45Z" fill="#141414" />
          <path d="M81.5 41A4 4 0 1 1 77.5 45L81.5 45Z" fill="#141414" />
        </>
      )}

      {/* Cheerful open smile */}
      <path
        d="M59 56C62 65 78 65 81 56Z"
        fill="#141414"
        stroke="#141414"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <ellipse cx="70" cy="61.2" rx="5.2" ry="2.6" fill="#FF7657" />

      {variant === 'hero' && (
        <circle cx="116" cy="83" r="3" fill="#85D3EE" stroke="#141414" strokeWidth="1.8" />
      )}
    </svg>
  );
}

/**
 * Circular sticker emblem showing the Doom & Bloom duo, matching the header avatar style
 * from the design reference.
 */
export function BrandDuoAvatar({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="32" cy="32" r="29" fill="#B9A3FE" stroke="#141414" strokeWidth="3.5" />
      {/* Mini DOOM flame on left */}
      <path
        d="M23 16C23 16 32 23 32 34C32 41.5 27.5 47 22 47C16.5 47 12 41.5 12 34C12 27 17.5 23 17.5 23C17.5 23 18 26.5 20 27C20 22.5 23 16 23 16Z"
        fill="#FF7657"
        stroke="#141414"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <circle cx="19.5" cy="34" r="2" fill="#141414" />
      <circle cx="25.5" cy="34" r="2" fill="#141414" />
      <path d="M19.5 39.5C21.5 41.5 24.5 41.5 26 39.5" stroke="#141414" strokeWidth="2" strokeLinecap="round" />

      {/* Mini BLOOM flower on right */}
      <circle cx="42" cy="23" r="6" fill="#C4EC6B" stroke="#141414" strokeWidth="2.2" />
      <circle cx="50" cy="31" r="6" fill="#C4EC6B" stroke="#141414" strokeWidth="2.2" />
      <circle cx="42" cy="40" r="6" fill="#C4EC6B" stroke="#141414" strokeWidth="2.2" />
      <circle cx="34" cy="31" r="6" fill="#C4EC6B" stroke="#141414" strokeWidth="2.2" />
      <circle cx="42" cy="31.5" r="9" fill="#FFE074" stroke="#141414" strokeWidth="2.5" />
      <circle cx="39" cy="30.5" r="1.7" fill="#141414" />
      <circle cx="45" cy="30.5" r="1.7" fill="#141414" />
      <path d="M39 35C41 37 43 37 45 35" stroke="#141414" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Duo scene for empty states and onboarding cards: Doom & Bloom standing side by side.
 */
export function DoomBloomDuoScene({ className = '' }: { className?: string }) {
  return (
    <div className={`inline-flex items-end justify-center gap-2 ${className}`} aria-hidden="true">
      <div className="mascot-float">
        <DoomMascot variant="card" className="h-24 w-24 sm:h-28 sm:w-28" />
      </div>
      <div className="mascot-wiggle">
        <BloomMascot variant="card" mood="excited" className="h-24 w-24 sm:h-28 sm:w-28" />
      </div>
    </div>
  );
}

/**
 * 8-petal butter-yellow daisy doodle from the design reference headline.
 */
export function DaisyDoodle({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M18 3V33M3 18H33M7.4 7.4L28.6 28.6M28.6 7.4L7.4 28.6"
        stroke="#141414"
        strokeWidth="6.8"
        strokeLinecap="round"
      />
      <path
        d="M18 3V33M3 18H33M7.4 7.4L28.6 28.6M28.6 7.4L7.4 28.6"
        stroke="#FFE074"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <circle cx="18" cy="18" r="4.5" fill="#FFB5E8" stroke="#141414" strokeWidth="2" />
    </svg>
  );
}

/**
 * Hand-drawn zigzag trend arrow from the reference summary cards.
 */
export function SquiggleTrend({
  direction = 'up',
  className = '',
}: {
  direction?: 'up' | 'down';
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 36 22"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {direction === 'up' ? (
        <>
          <path
            d="M3 17L11 10L17 14L31 4"
            stroke="#141414"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 4H31V11"
            stroke="#141414"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <path
            d="M3 5L11 12L17 8L31 18"
            stroke="#141414"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 18H31V11"
            stroke="#141414"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}
