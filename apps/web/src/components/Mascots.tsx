import type { AgentRole } from '@doomorbloom/shared';
import type { SVGProps } from 'react';

interface MascotProps {
  variant?: 'badge' | 'card' | 'hero';
  mood?: 'default' | 'excited' | 'oops';
  className?: string;
  decorative?: boolean;
  label?: string;
}

/**
 * Kawaii DOOM flame icon/mascot — eyeless, non-anthropomorphic coral-red spirit flame
 * with curved twin-flick silhouette, warm peach & butter-yellow core, and glossy highlights.
 */
export function DoomMascot({
  variant = 'card',
  mood = 'default',
  className = '',
  decorative = true,
  label = 'Doom flame emblem',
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

        {/* Main kawaii twin-flick flame silhouette */}
        <path
          d="M32 58C18 58 10 48 11 35C11.5 26 15 19 19 14C18.5 19 21 22.5 24 23C23.5 14 29.5 7.5 36.5 5.5C34.5 12 37 16.5 40.5 17.5C43.5 14 47.5 13 50 15.5C47.5 20.5 47.5 25 50 28C53.5 33 54.5 40 52 47C49.5 54 41.5 58 32 58Z"
          fill="#FF7657"
          stroke="#141414"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Butter-yellow teardrop core */}
        <path
          d="M32 53C24.5 53 20.5 47.5 21 40.5C21.5 33.5 27 28 32 23.5C37 28 42.5 33.5 43 40.5C43.5 47.5 39.5 53 32 53Z"
          fill="#FFE074"
          stroke="#141414"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />

        {/* Glossy kawaii highlight bean */}
        <path
          d="M17.5 40C17 36 18.2 32.5 20.2 30.5"
          stroke="#FFFDF8"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {/* Mini accent: spark or kawaii droplet if oops */}
        {mood === 'oops' ? (
          <path
            d="M53 18C53 18 57.5 23 57.5 26C57.5 28.5 55.5 30.5 53 30.5C50.5 30.5 48.5 28.5 48.5 26C48.5 23 53 18 53 18Z"
            fill="#85D3EE"
            stroke="#141414"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        ) : (
          <circle cx="53" cy="11" r="3.5" fill="#FFE074" stroke="#141414" strokeWidth="2.2" />
        )}
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...accessibilityProps}
    >
      {!decorative && <title>{label}</title>}

      {/* Soft ground shadow */}
      <ellipse cx="60" cy="108" rx="28" ry="4.5" fill="#141414" fillOpacity="0.14" />

      {/* Outer kawaii coral-red flame with impish curved flicks */}
      <path
        d="M60 102C35 102 22 86.5 23.5 64C24.5 50.5 29.5 39.5 35.5 31.5C34.5 39 38.5 45 43.5 46C42.5 31 52.5 16.5 65.5 12C62.5 23 66.5 31 72.5 33C77.5 27 84.5 24.5 89.5 28.5C85 37.5 85 45.5 89.5 51C95.5 59 97 72 93 84C89 96 76 102 60 102Z"
        fill="#FF7657"
        stroke="#141414"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Mid peach flame cushion */}
      <path
        d="M60 97.5C44.5 97.5 36 87 37 73C38 61.5 46.5 52.5 55.5 45C55 52 59.5 56 65 53C70.5 49.5 72.5 45.5 73.5 41.5C79.5 51 83.5 62 82.5 74C81.5 87.5 72.5 97.5 60 97.5Z"
        fill="#F9C97C"
        stroke="#141414"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />

      {/* Inner butter-yellow kawaii teardrop */}
      <path
        d="M60 93.5C50 93.5 45.5 85.5 46.5 76.5C47.5 68 54 62 60 56C66 62 72.5 68 73.5 76.5C74.5 85.5 70 93.5 60 93.5Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />

      {/* Glossy kawaii cream shine */}
      <path
        d="M32 74C31 67 33.5 60.5 37 56.5"
        stroke="#FFFDF8"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      <circle cx="35.5" cy="82.5" r="2.2" fill="#FFFDF8" />
      <path
        d="M53.5 77C53 73.5 54.5 70 57 67.5"
        stroke="#FFFDF8"
        strokeWidth="3"
        strokeLinecap="round"
      />

      {/* Floating kawaii spark & ember accents */}
      <path
        d="M21 26L23.5 20L26 26L32 28.5L26 31L23.5 37L21 31L15 28.5L21 26Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {mood === 'oops' ? (
        <path
          d="M101 25C101 25 107 32.5 107 37C107 40.5 104.3 43.5 101 43.5C97.7 43.5 95 40.5 95 37C95 32.5 101 25 101 25Z"
          fill="#85D3EE"
          stroke="#141414"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
      ) : (
        <>
          <circle cx="101" cy="24" r="5" fill="#FF7657" stroke="#141414" strokeWidth="2.4" />
          <circle cx="99.5" cy="22.5" r="1.4" fill="#FFFDF8" />
          <circle cx="105" cy="39" r="3" fill="#FFE074" stroke="#141414" strokeWidth="2" />
        </>
      )}
      {(variant === 'hero' || mood === 'excited') && (
        <circle cx="19" cy="82" r="3.4" fill="#FFB5E8" stroke="#141414" strokeWidth="2" />
      )}
    </svg>
  );
}

/**
 * Kawaii BLOOM blossom icon/mascot — eyeless, non-anthropomorphic plump 5-petal lime flower
 * nestled on twin curved sprout leaves, with sunny butter center and pastel pink petal cushion.
 */
export function BloomMascot({
  variant = 'card',
  mood = 'default',
  className = '',
  decorative = true,
  label = 'Bloom flower emblem',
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

        {/* Twin baby sprout leaves below */}
        <path
          d="M29 52C20 55 11 50 10 43C16 40 24 42 30 48Z"
          fill="#AEE450"
          stroke="#141414"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        <path
          d="M35 52C44 55 53 50 54 43C48 40 40 42 34 48Z"
          fill="#AEE450"
          stroke="#141414"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />

        {/* Two-pass clean outer silhouette for 5 plump kawaii petals */}
        <g stroke="#141414" strokeWidth="6" strokeLinejoin="round">
          <circle cx="32" cy="18" r="10.5" />
          <circle cx="44.4" cy="27" r="10.5" />
          <circle cx="39.6" cy="41.5" r="10.5" />
          <circle cx="24.4" cy="41.5" r="10.5" />
          <circle cx="19.6" cy="27" r="10.5" />
        </g>
        <g fill="#C4EC6B">
          <circle cx="32" cy="18" r="10.5" />
          <circle cx="44.4" cy="27" r="10.5" />
          <circle cx="39.6" cy="41.5" r="10.5" />
          <circle cx="24.4" cy="41.5" r="10.5" />
          <circle cx="19.6" cy="27" r="10.5" />
        </g>

        {/* Subtle plush petal creases */}
        <path
          d="M32 20V24M41.5 27.5L38 29M37.5 39L35.5 36M26.5 39L28.5 36M22.5 27.5L26 29"
          stroke="#141414"
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Butter-yellow center + pastel pink inner cushion */}
        <circle cx="32" cy="31.5" r="10.5" fill="#FFE074" stroke="#141414" strokeWidth="2.8" />
        <circle cx="32" cy="31.5" r="5" fill="#FFB5E8" stroke="#141414" strokeWidth="2" />
        <path
          d="M26 28.5C26.5 26.8 27.8 25.6 29.4 25.2"
          stroke="#FFFDF8"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      {...accessibilityProps}
    >
      {!decorative && <title>{label}</title>}

      {/* Soft ground shadow */}
      <ellipse cx="60" cy="108" rx="28" ry="4.5" fill="#141414" fillOpacity="0.14" />

      {/* Plump twin sprout leaves cradling the blossom */}
      <path
        d="M57 96C36 101 18 92 16 76C27 71 46 75 58 88Z"
        fill="#AEE450"
        stroke="#141414"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <path
        d="M27 81C35 82 44 85 51 90"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M63 96C84 101 102 92 104 76C93 71 74 75 62 88Z"
        fill="#AEE450"
        stroke="#141414"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <path
        d="M93 81C85 82 76 85 69 90"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Two-pass clean continuous black outline for 5 squishy kawaii petals */}
      <g stroke="#141414" strokeWidth="6.8" strokeLinejoin="round">
        <circle cx="60" cy="31" r="18.5" />
        <circle cx="81.9" cy="46.9" r="18.5" />
        <circle cx="73.5" cy="72.6" r="18.5" />
        <circle cx="46.5" cy="72.6" r="18.5" />
        <circle cx="38.1" cy="46.9" r="18.5" />
      </g>
      <g fill="#C4EC6B">
        <circle cx="60" cy="31" r="18.5" />
        <circle cx="81.9" cy="46.9" r="18.5" />
        <circle cx="73.5" cy="72.6" r="18.5" />
        <circle cx="46.5" cy="72.6" r="18.5" />
        <circle cx="38.1" cy="46.9" r="18.5" />
      </g>

      {/* Glossy kawaii highlight crescents on petals */}
      <path
        d="M52 21C54.5 18.8 58 18 61.5 18.4"
        stroke="#FFFDF8"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <path
        d="M27.5 44C28 40.5 30 37.5 32.8 35.8"
        stroke="#FFFDF8"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M89.5 41.5C92 43.8 93.2 47 92.8 50.5"
        stroke="#EBF9C8"
        strokeWidth="3.2"
        strokeLinecap="round"
      />

      {/* Soft radiating petal dimple lines */}
      <path
        d="M60 32V38M78 48.5L72.5 50.2M71 69.5L67.5 65M49 69.5L52.5 65M42 48.5L47.5 50.2"
        stroke="#141414"
        strokeWidth="2.5"
        strokeLinecap="round"
      />

      {/* Sunny butter-yellow center cushion */}
      <circle cx="60" cy="54" r="18" fill="#FFE074" stroke="#141414" strokeWidth="3.2" />

      {/* Pastel-pink kawaii floral heart/blossom center */}
      <circle cx="60" cy="54" r="8.5" fill="#FFB5E8" stroke="#141414" strokeWidth="2.5" />
      <circle cx="60" cy="54" r="2.8" fill="#FFFDF8" />

      {/* Glossy shine bean on center cushion */}
      <path
        d="M48.5 48.5C49.5 45.2 52 42.8 55.2 41.8"
        stroke="#FFFDF8"
        strokeWidth="3"
        strokeLinecap="round"
      />

      {/* Floating kawaii petal, dewdrop, & sparkle accents */}
      <path
        d="M100 22L102.5 16L105 22L111 24.5L105 27L102.5 33L100 27L94 24.5L100 22Z"
        fill="#FFB5E8"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M18 22C22 19 27 21 27 26C27 30 22 32 18 29C15 27 15 24 18 22Z"
        fill="#FFB5E8"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <circle cx="19" cy="49" r="3.4" fill="#85D3EE" stroke="#141414" strokeWidth="2" />
      {(mood === 'excited' || variant === 'hero') && (
        <path
          d="M103 60L104.8 56L106.6 60L110.6 61.8L106.6 63.6L104.8 67.6L103 63.6L99 61.8L103 60Z"
          fill="#FFE074"
          stroke="#141414"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/**
 * Collectible kawaii-brutalist sticker portraits for each of the 4 autonomous agents:
 * Bloomer (scout), Doomer (critic), Zoomer (trader), Boomer (warden).
 */
export function AgentAvatar({
  role,
  className = 'h-9 w-9',
  decorative = true,
}: {
  role: AgentRole;
  className?: string;
  decorative?: boolean;
}) {
  const ariaProps: SVGProps<SVGSVGElement> = decorative
    ? { 'aria-hidden': true }
    : { role: 'img', 'aria-label': `${role} agent badge` };

  if (role === 'scout') {
    // Bloomer: lime blossom sticker on cream-mint circle
    return (
      <svg viewBox="0 0 64 64" fill="none" className={className} {...ariaProps}>
        <circle cx="32" cy="32" r="29" fill="#EBF9C8" stroke="#141414" strokeWidth="3.2" />
        <g stroke="#141414" strokeWidth="5.2" strokeLinejoin="round">
          <circle cx="32" cy="19" r="8.5" />
          <circle cx="43.5" cy="27.5" r="8.5" />
          <circle cx="39" cy="40.5" r="8.5" />
          <circle cx="25" cy="40.5" r="8.5" />
          <circle cx="20.5" cy="27.5" r="8.5" />
        </g>
        <g fill="#C4EC6B">
          <circle cx="32" cy="19" r="8.5" />
          <circle cx="43.5" cy="27.5" r="8.5" />
          <circle cx="39" cy="40.5" r="8.5" />
          <circle cx="25" cy="40.5" r="8.5" />
          <circle cx="20.5" cy="27.5" r="8.5" />
        </g>
        <circle cx="32" cy="31" r="8.5" fill="#FFE074" stroke="#141414" strokeWidth="2.6" />
        <circle cx="32" cy="31" r="3.6" fill="#FFB5E8" stroke="#141414" strokeWidth="1.8" />
        <path
          d="M50 12L51.8 8L53.6 12L57.6 13.8L53.6 15.6L51.8 19.6L50 15.6L46 13.8L50 12Z"
          fill="#FFB5E8"
          stroke="#141414"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (role === 'critic') {
    // Doomer: coral spirit flame + audit spark on warm solar-peach circle
    return (
      <svg viewBox="0 0 64 64" fill="none" className={className} {...ariaProps}>
        <circle cx="32" cy="32" r="29" fill="#FFF4C6" stroke="#141414" strokeWidth="3.2" />
        <path
          d="M32 51C21.5 51 15.5 43.5 16.5 34C17 27 20 21.5 23 17.5C22.5 21.5 24.5 24.5 27 25C26.5 18 31.5 12 37.5 10.5C35.8 15.8 38 19.5 41 20.5C43.5 17.5 46.8 16.8 49 19C46.8 23 46.8 26.8 49 29.5C51.8 33.5 52.5 39 50.5 44C48.5 49 41.5 51 32 51Z"
          fill="#FF7657"
          stroke="#141414"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        <path
          d="M32 47C26.5 47 23.5 43 24 37.5C24.5 32 28.5 27.5 32 24C35.5 27.5 39.5 32 40 37.5C40.5 43 37.5 47 32 47Z"
          fill="#FFE074"
          stroke="#141414"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M22.5 37.5C22 34.5 23 31.8 24.5 30"
          stroke="#FFFDF8"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="15" cy="18" r="3" fill="#FF7657" stroke="#141414" strokeWidth="2" />
      </svg>
    );
  }

  if (role === 'trader') {
    // Zoomer: electric lightning bolt + twin swap arcs on sky-blue circle
    return (
      <svg viewBox="0 0 64 64" fill="none" className={className} {...ariaProps}>
        <circle cx="32" cy="32" r="29" fill="#DCF3FB" stroke="#141414" strokeWidth="3.2" />
        <path
          d="M15 24C19 16 27 12 36 13.5"
          stroke="#141414"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M49 40C45 48 37 52 28 50.5"
          stroke="#141414"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <path
          d="M35.5 11L21 34H31.5L28 53L44 29H33L35.5 11Z"
          fill="#FFE074"
          stroke="#141414"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <circle cx="48" cy="17" r="3.4" fill="#FFB5E8" stroke="#141414" strokeWidth="2" />
      </svg>
    );
  }

  // Boomer (warden): lilac vault shield + bloom checkmark lock on soft lilac circle
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} {...ariaProps}>
      <circle cx="32" cy="32" r="29" fill="#EBE4FF" stroke="#141414" strokeWidth="3.2" />
      <path
        d="M32 12L49 18.5V31.5C49 42 41.5 49.5 32 53C22.5 49.5 15 42 15 31.5V18.5L32 12Z"
        fill="#B9A3FE"
        stroke="#141414"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M32 18L43 22.2V31C43 38.2 38 43.4 32 46C26 43.4 21 38.2 21 31V22.2L32 18Z"
        fill="#C4EC6B"
        stroke="#141414"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M27.5 32L30.8 35.4L37.5 28"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Crisp neo-brutalist token icons for ETH, WETH, and USDC.
 */
export function TokenIcon({
  symbol,
  className = 'h-5 w-5',
}: {
  symbol: string;
  className?: string;
}) {
  const upper = symbol.toUpperCase();
  if (upper === 'USDC') {
    return (
      <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
        <circle cx="16" cy="16" r="14" fill="#85D3EE" stroke="#141414" strokeWidth="2.4" />
        <path
          d="M16 7.5V24.5M19.5 11.8C19.5 10.4 17.9 9.5 16 9.5C14 9.5 12.5 10.6 12.5 12.2C12.5 14 14.2 14.8 16 15.4C17.8 16 19.6 16.8 19.6 19C19.6 20.8 18 22 16 22C13.9 22 12.4 20.9 12.4 19.3"
          stroke="#141414"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  const isWeth = upper === 'WETH';
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <circle
        cx="16"
        cy="16"
        r="14"
        fill={isWeth ? '#FFB5E8' : '#FFE074'}
        stroke="#141414"
        strokeWidth="2.4"
      />
      <path
        d="M16 6.5L22.5 16.5L16 20.2L9.5 16.5L16 6.5Z"
        fill="#FFFDF8"
        stroke="#141414"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M16 21.8L22.2 18.2L16 25.5L9.8 18.2L16 21.8Z"
        fill={isWeth ? '#B9A3FE' : '#F9C97C'}
        stroke="#141414"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Header sticker emblem: eyeless kawaii coral flame and lime blossom nestled inside
 * a lavender circular badge.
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

      {/* Mini kawaii flame on left */}
      <path
        d="M22 47C15 47 11 41.5 11.5 35C12 29.5 14.5 25 17 22.5C16.8 25.5 18.2 27.2 19.5 27.5C19.5 22 22.5 17.5 26 16C25 19.8 26.5 22.5 28 23.2C30.5 25.8 32 30.2 31.5 35.5C31 42.2 27.5 47 22 47Z"
        fill="#FF7657"
        stroke="#141414"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M22 43.5C18.5 43.5 16.8 40.5 17 37C17.2 33.5 19.5 30.8 22 28.5C24.5 30.8 26.8 33.5 27 37C27.2 40.5 25.5 43.5 22 43.5Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />

      {/* Mini kawaii 5-petal blossom on right */}
      <g stroke="#141414" strokeWidth="4.4" strokeLinejoin="round">
        <circle cx="43" cy="24" r="5.5" />
        <circle cx="50.5" cy="29.5" r="5.5" />
        <circle cx="47.5" cy="38" r="5.5" />
        <circle cx="38.5" cy="38" r="5.5" />
        <circle cx="35.5" cy="29.5" r="5.5" />
      </g>
      <g fill="#C4EC6B">
        <circle cx="43" cy="24" r="5.5" />
        <circle cx="50.5" cy="29.5" r="5.5" />
        <circle cx="47.5" cy="38" r="5.5" />
        <circle cx="38.5" cy="38" r="5.5" />
        <circle cx="35.5" cy="29.5" r="5.5" />
      </g>
      <circle cx="43" cy="32" r="5.8" fill="#FFE074" stroke="#141414" strokeWidth="2.2" />
      <circle cx="43" cy="32" r="2.2" fill="#FFB5E8" />
    </svg>
  );
}

/**
 * Duo scene for empty states and onboarding cards: kawaii Doom & Bloom emblems side by side.
 */
export function DoomBloomDuoScene({ className = '' }: { className?: string }) {
  return (
    <div className={`inline-flex items-center justify-center gap-3 ${className}`} aria-hidden="true">
      <div className="mascot-float">
        <DoomMascot variant="card" className="h-22 w-22 sm:h-26 sm:w-26" />
      </div>
      <span className="rounded-full border-2 border-[var(--border)] bg-[var(--solar)] px-2.5 py-0.5 text-[11px] font-extrabold shadow-[2px_2px_0_var(--shadow-color)]">
        OR
      </span>
      <div className="mascot-wiggle">
        <BloomMascot variant="card" mood="excited" className="h-22 w-22 sm:h-26 sm:w-26" />
      </div>
    </div>
  );
}

/**
 * Plump kawaii 6-petal butter-yellow daisy accent.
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
      <g stroke="#141414" strokeWidth="4.2">
        <circle cx="18" cy="8.5" r="4.8" />
        <circle cx="26.2" cy="13.2" r="4.8" />
        <circle cx="26.2" cy="22.8" r="4.8" />
        <circle cx="18" cy="27.5" r="4.8" />
        <circle cx="9.8" cy="22.8" r="4.8" />
        <circle cx="9.8" cy="13.2" r="4.8" />
      </g>
      <g fill="#FFE074">
        <circle cx="18" cy="8.5" r="4.8" />
        <circle cx="26.2" cy="13.2" r="4.8" />
        <circle cx="26.2" cy="22.8" r="4.8" />
        <circle cx="18" cy="27.5" r="4.8" />
        <circle cx="9.8" cy="22.8" r="4.8" />
        <circle cx="9.8" cy="13.2" r="4.8" />
      </g>
      <circle cx="18" cy="18" r="5.5" fill="#FFB5E8" stroke="#141414" strokeWidth="2.2" />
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

/**
 * Kawaii neo-brutalist speech-bubble doodle for thesis writing sections.
 */
export function ThesisBubbleDoodle({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="40" cy="70" rx="22" ry="3.5" fill="#141414" fillOpacity="0.12" />
      <path
        d="M14 22C14 15.4 19.4 10 26 10H54C60.6 10 66 15.4 66 22V44C66 50.6 60.6 56 54 56H34L22 65V56H26C19.4 56 14 50.6 14 44V22Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M21 18C22 15.8 24.2 14.5 27 14.5"
        stroke="#FFFDF8"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <rect x="24" y="24" width="22" height="5" rx="2.5" fill="#FFFDF8" stroke="#141414" strokeWidth="2" />
      <rect x="24" y="34" width="32" height="5" rx="2.5" fill="#C4EC6B" stroke="#141414" strokeWidth="2" />
      <rect x="24" y="44" width="18" height="5" rx="2.5" fill="#FF7657" stroke="#141414" strokeWidth="2" />
      <path
        d="M66 10L67.8 5.5L69.6 10L74 11.8L69.6 13.6L67.8 18L66 13.6L61.5 11.8L66 10Z"
        fill="#FFB5E8"
        stroke="#141414"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Opposing Doom & Bloom sparks converging into a shared sky-blue liquidity pool.
 */
export function SharedPoolDoodle({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="40" cy="68" rx="24" ry="4" fill="#141414" fillOpacity="0.12" />
      {/* Left coral drop */}
      <path
        d="M22 13C22 13 28 20 28 24.5C28 27.8 25.3 30.5 22 30.5C18.7 30.5 16 27.8 16 24.5C16 20 22 13 22 13Z"
        fill="#FF7657"
        stroke="#141414"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      {/* Right lime drop */}
      <path
        d="M58 13C58 13 64 20 64 24.5C64 27.8 61.3 30.5 58 30.5C54.7 30.5 52 27.8 52 24.5C52 20 58 13 58 13Z"
        fill="#C4EC6B"
        stroke="#141414"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      {/* Converging motion ticks */}
      <path
        d="M29 31L34 36M51 31L46 36"
        stroke="#141414"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Shared pool bowl */}
      <path
        d="M14 43C14 40.8 15.8 39 18 39H62C64.2 39 66 40.8 66 43V46C66 57 56 64 40 64C24 64 14 57 14 46V43Z"
        fill="#85D3EE"
        stroke="#141414"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <ellipse cx="40" cy="42" rx="25" ry="5.5" fill="#DCF3FB" stroke="#141414" strokeWidth="2.6" />
      <circle cx="40" cy="42" r="5" fill="#FFE074" stroke="#141414" strokeWidth="2.2" />
      <path
        d="M21 51C22 54.5 24.5 57 28 58.2"
        stroke="#FFFDF8"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Pastel pink Stan coin pot with twin lime sprouts for topic liquidity.
 */
export function TopicSproutDoodle({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <ellipse cx="40" cy="70" rx="22" ry="3.5" fill="#141414" fillOpacity="0.12" />
      {/* Twin sprout leaves */}
      <path
        d="M39 36C27 36 18 29 19 20C27 18 35 23 39 32Z"
        fill="#C4EC6B"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <path
        d="M41 36C53 36 62 29 61 20C53 18 45 23 41 32Z"
        fill="#AEE450"
        stroke="#141414"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <path d="M40 31V41" stroke="#141414" strokeWidth="2.8" strokeLinecap="round" />
      {/* Plump pink USDC pot */}
      <rect
        x="21"
        y="40"
        width="38"
        height="26"
        rx="11"
        fill="#FFB5E8"
        stroke="#141414"
        strokeWidth="3"
      />
      <rect
        x="17"
        y="37"
        width="46"
        height="9"
        rx="4.5"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="2.8"
      />
      <path
        d="M27 50C26.8 53.2 27.6 56 29.4 57.8"
        stroke="#FFFDF8"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M64 10L65.6 6L67.2 10L71.2 11.6L67.2 13.2L65.6 17.2L64 13.2L60 11.6L64 10Z"
        fill="#FFE074"
        stroke="#141414"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}
