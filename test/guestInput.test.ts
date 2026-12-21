import assert from "node:assert/strict";
import { test } from "node:test";
import { initialGuestPath, parseScalarInput } from "../client/guestInput.ts";

test("an explicit missing or ungranted file is unavailable; an absent query keeps the default", () => {
  const files = ["alpha.jl", "nested/beta.jl"];
  assert.deepEqual(initialGuestPath(files, "nested/beta.jl"), { path: "nested/beta.jl", unavailable: false });
  assert.deepEqual(initialGuestPath(files, null), { path: "alpha.jl", unavailable: false });
  assert.deepEqual(initialGuestPath(files, "excluded.jl"), { path: null, unavailable: true });
  assert.deepEqual(initialGuestPath(files, "missing.jl"), { path: null, unavailable: true });
  assert.deepEqual(initialGuestPath([], null), { path: null, unavailable: false });
});

test("shared Console input accepts finite safe numeric scalar assignments only", () => {
  assert.deepEqual(parseScalarInput("speed = -2.5e1"), { name: "speed", value: -25 });
  assert.deepEqual(parseScalarInput(" count_2 = .75 "), { name: "count_2", value: 0.75 });
  for (const input of [
    "ans = 1",
    "x = NaN",
    "x = Inf",
    "x = 9007199254740992",
    'x = begin; touch("bad"); 1; end',
    'include("bad.jl")',
    'x = 1; open("bad", "w") do io end',
    "a+b = 1",
  ])
    assert.equal(parseScalarInput(input), null, input);
});
