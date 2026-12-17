// Acme typed's host code. The arguments arrive checked, with their defaults filled in.

cadflow.commands.handle('acme.typed.short', ({ lengths, under, strict }, info) => {
  if (info.package) console.log(`${info.package} ran Find short edges.`);
  return lengths.filter((length) => (strict ? length < under : length <= under));
});

// Answers text where its manifest promises numbers, so a scenario can show cadflow refuse it.
cadflow.commands.handle('acme.typed.sloppy', ({ lengths }) => lengths.map(String));

// Declares no arguments, so it takes any object, as commands did before they had types.
cadflow.commands.handle('acme.typed.echo', (args) => args);
