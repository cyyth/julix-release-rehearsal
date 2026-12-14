// A variable's numbers as they cross JSON and as Julia shows them (julix QA V1, V2): NaN, Inf and -Inf survive JSON,
// an integer is shown exactly, a float as Julia's `show` prints it. The expected texts are what Julia 1.12 prints.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseValues } from "../server/session.ts";
import {
  elementType,
  finiteSamples,
  isNum,
  readNum,
  showFloat,
  showNum,
  toNumber,
  toNumbers,
} from "../shared/numbers.ts";
import type { Values } from "../shared/types.ts";

test("NaN, Inf and -Inf survive JSON: they are text on the wire, never null", () => {
  const v = parseValues("v1.0,NaN,Inf,-Inf,0.1234567891") as Values;
  assert.deepEqual(v, { kind: "vector", values: [1, "NaN", "Inf", "-Inf", 0.1234567891] });
  const back = JSON.parse(JSON.stringify(v)) as Values;
  assert.deepEqual(back, v, "what JSON carries is what was sent");
  assert.equal(JSON.stringify(v).includes("null"), false);
  // a matrix, a scalar and a time series's channels and times
  assert.deepEqual(parseValues("m2;1,Inf,NaN,-Inf"), {
    kind: "matrix",
    rows: [
      [1, "Inf"],
      ["NaN", "-Inf"],
    ],
  });
  assert.deepEqual(parseValues("sNaN"), { kind: "scalar", value: "NaN" });
  assert.deepEqual(parseValues("t0,1,NaN\ny\t\n1,Inf,-Inf"), {
    kind: "series",
    t: [0, 1, "NaN"],
    channels: [{ label: "y", values: [1, "Inf", "-Inf"] }],
  });
  assert.deepEqual([toNumber("NaN"), toNumber("Inf"), toNumber("-Inf"), toNumber(2), toNumber(null)].map(String), [
    "NaN",
    "Infinity",
    "-Infinity",
    "2",
    "NaN",
  ]);
  assert.equal(toNumbers(["Inf", 1]).at(0), Number.POSITIVE_INFINITY);
  const xs = [1, "NaN"];
  assert.equal(toNumbers(xs), toNumbers(xs), "the same list, the same array: a graph sees no change");
});

test("an integer past 2^53 keeps its digits; a float is a number", () => {
  assert.equal(readNum("9007199254740993"), "9007199254740993");
  assert.equal(readNum("-9223372036854775808"), "-9223372036854775808");
  assert.equal(readNum("1234567"), 1234567);
  assert.equal(readNum("1.0e20"), 1e20);
  assert.equal(readNum("100000000000000000000"), "100000000000000000000", "an Int128's digits");
  assert.deepEqual(parseValues("v1,2,1234567,-42,9007199254740993"), {
    kind: "vector",
    values: [1, 2, 1234567, -42, "9007199254740993"],
  });
  for (const ok of [1, "NaN", "Inf", "-Inf", "123456789012345678901", null]) assert.equal(isNum(ok), true, String(ok));
  for (const no of ["x", "1.5", undefined, {}, "Infinity"]) assert.equal(isNum(no), false, String(no));
});

test("an integer is shown exactly, a float as Julia prints it", () => {
  const ints = [1, 2, 1234567, -42];
  assert.deepEqual(
    ints.map((x) => showNum(x, "Int64")),
    ["1", "2", "1234567", "-42"],
    "1234567 is not 1.23457e6",
  );
  assert.equal(showNum("9223372036854775807", "Int64"), "9223372036854775807");
  assert.equal(showNum(1e20, "Int128"), "100000000000000000000");
  assert.equal(showNum(255, "UInt8"), "255");
  // Julia 1.12: println(x)
  const floats: [number, string][] = [
    [1, "1.0"],
    [0.1, "0.1"],
    [1e5, "100000.0"],
    [123456, "123456.0"],
    [999999, "999999.0"],
    [1e6, "1.0e6"],
    [1234567, "1.234567e6"],
    [1e15, "1.0e15"],
    [1e20, "1.0e20"],
    [1e21, "1.0e21"],
    [0.0001, "0.0001"],
    [0.00012, "0.00012"],
    [1.5e-5, "1.5e-5"],
    [1e-5, "1.0e-5"],
    [12345.678, "12345.678"],
    [-0, "-0.0"],
    [0, "0.0"],
    [-2.5e-7, "-2.5e-7"],
    [5e-324, "5.0e-324"],
    [1.7976931348623157e308, "1.7976931348623157e308"],
    [1234.5, "1234.5"],
    [100, "100.0"],
    [0.30000000000000004, "0.30000000000000004"],
    [1 / 3, "0.3333333333333333"],
    [123456.7, "123456.7"],
    [100000.5, "100000.5"],
    [Number.NaN, "NaN"],
    [Number.POSITIVE_INFINITY, "Inf"],
    [Number.NEGATIVE_INFINITY, "-Inf"],
  ];
  for (const [x, text] of floats) assert.equal(showFloat(x), text, text);
  for (const x of ["NaN", "Inf", "-Inf"]) assert.equal(showNum(x, "Float64"), x);
  assert.equal(showNum(null, "Float64"), "NaN", "a pin from before NaN and Inf were text");
  assert.equal(showNum(0.1234567891, "Float64"), "0.1234567891", "all the digits, not 6");
  assert.equal(showNum(123456.789, "Float64"), "123456.789");
  // a Float32 as its own shortest digits (Julia: 0.1f0 shows 0.1), a Bool as true and false
  assert.equal(showNum(0.10000000149011612, "Float32"), "0.1");
  assert.equal(showNum(16777216, "Float32"), "1.6777216e7");
  assert.equal(showNum(1, "Bool"), "true");
  assert.equal(showNum(0, "Bool"), "false");
});

test("the element type of a variable's type: a BitVector's is Bool; a view, a transpose and a range name theirs", () => {
  const of: [string, string][] = [
    ["Vector{Float64}", "Float64"],
    ["Matrix{Int64}", "Int64"],
    ["UnitRange{Int64}", "Int64"],
    ["Base.OneTo{Int64}", "Int64"],
    ["LinearAlgebra.Adjoint{Int64, UnitRange{Int64}}", "Int64"],
    ["LinearAlgebra.Transpose{Float64, Matrix{Float64}}", "Float64"],
    ["SubArray{Float64, 1, Vector{Float64}, Tuple{UnitRange{Int64}}, true}", "Float64"],
    ["BitVector", "Bool"],
    ["BitMatrix", "Bool"],
    ["Float64", "Float64"],
  ];
  for (const [type, want] of of) assert.equal(elementType(type), want, type);
});

test("a graph gets the samples that are numbers: a missing value is left out, not a NaN that spoils the range", () => {
  const t = [0, 1, 2, 3];
  const y = [1, "NaN", "Inf", 4];
  assert.deepEqual(finiteSamples(t, y), { times: [0, 3], values: [1, 4] });
  assert.equal(finiteSamples(t, y), finiteSamples(t, y), "the same channel, the same samples");
});

test("a scalar carries Julia's own text for it, and its number for anything numeric (V2s)", () => {
  // what values.jl prints for a scalar: the number, a tab, `show` of it
  assert.deepEqual(parseValues("s9007199254740993\t9007199254740993"), {
    kind: "scalar",
    value: "9007199254740993",
    text: "9007199254740993",
  });
  assert.deepEqual(parseValues("s0.3333333333333333\t0.3333333333333333"), {
    kind: "scalar",
    value: 0.3333333333333333,
    text: "0.3333333333333333",
  });
  assert.deepEqual(parseValues("s1.0e20\t1.0e20"), { kind: "scalar", value: 1e20, text: "1.0e20" });
  assert.deepEqual(parseValues("s-0.0\t-0.0"), { kind: "scalar", value: -0, text: "-0.0" });
  assert.deepEqual(parseValues("s7\t0x07"), { kind: "scalar", value: 7, text: "0x07" });
  assert.deepEqual(parseValues("sNaN\tNaN"), { kind: "scalar", value: "NaN", text: "NaN" });
  assert.deepEqual(parseValues("s1234567\t1234567"), { kind: "scalar", value: 1234567, text: "1234567" });
  assert.deepEqual(parseValues("s2.5"), { kind: "scalar", value: 2.5 }, "a text-less line is as it was");
});

test("a chip says a few digits of a float, as Julia's compact show does, and an integer exactly", () => {
  assert.equal(showNum(0.9386562311243736, "Float64", true), "0.938656");
  assert.equal(showNum(0.4855900237489621, "Float64", true), "0.48559");
  assert.equal(showNum(1 / 3, "Float64", true), "0.333333");
  assert.equal(showNum(1e20, "Float64", true), "1.0e20");
  assert.equal(showNum(123456.789, "Float64", true), "123457.0");
  assert.equal(showNum(1e-12, "Float64", true), "1.0e-12");
  assert.equal(showNum(-0.000123456789, "Float64", true), "-0.000123457");
  assert.equal(showNum("Inf", "Float64", true), "Inf");
  assert.equal(showNum(1234567, "Int64", true), "1234567", "an integer is never cut");
  assert.equal(showNum("9007199254740993", "Int64", true), "9007199254740993");
  assert.equal(showNum(0.1, "Float64"), "0.1", "not compact: as before");
});
