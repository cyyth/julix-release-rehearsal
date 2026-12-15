// Make a package from these…'s words in Julix (julix#114, #126; make-package-p7-3a9f.html): what Julix gives the kit's
// MakePackage (client/MakePackage.tsx) and its makeItem (App.tsx), whose flow and shared words are the same in every app.
// Pure, and no kit value here: node runs its test as it is.

/** The menu item's why, when nothing is chosen (the kit's makeItem); shown through the kit's describe (⌘ click on a Mac). */
export const MAKE_WHY = "choose files in Files first: Shift or Ctrl click";
/** Where this browser remembers the last folder made into. */
export const MAKE_FOLDER = "julix.make.folder";

/** Over the fields: what Julix makes of them (the mockup's Julix card). */
export const makeLead =
  "From Julix: the scripts you selected. They become a Julia package that includes them and exports their top-level functions; add files of other kinds if you like.";

/** Beside the licence when it is all code: a Julia package alone. A mix keeps the kit's own words. */
export const licenceHint = (kinds: readonly string[]) =>
  kinds.length === 1 && kinds[0] === "julia-package" ? "code: MIT; free, always" : undefined;
