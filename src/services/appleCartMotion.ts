/**
 * Apple-style split-axis 3D parabolic fly-to-cart + Dynamic Island glass pill motion.
 * Strictly visual choreography (Web Animations API, GPU-composited) adapted to
 * the app's luxury architectural obsidian & warm sand identity.
 */

const SPRING_EASE = 'cubic-bezier(0.32, 1.4, 0.5, 1)';
const ARC_X_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';
const ARC_Y_EASE = 'cubic-bezier(0.5, 0, 0.2, 1)';

let activeIslandEl: HTMLElement | null = null;
let activeWrapEl: HTMLElement | null = null;

export interface AppleCartFlightOptions {
  sourceRect?: DOMRect | null;
  targetEl: HTMLElement | null;
  badgeEl?: HTMLElement | null;
  imageUrl?: string;
  productName: string;
  totalLabel?: string;
  onLand?: () => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

function createFixedLayer(cssText: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = `position:fixed;pointer-events:none;z-index:90;${cssText}`;
  document.body.appendChild(el);
  return el;
}

function playAndCleanup(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions
): Animation {
  const anim = el.animate(keyframes, { fill: 'both', ...options });
  anim.onfinish = () => el.remove();
  return anim;
}

function safeEscapeText(value: string): string {
  const div = document.createElement('div');
  div.textContent = value;
  return div.innerHTML;
}

/**
 * Triggers the elastic cart bounce, badge spring pop, and frosted Dynamic Island reveal.
 */
export function triggerAppleCartLand({
  targetEl,
  badgeEl,
  imageUrl,
  productName,
  totalLabel,
}: Pick<AppleCartFlightOptions, 'targetEl' | 'badgeEl' | 'imageUrl' | 'productName' | 'totalLabel'>): void {
  if (!targetEl || prefersReducedMotion()) return;

  const rect = targetEl.getBoundingClientRect();

  // Elastic spring bounce on the cart button
  targetEl.animate(
    [
      { transform: 'scale(0.8)' },
      { transform: 'scale(1.18) rotate(-10deg)' },
      { transform: 'scale(1.05) rotate(7deg)' },
      { transform: 'rotate(-3deg)' },
      { transform: 'none' },
    ],
    { duration: 800, easing: 'ease-out' }
  );

  // Spring pop on the cart count badge
  if (badgeEl) {
    badgeEl.animate(
      [
        { transform: 'translateY(14px) scale(0.4)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 600, easing: SPRING_EASE }
    );
  }

  // Dynamic Island frosted glass pill extending out from the cart button
  activeIslandEl?.remove();
  activeIslandEl = null;

  const maxW = Math.min(310, Math.max(200, window.innerWidth - 24));
  const gap = 10;
  // In RTL the cart button typically sits near the left edge of the header;
  // place pill to its right if space permits, otherwise below it aligned safely inside viewport.
  const spaceOnRight = window.innerWidth - rect.right - gap - 12;
  const openSide = spaceOnRight >= 210;

  const pillHeight = Math.max(54, Math.min(62, rect.height + 16));
  const pillWidth = openSide ? Math.min(300, spaceOnRight) : Math.min(maxW, 300);
  const pillTop = openSide
    ? Math.max(8, rect.top + rect.height / 2 - pillHeight / 2)
    : Math.min(window.innerHeight - pillHeight - 12, rect.bottom + 10);
  const pillLeft = openSide
    ? rect.right + gap
    : Math.max(12, Math.min(window.innerWidth - pillWidth - 12, rect.left));

  const island = createFixedLayer(
    `left:${pillLeft}px;top:${pillTop}px;width:${pillWidth}px;height:${pillHeight}px;` +
      `display:flex;align-items:center;gap:10px;padding:7px 10px;direction:rtl;` +
      `overflow:hidden;white-space:nowrap;border-radius:22px;` +
      `background:rgba(20,19,17,0.82);border:1px solid rgba(200,169,126,0.52);` +
      `backdrop-filter:blur(22px) saturate(1.8);-webkit-backdrop-filter:blur(22px) saturate(1.8);` +
      `color:#FAF9F6;box-shadow:0 20px 50px rgba(17,16,14,0.34),inset 0 1px 0 rgba(255,255,255,0.12);` +
      `font-family:var(--font-sans,"IBM Plex Sans Arabic",system-ui,sans-serif);`
  );
  island.style.transformOrigin = openSide ? 'left center' : 'top center';

  const thumbSize = pillHeight - 14;
  const thumbHtml = imageUrl
    ? `<img src="${safeEscapeText(imageUrl)}" alt="" style="flex:none;width:${thumbSize}px;height:${thumbSize}px;border-radius:14px;object-fit:cover;border:1px solid rgba(200,169,126,0.45);box-shadow:0 4px 12px rgba(0,0,0,0.3);" />`
    : `<div style="flex:none;width:${thumbSize}px;height:${thumbSize}px;border-radius:14px;background:linear-gradient(135deg,#2E2B26,#171614);border:1px solid rgba(200,169,126,0.45);display:flex;align-items:center;justify-content:center;color:#C8A97E;font-weight:700;font-size:15px;">✦</div>`;

  const subtitleText = totalLabel
    ? `أُضيف للسلة · الإجمالي ${safeEscapeText(totalLabel)}`
    : 'أُضيف المنتج إلى السلة';

  island.innerHTML =
    `${thumbHtml}` +
    `<div style="min-width:0;flex:1;line-height:1.38;">` +
    `<div style="font-size:12.5px;font-weight:700;color:#FAF9F6;overflow:hidden;text-overflow:ellipsis;">${safeEscapeText(productName)}</div>` +
    `<div style="font-size:11px;font-weight:500;color:#E8CEAA;overflow:hidden;text-overflow:ellipsis;">${subtitleText}</div>` +
    `</div>`;

  const shut: Keyframe = {
    clipPath: openSide ? 'inset(0 100% 0 0 round 22px)' : 'inset(0 0 100% 0 round 22px)',
    transform: 'scale(0.7)',
    opacity: 0,
    filter: 'blur(10px)',
  };
  const open: Keyframe = {
    clipPath: 'inset(0 0 0 0 round 22px)',
    transform: 'none',
    opacity: 1,
    filter: 'blur(0px)',
  };

  activeIslandEl = island;
  const anim = playAndCleanup(
    island,
    [
      { ...shut, easing: SPRING_EASE },
      { ...open, offset: 0.18 },
      { ...open, offset: 0.85, easing: 'ease-in' },
      shut,
    ],
    { duration: 2800 }
  );
  anim.onfinish = () => {
    island.remove();
    if (activeIslandEl === island) activeIslandEl = null;
  };
}

/**
 * Triggers the full Apple-style split-axis 3D parabolic flight from sourceRect to targetEl,
 * culminating in elastic cart bounce, badge pop, and Dynamic Island reveal.
 */
export function triggerAppleFlyToCart({
  sourceRect,
  targetEl,
  badgeEl,
  imageUrl,
  productName,
  totalLabel,
  onLand,
}: AppleCartFlightOptions): void {
  if (!targetEl || !sourceRect || prefersReducedMotion()) {
    onLand?.();
    if (targetEl && !prefersReducedMotion()) {
      triggerAppleCartLand({ targetEl, badgeEl, imageUrl, productName, totalLabel });
    }
    return;
  }

  activeWrapEl?.remove();
  activeWrapEl = null;

  const targetRect = targetEl.getBoundingClientRect();
  const dx = targetRect.left + targetRect.width / 2 - (sourceRect.left + sourceRect.width / 2);
  const dy = targetRect.top + targetRect.height / 2 - (sourceRect.top + sourceRect.height / 2);

  const safeW = Math.max(56, Math.min(sourceRect.width, 360));
  const safeH = Math.max(56, Math.min(sourceRect.height, 360));
  const startLeft = sourceRect.left + (sourceRect.width - safeW) / 2;
  const startTop = sourceRect.top + (sourceRect.height - safeH) / 2;
  const endScale = Math.max(0.14, 48 / safeH);
  const midScale = (1 + endScale) / 2.6;

  // Split-axis outer wrapper drives smooth horizontal ease
  const wrap = createFixedLayer('inset:0;overflow:hidden;');
  wrap.style.zIndex = '95';
  const ghost = document.createElement('div');
  ghost.style.cssText =
    `position:absolute;left:${startLeft}px;top:${startTop}px;` +
    `width:${safeW}px;height:${safeH}px;border-radius:18px;overflow:hidden;` +
    `border:1.5px solid rgba(200,169,126,0.75);background:#181715;` +
    `box-shadow:0 30px 70px rgba(17,16,14,0.42),0 0 0 1px rgba(255,255,255,0.18) inset;` +
    `will-change:transform,opacity,border-radius;`;

  if (imageUrl) {
    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = '';
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
    ghost.appendChild(img);
  } else {
    ghost.style.background = 'linear-gradient(135deg,#2E2B26,#141311)';
  }

  wrap.appendChild(ghost);
  activeWrapEl = wrap;

  // Horizontal axis animation
  wrap.animate(
    [{ transform: 'translateX(0)' }, { transform: `translateX(${dx}px)` }],
    { duration: 900, easing: ARC_X_EASE, fill: 'forwards' }
  );

  // Vertical axis + 3D perspective tilt & shrink into cart icon
  ghost.animate(
    [
      { transform: 'none', borderRadius: '18px', opacity: 1 },
      {
        transform: `translateY(${dy * 0.55}px) perspective(900px) rotateX(24deg) rotateY(-18deg) scale(${midScale})`,
        borderRadius: '24px',
        opacity: 0.96,
        offset: 0.45,
      },
      {
        transform: `translateY(${dy}px) scale(${(endScale * safeH) / safeW},${endScale})`,
        borderRadius: '50%',
        opacity: 0.35,
      },
    ],
    { duration: 900, easing: ARC_Y_EASE, fill: 'forwards' }
  );

  window.setTimeout(() => {
    wrap.remove();
    if (activeWrapEl === wrap) activeWrapEl = null;
    onLand?.();
    triggerAppleCartLand({ targetEl, badgeEl, imageUrl, productName, totalLabel });
  }, 900);
}
