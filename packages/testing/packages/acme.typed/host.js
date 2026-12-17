// Acme typed's host code. The arguments arrive checked, with their defaults filled in.

cadflow.commands.handle('acme.typed.short', ({ lengths, under, strict }, info) => {
  if (info.package) console.log(`${info.package} ran Find short edges.`);
  return lengths.filter((length) => (strict ? length < under : length <= under));
});

// Answers text where its manifest promises numbers, so a scenario can show cadflow refuse it.
cadflow.commands.handle('acme.typed.sloppy', ({ lengths }) => lengths.map(String));

// Declares no arguments, so it takes any object, as commands did before they had types.
cadflow.commands.handle('acme.typed.echo', (args) => args);

// Takes nothing and answers something, so the palette shows its answer as it runs.
cadflow.commands.handle('acme.typed.unit', () => 'mm');

// Fails after a while, so a scenario can leave its page in the palette before the failure comes.
cadflow.commands.handle('acme.typed.slow', async () => {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  throw new Error('The edges took too long.');
});
