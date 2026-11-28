// Metro selects storage.web.ts for browsers; native keeps its existing backend.
export { default } from '@react-native-async-storage/async-storage';
export function readStoredValue(_key: string): string | null {
  return null;
}
