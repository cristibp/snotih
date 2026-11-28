type SpacingStyle = Record<string, any>;

function margin(style: SpacingStyle, side: string): number {
  const axis = side === 'Left' || side === 'Right' ? 'Horizontal' : 'Vertical';
  const value = style['margin' + side] ?? style['margin' + axis] ?? style.margin ?? 0;
  return typeof value === 'number' ? value : 0;
}

// Current app gaps/margins are numeric. This is only used after a flex-gap probe.
export function gapSpacing(style: SpacingStyle, childStyles: SpacingStyle[], rtl = false) {
  const rowGap = Number(style.rowGap ?? style.gap ?? 0);
  const columnGap = Number(style.columnGap ?? style.gap ?? 0);
  const row = (style.flexDirection || 'column').indexOf('row') === 0;
  const reversed = (style.flexDirection || '').indexOf('reverse') !== -1;
  const wrapping = style.flexWrap === 'wrap' || style.flexWrap === 'wrap-reverse';
  const container: SpacingStyle = { gap: undefined, rowGap: undefined, columnGap: undefined };
  const childOverrides = childStyles.map(() => ({} as SpacingStyle));
  if (childStyles.length === 0) return { container, children: childOverrides };

  if (wrapping) {
    // Half margins preserve spacing across wrapped lines; compensate outer edges.
    for (const [side, gap] of [['Left', columnGap], ['Right', columnGap], ['Top', rowGap], ['Bottom', rowGap]] as const) {
      container['margin' + side] = margin(style, side) - gap / 2;
      childStyles.forEach((child, index) => {
        childOverrides[index]['margin' + side] = margin(child, side) + gap / 2;
      });
    }
  } else {
    const side = row ? (reversed !== rtl ? 'Right' : 'Left') : (reversed ? 'Bottom' : 'Top');
    const gap = row ? columnGap : rowGap;
    childStyles.forEach((child, index) => {
      if (index > 0) childOverrides[index]['margin' + side] = margin(child, side) + gap;
    });
  }
  return { container, children: childOverrides };
}
