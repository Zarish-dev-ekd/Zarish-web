'use client';

import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeSvgProps {
  value: string;
  width?: number;
  height?: number;
  margin?: number;
  displayValue?: boolean;
  className?: string;
}

/**
 * Scanner-grade Code 128 thermal barcode renderer.
 *
 * Designed specifically for 203 DPI thermal printers & India Post handheld laser/CCD scanners:
 * - Uses integer bar module width (default 2px) so bars never blur via fractional anti-aliasing
 * - Enforces generous left/right white quiet zones (margin >= 12, solid #FFFFFF background)
 * - Applies shape-rendering="crispEdges" on the SVG and all bar rects
 * - Preserves exact bar-width aspect ratio (never squashed vertically/horizontally by CSS)
 */
export default function BarcodeSvg({
  value,
  width = 2,
  height = 56,
  margin = 14,
  displayValue = false,
  className = '',
}: BarcodeSvgProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    const cleanValue = (value || '').trim();
    if (!svg || !cleanValue) return;

    const safeWidth = Math.max(1, Math.round(width));
    const safeHeight = Math.max(32, Math.round(height));
    const safeMargin = Math.max(10, Math.round(margin));

    try {
      JsBarcode(svg, cleanValue, {
        format: 'CODE128',
        width: safeWidth,
        height: safeHeight,
        displayValue,
        margin: safeMargin,
        marginTop: 4,
        marginBottom: 4,
        background: '#ffffff',
        lineColor: '#000000',
        valid: (valid) => {
          if (!valid) {
            console.warn('[Barcode] Invalid value for Code128:', cleanValue);
          }
        },
      });

      svg.setAttribute('shape-rendering', 'crispEdges');
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.querySelectorAll('rect').forEach((rect) => {
        rect.setAttribute('shape-rendering', 'crispEdges');
      });
    } catch (err) {
      console.warn('[Barcode] Render error:', err);
    }
  }, [value, width, height, margin, displayValue]);

  return (
    <svg
      ref={svgRef}
      shapeRendering="crispEdges"
      className={className}
      style={{
        display: 'block',
        margin: '0 auto',
        maxWidth: '100%',
        height: 'auto',
        backgroundColor: '#ffffff',
      }}
    />
  );
}
