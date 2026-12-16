// A figure's thumbnail is taken once something is drawn (julix#154): a blank frame is never kept, and a late first frame
// is waited for.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isBlank, whenDrawn } from "../client/figure/save.ts";

const px = (...rgba: number[]) => Uint8ClampedArray.from(rgba);

test("isBlank: all the paper, or something on it", () => {
  assert.equal(isBlank(px(255, 255, 255, 255, 255, 255, 255, 255)), true);
  assert.equal(isBlank(px(255, 255, 255, 255, 255, 255, 254, 255)), false);
  assert.equal(isBlank(px()), true);
});

test("whenDrawn: waits for the first frame, and gives up after its tries", async () => {
  const waits: number[] = [];
  const wait = async (ms: number) => void waits.push(ms);
  let frames = 0;
  assert.equal(await whenDrawn(() => (++frames < 4 ? null : "png"), { tries: 10, every: 1000, wait }), "png");
  assert.deepEqual(waits, [1000, 1000, 1000], "a blank frame is waited out, not kept");
  assert.equal(await whenDrawn(() => null, { tries: 3, every: 5, wait }), null, "never drawn: no thumbnail");
  let taken = 0;
  assert.equal(
    await whenDrawn(
      () => {
        taken++;
        return "x";
      },
      { tries: 5, every: 1, wait },
      () => false,
    ),
    null,
    "unmounted: none",
  );
  assert.equal(taken, 0);
});
