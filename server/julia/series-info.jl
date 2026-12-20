# A single small read for the Workspace rows, without transferring their samples.
let
  for (i, v) in enumerate(({{VARIABLES}},))
    T = typeof(v)
    if nameof(parentmodule(T)) === :JulixBase && nameof(T) === :Series && hasproperty(v, :interpolation) &&
       eltype(v.value) <: Union{Real, Missing}
      span = isempty(v.t) ? "" : string(first(v.t), "–", last(v.t), " s")
      println(i, "\t", parentmodule(T).JSON3.write((size=collect(size(v.value)), unit=v.unit, span=span)))
    end
  end
end;
