import React from 'react';
import {
  I18nManager, Modal, ScrollView as NativeScrollView, StyleSheet,
  TouchableOpacity as NativeTouchableOpacity, View as NativeView,
} from 'react-native';
import { gapSpacing } from './gapSpacing';

let flexGapSupported: boolean | undefined;

export function supportsFlexGap(): boolean {
  if (typeof document === 'undefined' || !document.body) return true;
  if (flexGapSupported !== undefined) return flexGapSupported;
  // CSS.supports('gap') gives a false positive with grid-only support.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;display:flex;flex-direction:column;row-gap:1px;padding:0;border:0;';
  for (let i = 0; i < 2; i++) {
    const child = document.createElement('div');
    child.style.cssText = 'height:1px;min-height:1px;padding:0;border:0;margin:0;';
    probe.appendChild(child);
  }
  document.body.appendChild(probe);
  flexGapSupported = probe.scrollHeight === 3;
  document.body.removeChild(probe);
  return flexGapSupported;
}

function flattenChildren(children: React.ReactNode, prefix = ''): React.ReactNode[] {
  return React.Children.toArray(children).reduce<React.ReactNode[]>((result, child, index) => {
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      const key = prefix + (child.key ?? index);
      if (child.type === React.Fragment) result.push(...flattenChildren(child.props.children, key + '/'));
      else result.push(React.cloneElement(child, { key }));
    } else result.push(child);
    return result;
  }, []);
}

function withGapFallback(props: any, styleProp: 'style' | 'contentContainerStyle') {
  const style = {
    // ScrollView applies this direction internally; its content style often
    // supplies only a gap, so account for horizontal scrolling here too.
    flexDirection: styleProp === 'contentContainerStyle' && props.horizontal ? 'row' : 'column',
    ...StyleSheet.flatten(props[styleProp]),
  };
  if (!(style.gap || style.rowGap || style.columnGap) || supportsFlexGap()) return props;
  const children = flattenChildren(props.children);
  // Portals and absolute overlays do not participate in flex spacing.
  const items = children.filter((child): child is React.ReactElement<any> => {
    if (!React.isValidElement(child) || child.type === Modal) return false;
    const childStyle = StyleSheet.flatten((child.props as any).style);
    return childStyle?.position !== 'absolute' && childStyle?.display !== 'none';
  });
  const spacing = gapSpacing(style, items.map(child => StyleSheet.flatten(child.props.style) || {}), I18nManager.isRTL);
  let index = 0;
  return {
    ...props,
    [styleProp]: [props[styleProp], spacing.container],
    children: children.map(child => {
      if (!items.includes(child as React.ReactElement)) return child;
      const item = child as React.ReactElement<any>;
      return React.cloneElement(item, { style: [item.props.style, spacing.children[index++]] });
    }),
  };
}

export const View = React.forwardRef<React.ElementRef<typeof NativeView>, React.ComponentProps<typeof NativeView>>(
  (props, ref) => <NativeView {...withGapFallback(props, 'style')} ref={ref} />
);
View.displayName = 'CompatView';

export const TouchableOpacity = React.forwardRef<React.ElementRef<typeof NativeTouchableOpacity>, React.ComponentProps<typeof NativeTouchableOpacity>>(
  (props, ref) => <NativeTouchableOpacity {...withGapFallback(props, 'style')} ref={ref} />
);
TouchableOpacity.displayName = 'CompatTouchableOpacity';

export const ScrollView = React.forwardRef<NativeScrollView, React.ComponentProps<typeof NativeScrollView>>(
  (props, ref) => <NativeScrollView {...withGapFallback(props, 'contentContainerStyle')} ref={ref} />
);
ScrollView.displayName = 'CompatScrollView';
