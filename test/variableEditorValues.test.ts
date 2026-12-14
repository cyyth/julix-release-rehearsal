// The variable editor (Workspace, Open…) sets a variable to what it shows, and untouched values stay as they were (julix
// QA E1): NaN, Inf and -Inf are not null (which was NaN), an integer past 2^53 is its digits and not a rounded double,
// and the code the server runs says each as Julia reads it. Unit tests; the page's PUT is in variableEditor.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { editedType, valueCode } from "../server/session.ts";
import { exactCells } from "../shared/numbers.ts";

const INF = Number.POSITIVE_INFINITY;
// the grid holds what toNumber made of the values: doubles
const grid = [1, Number.NaN, INF, -INF, 0.5];
const was = [1, "NaN", "Inf", "-Inf", 0.1234567891];

test("a cell the editor did not touch goes back as it was: NaN, Inf and -Inf stay, not null", () => {
  // the last cell edited to 0.5; the others are the doubles of what it opened on
  assert.deepEqual(exactCells(grid, was), [1, "NaN", "Inf", "-Inf", 0.5]);
  // what was sent as JSON arrives whole: no null in it
  assert.equal(JSON.stringify(exactCells(grid, was)).includes("null"), false);
  // a typed NaN, Inf, -Inf (the editor accepts them) go as text too
  assert.deepEqual(exactCells([Number.NaN, INF, -INF], [1, 2, 3]), ["NaN", "Inf", "-Inf"]);
});

test("an integer past 2^53 goes back as its digits, untouched or moved", () => {
  const ints = ["9223372036854775807", "-9223372036854775808", "9007199254740993", 5];
  const doubles = ints.map(Number);
  assert.deepEqual(exactCells(doubles, ints), ints, "untouched");
  // the last edited: the others keep their digits
  assert.deepEqual(exactCells([...doubles.slice(0, 3), 7], ints), [...ints.slice(0, 3), 7]);
  // a row dropped: the ones after it moved, and are found by their value
  assert.deepEqual(exactCells(doubles.slice(1), ints), ints.slice(1));
  assert.equal(exactCells(Number(ints[0]), ints[0]), ints[0], "a scalar");
  // a matrix, by its rows
  assert.deepEqual(
    exactCells(
      [
        [Number.NaN, 2],
        [INF, 4],
      ],
      [
        ["NaN", 2],
        ["Inf", 3],
      ],
    ),
    [
      ["NaN", 2],
      ["Inf", 4],
    ],
  );
});

test("the code that sets a variable writes each value as Julia reads it, in the element type it had", () => {
  assert.equal(
    valueCode("v", "Vector{Float64}", [1, "NaN", "Inf", "-Inf", 0.5]),
    "Core.eval(@__MODULE__, :(v = Float64[1.0, NaN, Inf, -Inf, 0.5]));",
  );
  // Int64's typemax and typemin, exact; the editor's rounded double would not be an Int64 at all
  assert.equal(
    valueCode("w", "Vector{Int64}", ["9223372036854775807", "-9223372036854775808", 5]),
    "Core.eval(@__MODULE__, :(w = Int64[9223372036854775807, -9223372036854775808, 5]));",
  );
  assert.equal(
    valueCode("n", "Int64", "9223372036854775807"),
    "Core.eval(@__MODULE__, :(n = Int64(9223372036854775807)));",
  );
  assert.equal(valueCode("x", "Float64", 3), "Core.eval(@__MODULE__, :(x = Float64(3.0)));");
  assert.equal(
    valueCode("M", "Matrix{Float64}", [
      ["NaN", 2],
      ["-Inf", 4.5],
    ]),
    "Core.eval(@__MODULE__, :(M = Float64[NaN 2.0; -Inf 4.5]));",
  );
  // an old page's null is NaN
  assert.equal(valueCode("v", "Vector{Float64}", [null, 1]), "Core.eval(@__MODULE__, :(v = Float64[NaN, 1.0]));");
});

test("the element type is kept: every integer type, a Float32; a Bool or anything else is Float64", () => {
  for (const [type, kept] of [
    ["Vector{Int8}", "Int8"],
    ["Matrix{UInt64}", "UInt64"],
    ["Vector{Int128}", "Int128"],
    ["Vector{BigInt}", "BigInt"],
    ["Vector{Float32}", "Float32"],
    ["Int64", "Int64"],
    ["UnitRange{Int64}", "Int64"],
    ["BitVector", "Float64"],
    ["Vector{Bool}", "Float64"],
    ["StepRangeLen{Float64, Base.TwicePrecision{Float64}, Base.TwicePrecision{Float64}, Int64}", "Float64"],
  ])
    assert.equal(editedType(type), kept, type);
});
