# Apply a patch to the live series, including cells in row-major element order (column zero is time).
# Reconstruct it before rebinding so a conversion error or a decreasing time leaves the original intact.
let key = Symbol({{NAME}})
  s = getfield(@__MODULE__, key)
  jb = parentmodule(typeof(s))
  nameof(jb) === :JulixBase && s isa jb.Series || error("This variable is no longer a series")
  patch = jb.JSON3.read({{PATCH}})
  t, y, dt = s.t, s.value, s.dt
  if haskey(patch, :cells)
    t, y = copy(t), copy(y)
    for (row, col, raw) in patch.cells
      x = if raw == "missing"
        missing
      elseif raw isa AbstractString
        parse(col > 0 && nonmissingtype(eltype(y)) === Int64 ? Int64 : Float64, raw)
      else
        raw
      end
      if col == 0
        t[row] = x
        dt = nothing
      elseif ndims(y) == 1
        col == 1 || error("Invalid sample column")
        y[row] = x
      elseif ndims(y) == 2
        y[row, col] = x
      else
        i, j = divrem(col - 1, size(y, 3))
        y[row, i + 1, j + 1] = x
      end
    end
  end
  unit = haskey(patch, :unit) ? (isempty(patch.unit) ? nothing : patch.unit) : s.unit
  edited = jb.Series(t, y; name = get(patch, :name, s.name), unit,
                     interpolation = Symbol(get(patch, :interpolation, s.interpolation)),
                     events = s.events, start = s.start, labels = s.labels, dt, description = s.description)
  Core.eval(@__MODULE__, Expr(:(=), key, QuoteNode(edited)))
  print("ok")
end;
