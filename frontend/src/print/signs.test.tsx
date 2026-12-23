import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyDetails, type SaleDetails } from "./plan";
import { FlyerLink, TagSheets, YardSign } from "./SaleSigns";
import { perSheet, qrCells, qrTarget, signDate, signHours, signWhere, tagSheets } from "./signs";
import { readSetup } from "./store";

const items = (n: number, price = "") => Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}`, title: `Test item ${i + 1}`, price }));
const details = (patch: Partial<SaleDetails> = {}): SaleDetails => ({ ...emptyDetails(), ...patch });
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

describe("price tag grid", () => {
  it("fits 30 tags of 2 x 1 in and 20 of 2 x 2 in on a sheet", () => {
    expect(perSheet("2x1")).toBe(30);
    expect(perSheet("2x2")).toBe(20);
  });
  it("fills out every sheet, the last with blank tags", () => {
    expect(tagSheets(items(0), "2x1").map((s) => s.length)).toEqual([30]);
    expect(tagSheets(items(30), "2x1").map((s) => s.length)).toEqual([30]);
    expect(tagSheets(items(31), "2x1").map((s) => s.length)).toEqual([30, 30]);
    expect(tagSheets(items(21), "2x2").map((s) => s.length)).toEqual([20, 20]);
    const sheets = tagSheets(items(21), "2x2");
    expect(sheets.flat().filter((t) => t.key).map((t) => t.key)).toEqual(items(21).map((i) => i.key));
    expect(sheets[1].filter((t) => !t.key)).toHaveLength(19);
  });
  it("renders one tag per spot on each sheet", () => {
    const html = renderToStaticMarkup(<TagSheets items={items(5)} size="2x2" offer={false} saleTitle="Sale" />);
    expect(count(html, /class="sheet tag-sheet tags-2x2"/g)).toBe(1);
    expect(count(html, /class="tag"/g)).toBe(20);
    expect(count(html, /data-tag="item"/g)).toBe(5);
  });
  it("shortens long titles", () => {
    const long = "Word ".repeat(30);
    const [sheet] = tagSheets([{ key: "a", title: long, price: "" }], "2x1");
    expect(sheet[0].title.length).toBeLessThanOrEqual(29);
    expect(sheet[0].title.endsWith("…")).toBe(true);
  });
});

describe("tag prices", () => {
  it("shows no price unless the seller typed one", () => {
    const html = renderToStaticMarkup(<TagSheets items={[{ key: "a", title: "Test item", price: "" }, { key: "b", title: "Other", price: "  " }]} size="2x1" offer={false} saleTitle="Sale" />);
    expect(html).not.toMatch(/\$\d/);
    expect(count(html, /\$____/g)).toBe(30);
  });
  it("shows exactly the typed price, in large type", () => {
    const html = renderToStaticMarkup(<TagSheets items={[{ key: "a", title: "Test item", price: "40" }, { key: "b", title: "Other", price: "Free" }]} size="2x1" offer={false} saleTitle="Sale" />);
    expect(html).toContain('<p class="tag-price">$40</p>');
    expect(html).toContain('<p class="tag-price">Free</p>');
    expect(count(html, /\$\d/g)).toBe(1);
  });
  it("adds make an offer only when asked", () => {
    const off = renderToStaticMarkup(<TagSheets items={items(1)} size="2x1" offer={false} saleTitle="Sale" />);
    const on = renderToStaticMarkup(<TagSheets items={items(1)} size="2x1" offer saleTitle="Sale" />);
    expect(off).not.toMatch(/offer/i);
    expect(count(on, /or make an offer/g)).toBe(30);
  });
});

describe("yard sign address rule", () => {
  const addr = { address: "123 Test Lane", crossStreets: "Elm St & 4th Ave" };
  it("shows no exact address by default", () => {
    expect(emptyDetails().showAddress).toBe(false);
    expect(signWhere(details(addr))).toEqual({ address: "", cross: "Elm St & 4th Ave" });
    const html = renderToStaticMarkup(<YardSign details={details(addr)} headline="" arrow="left" />);
    expect(html).not.toContain("123 Test Lane");
    expect(html).toContain("Elm St &amp; 4th Ave");
  });
  it("shows it only when typed and ticked", () => {
    expect(signWhere(details({ ...addr, showAddress: true })).address).toBe("123 Test Lane");
    expect(signWhere(details({ address: "  ", showAddress: true })).address).toBe("");
    const html = renderToStaticMarkup(<YardSign details={details({ ...addr, showAddress: true })} headline="" arrow="right" />);
    expect(html).toContain("123 Test Lane");
  });
  it("reads old saved setups with the tick off", () => {
    const saved = JSON.stringify({ details: { address: "123 Test Lane" }, tags: { size: "9x9" }, sign: { arrow: "up" } });
    const setup = readSetup({ getItem: () => saved });
    expect(setup.details.showAddress).toBe(false);
    expect(setup.tags.size).toBe("2x1");
    expect(setup.sign.arrow).toBe("right");
  });
  it("has the headline, day, hours and arrow, and no sign-rules line on the page", () => {
    const html = renderToStaticMarkup(<YardSign details={details({ date: "2026-12-26", start: "08:00", end: "14:30" })} headline="" arrow="straight" />);
    expect(html).toContain("GARAGE SALE");
    expect(html).toContain("SAT DEC 26");
    expect(html).toContain("8 AM – 2:30 PM");
    expect(html).toContain("rotate(-90 50 50)");
    expect(html).not.toMatch(/sign rules/i);
    expect(renderToStaticMarkup(<YardSign details={details()} headline="Moving Sale" arrow="left" />)).toContain("Moving Sale");
  });
  it("formats dates and hours short", () => {
    expect(signDate("2026-12-27")).toBe("SUN DEC 27");
    expect(signDate("bad")).toBe("");
    expect(signHours({ start: "", end: "" })).toBe("");
    expect(signHours({ start: "07:15", end: "" })).toBe("FROM 7:15 AM");
  });
});

describe("flyer QR code", () => {
  it("has no QR code and no spot without a link", () => {
    expect(qrCells("")).toBeNull();
    expect(qrCells("   ")).toBeNull();
    expect(renderToStaticMarkup(<FlyerLink link="" />)).toBe("");
    expect(renderToStaticMarkup(<FlyerLink link="  " />)).toBe("");
  });
  it("draws a QR code with the link printed beside it", () => {
    const html = renderToStaticMarkup(<FlyerLink link=" example.com/mysale " />);
    expect(html).toContain('class="qr filled"');
    expect(html).toContain("<svg");
    expect(html).toContain("example.com/mysale</p>");
    const cells = qrCells("example.com/mysale");
    expect(cells?.n).toBeGreaterThanOrEqual(21);
    expect(cells?.dark.length).toBeGreaterThan(0);
  });
  it("points the QR code at https when no scheme is typed", () => {
    expect(qrTarget("example.com/a")).toBe("https://example.com/a");
    expect(qrTarget("http://example.com/a")).toBe("http://example.com/a");
  });
});
