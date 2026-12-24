import { expect, it } from "vitest";
import { fits } from "./picture";

it("an older server gives no number: everything fits, as before", () => {
  expect(fits({ picture: 4, cutoutRevision: 1 }, undefined)).toBe("yes");
  expect(fits({}, undefined)).toBe("yes");
});
it("two numbers decide, whatever the cutout says", () => {
  expect(fits({ picture: 4, cutoutRevision: 1 }, 4)).toBe("yes");
  expect(fits({ picture: 0, cutoutRevision: 9 }, 4)).toBe("no");
  // Undone there: an earlier number again
  expect(fits({ picture: 4, cutoutRevision: 5 }, 2, [3])).toBe("no");
});
it("a copy from before the app kept the number: its cutout tells, with the server's own list", () => {
  expect(fits({ cutoutRevision: 1 }, 0, [1])).toBe("yes");
  expect(fits({ cutoutRevision: 1 }, 0)).toBe("unsure"); // Perhaps of a retake that was undone: ask for the list
  expect(fits({}, 0)).toBe("yes");
  // Backend 2's run: cutouts 1, 3 and 5, one per picture, and the second retake undone (picture 2)
  expect(fits({ cutoutRevision: 1 }, 2, [3])).toBe("no");
  expect(fits({ cutoutRevision: 3 }, 2, [3])).toBe("yes");
  expect(fits({ cutoutRevision: 5 }, 2, [3])).toBe("no");
  expect(fits({ cutoutRevision: 5 }, 2)).toBe("unsure");
  expect(fits({ cutoutRevision: 5 }, 0, [3])).toBe("unsure");
});
it("no number and no cutout on a retaken photo: nobody can tell", () => {
  expect(fits({ cutoutRevision: null }, 2, [3])).toBe("unsure");
});
