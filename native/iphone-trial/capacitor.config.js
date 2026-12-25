const { key } = require("./address.js");

// The page is packed into the app (pack.js), so iOS counts it as secure: motion for the level works only there.
module.exports = {
  appId: "studio.productphoto.trial",
  appName: "Studio Trial",
  webDir: "packed",
  ios: { appendUserAgent: `StudioTrial/${key}` },
};
