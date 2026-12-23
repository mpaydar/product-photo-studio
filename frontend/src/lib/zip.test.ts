/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crc32, makeZip } from "./zip";

const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

/** Opens the ZIP with Python's zipfile, a standard reader that checks every CRC. */
function readBack(zip: Uint8Array): { name: string; size: number; crc: number }[] {
  const dir = mkdtempSync(join(tmpdir(), "zip-test-"));
  try {
    const file = join(dir, "t.zip");
    writeFileSync(file, zip);
    const script = "import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps([{'name':i.filename,'size':i.file_size,'crc':i.CRC} for i in z.infolist()]))";
    return JSON.parse(execFileSync("python3", ["-c", script, file], { encoding: "utf8" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("round-trips through a standard reader, with non-ASCII names and more than 20 files", async () => {
    const entries = [
      { name: "café-crème_1.jpg", data: bytes(5000, 1) },
      { name: "ニンテンドー-switch.jpg", data: bytes(1234, 2) },
      { name: "listing.txt", data: "Dell Latitude 7490 – Tested, Works\n" },
      { name: "empty.txt", data: "" },
      ...Array.from({ length: 22 }, (_, i) => ({ name: `photo-${i + 1}.jpg`, data: bytes(100 + i * 37, i) })),
    ];
    const zip = new Uint8Array(await makeZip(entries, new Date(2026, 11, 22, 15, 30, 10)).arrayBuffer());
    const read = readBack(zip);
    expect(read.map((r) => r.name)).toEqual(entries.map((e) => e.name));
    entries.forEach((e, i) => {
      const data = typeof e.data === "string" ? new TextEncoder().encode(e.data) : e.data;
      expect(read[i].size).toBe(data.length);
      expect(read[i].crc).toBe(crc32(data));
    });
  });

  it("is also read by unzip, where installed", async () => {
    const zip = new Uint8Array(await makeZip([{ name: "über.txt", data: "hi" }]).arrayBuffer());
    let has = true;
    try {
      execFileSync("unzip", ["-v"], { stdio: "ignore" });
    } catch {
      has = false;
    }
    if (!has) return;
    const dir = mkdtempSync(join(tmpdir(), "zip-test-"));
    try {
      writeFileSync(join(dir, "t.zip"), zip);
      expect(execFileSync("unzip", ["-t", join(dir, "t.zip")], { encoding: "utf8" })).toMatch(/No errors detected/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
