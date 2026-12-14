# What a new session runs before it says it is ready (#43), so the first run doesn't pay Julia's compile time
# (server/session.ts WARMUP).
let id = Base.identify_package("JulixPlot")
  if id !== nothing
    # a package that doesn't load (a depot missing a file the server's check can't see) says so: the session
    # instantiates and starts again (server/session.ts). Not when the Manifest doesn't parse (a merge's conflict
    # markers): a reinstall can't mend that, and the run's own `include` says where, in one line
    P = try
      Base.require(id)
    catch e
      # as loading reads it; only a parse error counts (no Manifest, or anything else: the reinstall is tried)
      parses = try
        Base.parsed_toml(joinpath(ENV["PAPERBOAT_PROJECT"], "Manifest.toml"))
        true
      catch err
        !(err isa Base.TOML.ParserError)
      end
      parses ? error("JULIX-LOAD-FAILED: ", sprint(showerror, e)) : rethrow()
    end
    Base.invokelatest() do
      fig = P.Figure(; size = (400, 300))
      ax = P.Axis(fig[1, 1]; title = "warm-up", xlabel = "x", ylabel = "y")
      x = range(0, 1; length = 20)
      P.lines!(ax, x, sin.(x); label = "a")
      P.scatter!(ax, x, cos.(x); label = "b")
      P.axislegend(ax)
      ax3 = P.Axis3(fig[1, 2])
      P.surface!(ax3, x[1:5], x[1:5], [sin(a) * cos(b) for a in x[1:5], b in x[1:5]])
      display(fig)
    end
  end
  display([1.0 2.0; 3.0 4.0])
  for v in (1, 1.5, true, "text", :a, [1.0, 2.0], [1 2; 3 4], 1:3, range(0, 1; length = 3), (1, 2), nothing)
    repr(v; context = :limit => true); string(typeof(v)); summary(v)
  end
end;
cd(joinpath(ENV["PAPERBOAT_PROJECT"], "")); nothing
