/**
 * Inside the iPhone app, not a browser. Files leave it only through the share sheet: a download link does nothing there,
 * so none is offered, and nothing is called saved because of one.
 */
export const inApp = (): boolean => !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

/** Where the save buttons would be, when the app can't open the share sheet for this file. */
export const CANT_SAVE = "Saving isn't ready in this trial yet.";
