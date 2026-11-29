import type { ChainId } from './model.ts';
/** Small, decorative network marks; accessible names come from adjacent full names. */
export function chainIcon(chain: ChainId): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '24'); svg.setAttribute('height', '24'); svg.setAttribute('aria-hidden', 'true');
  const paths: Record<ChainId, string> = {
    ethereum: 'M12 1 5 12l7 4 7-4z M5 14l7 9 7-9-7 4z',
    base: 'M22 11H7v2h15a10 10 0 1 1 0-2',
    arbitrum: 'M12 1 22 7v10l-10 6L2 17V7z M7 16l5-10 5 10h-3l-2-5-2 5z',
    avalanche: 'M12 2 2 21h12l-6-1 5-10 5 11h4z',
    robinhood: 'M5 22 9 7 21 2 15 15 9 17z',
    solana: 'M5 3h17l-4 4H1z M1 10h17l4 4H5z M5 17h17l-4 4H1z',
    ton: 'M2 4h20L12 22z M12 5v16',
  };
  const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', paths[chain]); path.setAttribute('fill', 'currentColor'); svg.append(path); return svg;
}
