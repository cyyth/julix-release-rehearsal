# A variable's numbers (the Workspace panel, a Board's card, the variable editor): prints s<scalar>, v<vector>,
# m<columns>;<rows>, or a time series as t<times>, then for each channel a line "<label>\t<unit>" and a line of its
# values. A time series is one of JulixBase's (Series, a flow run's; ResultSeries, a results file's; SystemRun), found
# by its module's name, so the session needs no JulixBase loaded for the rest. A missing value in the older t format is NaN. An integer array
# prints its integers (exact, past 2^53 too; a Bool as 1 or 0), anything else Float64; NaN, Inf and -Inf print as such.
# A scalar prints its number, a tab and Julia's own `show` of it (2^53 + 1, 1//3, 0x07, 1.0e20, -0.0): the text to show.
# S<JSON metadata> followed by time and one line per numeric channel, row-major. Missing cells print as missing.
# {{LIMIT}}: display channel limit, or all channels for a Board snapshot.
# {{VARIABLE}}: the variable, read from the session's namespace.
let v = {{VARIABLE}}
  T = typeof(v)
  julixbase = nameof(parentmodule(T)) === :JulixBase
  reals(x) = x isa AbstractVector{<:Union{Missing, Real}} && !(x isa AbstractVector{Missing})
  nums(x) = eltype(x) <: Bool ? Int.(x) : eltype(x) <: Integer ? x : Float64.(x)
  line(s) = replace(string(s), r"[\t\n\r]" => " ")
  function series(t, channels)
    print("t", join(Float64.(coalesce.(t, NaN)), ","))
    for (label, unit, y) in channels
      print("\n", line(label), "\t", line(unit), "\n", join(Float64.(coalesce.(y, NaN)), ","))
    end
  end
  if v isa Real
    print("s", v isa Bool ? Int(v) : v isa Integer ? v : Float64(v), "\t", line(sprint(show, v)))
  elseif julixbase && nameof(T) === :Series && hasproperty(v, :interpolation) && eltype(v.value) <: Union{Real, Missing}
    jb = parentmodule(T)
    shape = collect(size(v.value)[2:end])
    U = nonmissingtype(eltype(v.value))
    dtype = U === Bool ? "bool" : U === Int64 ? "i64" : "f64"
    events = [(t=string(e.t), name=e.name, kind=e.kind, value=e.value, note=e.note) for e in v.events]
    meta = (name=v.name, unit=v.unit, interpolation=v.interpolation, events=events, shape=shape,
            labels=v.labels, start=isnothing(v.start) ? nothing : string(v.start, "Z"), dt=v.dt,
            description=v.description, dtype=dtype)
    print("S", jb.JSON3.write(meta), "\n", join(v.t, ","))
    function column(y)
      print("\n", join((ismissing(x) ? "missing" : x isa Bool ? Int(x) : x for x in y), ","))
    end
    for k in 1:min(prod(shape; init=1), {{LIMIT}})
      if length(shape) == 2
        i, j = divrem(k - 1, shape[2])
        column(view(v.value, :, i + 1, j + 1))
      else
        column(view(v.value, :, k))
      end
    end
  elseif julixbase && nameof(T) in (:Series, :ResultSeries) && reals(v.t) && length(v.t) <= 100_000
    unit = something(hasproperty(v, :unit) ? v.unit : nothing, "")
    if reals(v.value)
      series(v.t, [(v.name, unit, v.value)])
    elseif v.value isa AbstractMatrix{<:Union{Missing, Real}} && size(v.value, 2) <= 16
      series(v.t, [("$(v.name)[$j]", unit, v.value[:, j]) for j in axes(v.value, 2)])
    end
  elseif julixbase && nameof(T) === :SystemRun && length(v.t) <= 100_000
    series(v.t, [(o, "", v.y[:, j]) for (j, o) in enumerate(first(v.system.outputs, 16))])
  elseif v isa AbstractVector{<:Real} && length(v) <= 100_000
    print("v", join(nums(v), ","))
  elseif v isa AbstractMatrix{<:Real} && all(<=(400), size(v))
    print("m", size(v, 2), ";", join(nums(vec(permutedims(v))), ","))
  end
end;
