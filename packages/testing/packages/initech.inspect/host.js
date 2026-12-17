// Initech inspect's host code. It runs the command its arguments name, Find short edges unless
// they say otherwise, and answers what cadflow answered, or the code it refused with.

cadflow.commands.handle('initech.inspect.edges', async ({ lengths, command = 'acme.typed.short' }) => {
  try {
    return await cadflow.commands.run(command, { lengths });
  } catch (error) {
    return { code: error.code };
  }
});
