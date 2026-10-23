// frontend/src/components/common/HintTooltip.tsx
import React from 'react';
import { Info } from 'lucide-react';

interface HintTooltipProps {
  /** Tooltip text shown on hover / keyboard focus */
  text: string;
  /** Horizontal anchoring of the popup relative to the label */
  align?: 'left' | 'center' | 'right';
  /** Show the small ⓘ icon next to the label */
  showIcon?: boolean;
  children: React.ReactNode;
}

const ALIGN_CLASS: Record<NonNullable<HintTooltipProps['align']>, string> = {
  left: 'left-0',
  center: 'left-1/2 transform -translate-x-1/2',
  right: 'right-0',
};

/**
 * Lightweight CSS-only tooltip (no portal, no JS state). The popup opens below the
 * label, so it works inside table headers and stat cards. normal-case / tracking-normal
 * undo the uppercase styling that headers and card labels apply to their text.
 */
export const HintTooltip: React.FC<HintTooltipProps> = ({
  text,
  align = 'left',
  showIcon = true,
  children,
}) => (
  <span className="relative inline-flex items-center gap-1 group" tabIndex={0}>
    {children}
    {showIcon && (
      <Info
        className="w-3.5 h-3.5 flex-shrink-0 text-gray-400 group-hover:text-gray-600 group-focus:text-gray-600"
        aria-hidden="true"
      />
    )}
    <span
      role="tooltip"
      className={`pointer-events-none absolute top-full mt-2 ${ALIGN_CLASS[align]} z-30 w-64
        rounded-md bg-gray-900 px-3 py-2 text-left text-xs font-normal normal-case tracking-normal
        leading-snug text-white shadow-lg whitespace-normal
        opacity-0 invisible transition-opacity duration-150
        group-hover:opacity-100 group-hover:visible group-focus:opacity-100 group-focus:visible`}
    >
      {text}
    </span>
  </span>
);

export default HintTooltip;
