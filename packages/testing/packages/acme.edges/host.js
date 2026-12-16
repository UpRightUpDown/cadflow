// Acme edges' host code. The arguments arrive checked, with their defaults filled in.

cadflow.commands.handle('acme.edges.short', ({ lengths, under, strict }) => lengths.filter((length) => (strict ? length < under : length <= under)));

// Answers text where its manifest promises numbers, so a scenario can show cadflow refuse it.
cadflow.commands.handle('acme.edges.sloppy', ({ lengths }) => lengths.map(String));

// Declares no arguments, so it takes any object, as commands did before they had types.
cadflow.commands.handle('acme.edges.echo', (args) => args);
