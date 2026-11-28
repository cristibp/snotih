// Expo push registration is native-only. Browsers do not have Expo push tokens.
export async function registerForPushNotificationsAsync(): Promise<null> {
  return null;
}
