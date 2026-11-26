/**
 * The owner brand lockup, cloned from the inline `<template id="tc-lockup">` in index.html (no
 * asset request). Every clone gets its own gradient/pattern ids, so a hidden copy (for example the
 * Welcome screen after first run) can never break the paint of a visible one.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
let cloneSeq = 0;

/**
 * `variant: 'full'` is the icon tile plus wordmark (Welcome only); `'icon'` crops to the graphite
 * tile for the compact in-app header. Returns null when the page has no lockup template.
 */
export function cloneLockup(variant: 'full' | 'icon', className: string): SVGSVGElement | null {
  const tpl = typeof document === 'undefined' ? null : document.getElementById('tc-lockup');
  if (!(tpl instanceof HTMLTemplateElement)) return null;
  const svg = tpl.content.querySelector('svg')?.cloneNode(true);
  if (!(svg instanceof SVGSVGElement) || svg.namespaceURI !== SVG_NS) return null;
  cloneSeq += 1;
  const suffix = `-c${cloneSeq}`;
  const nodes = [svg, ...Array.from(svg.querySelectorAll('*'))];
  for (const node of nodes) {
    if (node.id) node.id = `${node.id}${suffix}`;
    for (const attr of Array.from(node.attributes)) {
      if (attr.value.includes('url(#')) node.setAttribute(attr.name, attr.value.replace(/url\(#([\w-]+)\)/g, `url(#$1${suffix})`));
    }
  }
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (variant === 'icon') {
    svg.setAttribute('viewBox', '0 0 150 150');
    svg.setAttribute('width', '28');
    svg.setAttribute('height', '28');
  }
  return svg;
}
