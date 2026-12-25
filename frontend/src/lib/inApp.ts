/**
 * Inside the iPhone app, not a browser. Files leave it only through the share sheet: a download link does nothing there,
 * so none is offered, and nothing is called saved because of one.
 */
export const inApp = (): boolean => !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

/** Where the save buttons would be, when the app can't open the share sheet for this file. */
export const CANT_SAVE = "Saving isn't ready in this trial yet.";

/**
 * After the share sheet closed with nothing shared. iOS says the same whether the seller cancelled or didn't allow
 * adding to Photos, and after that leaves Save Image out without a word.
 */
export const NO_SAVE_IMAGE = "Didn't see Save Image? Allow Photos for Studio Trial in Settings.";
