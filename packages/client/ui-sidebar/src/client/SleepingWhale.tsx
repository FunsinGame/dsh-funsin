/**
 * The frame brand's fallback mark: the product's sleeping-whale artwork.
 *
 * The mark carries its own colour instead of `currentColor`, so it keeps one
 * appearance on both theme bands. Its 96 px source is the whale's body without
 * the drifting snores above it: at the 24 px band size those strokes read as
 * specks, and the closed eye states the sleeping expression on its own.
 */
import type { IconProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import markUrl from './assets/brand-whale.png'

/**
 * Render the sleeping-whale mark.
 * @param props.size - square edge in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the mark image (aria-hidden; pair it with the wordmark for accessibility).
 */
export function SleepingWhale({ size = 24, className }: IconProps) {
  return <img className={className} src={markUrl} width={size} height={size} alt="" draggable={false} />
}
