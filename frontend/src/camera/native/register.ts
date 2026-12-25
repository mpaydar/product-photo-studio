import { Capacitor, registerPlugin } from "@capacitor/core";

// Capacitor puts a plugin under Capacitor.Plugins, where studioCamera() looks, only once it's registered. Imported by
// everything that asks for it. Does something only in the iPhone app with our plugin; in a browser nothing.
if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("StudioCamera")) registerPlugin("StudioCamera");
