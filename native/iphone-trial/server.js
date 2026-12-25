// The page asks for "/api/...", which inside the app is the app itself: those requests and pictures go to the test
// server instead. Pictures are asked for with CORS from the first time on, so the page may read their pixels (saving,
// collages, edge check) and no copy without that permission is ever kept.
(() => {
  const server = "SERVER_ADDRESS";
  const to = (u) => {
    const s = u instanceof URL ? u.href : u;
    if (typeof s !== "string") return u;
    const path = s.startsWith(location.origin + "/") ? s.slice(location.origin.length) : s;
    return /^\/(api|trial)\//.test(path) ? server + path : u;
  };
  const { fetch } = window;
  window.fetch = (u, init) => fetch.call(window, to(u), init);
  const { open } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, u, ...rest) { return open.call(this, method, to(u), ...(rest.length ? rest : [true])); };

  const sources = (v) => String(v).split(/,\s+/).map((one) => one.replace(/^\S+/, to)).join(", ");
  const kinds = [[HTMLImageElement, { src: to, srcset: sources }], [SVGImageElement, { href: to }]];
  const { setAttribute } = Element.prototype;
  const set = (el, name, value) => {
    const change = kinds.find(([kind]) => el instanceof kind)?.[1][String(name).toLowerCase()];
    const next = change ? change(value) : value;
    if (next !== value) setAttribute.call(el, "crossorigin", "anonymous");
    return setAttribute.call(el, name, next);
  };
  Element.prototype.setAttribute = function (name, value) { return set(this, name, value); };
  for (const name of ["src", "srcset"]) {
    const was = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, name);
    Object.defineProperty(HTMLImageElement.prototype, name, { ...was, set(value) { set(this, name, value); } });
  }
})();
